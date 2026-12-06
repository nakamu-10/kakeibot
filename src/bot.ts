import type { Category, Env, Entry } from './types';
import { Repo } from './db';
import { extractDate, parseAmountOnly, parseLines, parseWithPayment } from './parse';
import { budgetReport, clearsBudget, monthFixed, spendingDelta } from './budget';
import { categoryTreeText, childrenOf, groupByParent, parentName } from './category';
import { ReceiptUnavailableError, readReceipt } from './receipt';
import {
  getContent,
  liffUrl,
  qrCamera,
  qrMessage,
  qrPostback,
  qrUri,
  reply as sendReply,
  showLoading,
  text,
  withLeadingQuickReplies,
  type LineMessage,
} from './line';
import { loadReport } from './shift/report';
import { incomingText } from './shift/text';
import { monthOf, normalize, shiftMonth, signedYen, todayJST, yen } from './util';
import { choosePayment, paymentNote, type PaymentContext } from './payment';
import { weeklyReportReply } from './remind';

interface LineEvent {
  type: string;
  replyToken?: string;
  source: { type: string; userId?: string };
  message?: { type: string; id: string; text?: string };
  postback?: { data: string };
}

const HELP = `使い方
・「ランチ 800」のように送ると支出を記録
・「+給料 50000」または「収入 バイト 30000」で収入を記録
・「昨日 スーパー 2480」「11/20 本 1200」で日付指定
・改行して何行か送ると、まとめて記録
・レシートの写真を送るとAIが読み取って記録

コマンド
・今月 / 先月 … 集計を表示
・予算 50000 … 月の予算を設定
・予算 食費 30000 … カテゴリ別に設定
・取り消し … 直前の記録を削除
・カテゴリ … カテゴリ一覧
・グラフ … グラフ・設定画面を開く
・収入 … シフト収入の今月の入金予定
・通知オン / 通知オフ … 記録していない日の夜9時に知らせる
・ふりかえり … AI が作った最新の週のふりかえりを表示`;

export async function handleEvent(env: Env, ev: LineEvent): Promise<void> {
  const userId = ev.source.userId;
  if (!ev.replyToken || !userId) return;

  if (ev.source.type !== 'user') {
    // グループでは使えないので、画面やレシートのボタンは付けない
    await sendReply(env, ev.replyToken, [
      text('グループでの共有家計簿は次のバージョンで対応予定です。個別トークで使ってください。'),
    ]);
    return;
  }

  const repo = new Repo(env.DB);
  await repo.ensureUser(userId);
  const ctx = { env, repo, userId, replyToken: ev.replyToken };

  if (ev.type === 'follow') {
    await reply(env, ev.replyToken, [text('友だち追加ありがとうございます。\n\n' + HELP, defaultQuickReplies())]);
    return;
  }

  if (ev.type === 'postback' && ev.postback) return handlePostback(ctx, ev.postback.data);

  if (ev.type === 'message' && ev.message) {
    if (ev.message.type === 'text' && ev.message.text) return handleText(ctx, ev.message.text);
    if (ev.message.type === 'image') return handleImage(ctx, ev.message.id);
    await reply(env, ev.replyToken, [text('テキストかレシートの写真を送ってください。')]);
  }
}

type Ctx = { env: Env; repo: Repo; userId: string; replyToken: string };

/** 「金額を直す」を押してから、金額を待つ時間 */
const FIX_WAIT_MS = 10 * 60_000;

// ---------------- テキスト ----------------
async function handleText(ctx: Ctx, raw: string): Promise<void> {
  const { env, repo, userId, replyToken } = ctx;
  const t = normalize(raw);
  const today = todayJST();

  // 「金額を直す」を押したあとに数字だけ送られたら、その記録の金額を直す（ほかの入力なら待つのをやめる）
  const fixId = await repo.takeAmountFix(userId, new Date());
  const fixAmount = parseAmountOnly(t);
  if (fixId && fixAmount) {
    const old = await repo.getEntry(userId, fixId);
    await repo.updateEntry(userId, fixId, { amount: fixAmount });
    const fixed = await repo.getEntry(userId, fixId);
    if (old && fixed) return replyRecorded(ctx, fixed, '金額を直しました ✓', { askChild: false, previous: old });
  }

  if (/^(ヘルプ|使い方|help|\?)$/i.test(t)) return reply(env, replyToken, [text(HELP, defaultQuickReplies())]);
  if (/^(今月|集計|今月の合計)$/.test(t)) return replySummary(ctx, monthOf(today));
  if (/^先月$/.test(t)) return replySummary(ctx, shiftMonth(monthOf(today), -1));
  // 「収入 バイト 30000」は収入の記録なので、「収入」だけのときに限る
  if (/^(収入|入金予定)$/.test(t)) return replyIncoming(ctx, today);
  const remind = /^通知\s*(オン|on|オフ|off)?$/i.exec(t);
  if (remind) {
    if (remind[1]) await repo.setRemind(userId, /^(オン|on)$/i.test(remind[1]));
    const on = await repo.remind(userId);
    return reply(env, replyToken, [
      text(
        on
          ? '記録忘れ通知はオンです。記録していない日の夜9時にお知らせします。止めるときは「通知オフ」と送ってください。'
          : '記録忘れ通知はオフです。始めるときは「通知オン」と送ってください。',
      ),
    ]);
  }
  if (/^(グラフ|アプリ|設定|家計簿)$/.test(t)) {
    // PC 版の LINE にはクイックリプライが出ないので、URL も文に入れる
    return reply(env, replyToken, [text(`グラフ・履歴・設定はこちら\n${liffUrl(env)}`)]);
  }
  if (/^(ふりかえり|振り返り|週次|週次チェック)$/.test(t)) {
    return reply(env, replyToken, [weeklyReportReply(await repo.weeklyReport(userId), new Date())]);
  }
  if (/^(取り?消し?す?|取消|undo)$/i.test(t)) {
    const last = await repo.lastEntry(userId);
    if (!last) return reply(env, replyToken, [text('取り消せる記録がありません。')]);
    await repo.deleteEntry(userId, last.id);
    return reply(env, replyToken, [text(`取り消しました\n${describe(last)}`)]);
  }
  if (/^カテゴリ$/.test(t)) {
    const cats = await repo.categories(userId);
    const ex = categoryTreeText(cats.filter((c) => c.type === 'expense'));
    const inc = categoryTreeText(cats.filter((c) => c.type === 'income'));
    return reply(env, replyToken, [
      text(
        `支出: ${ex}\n収入: ${inc}\n\n「日用品 服 3000」のように親と子を続けても記録できます。\n追加・並び替え・親子の設定は「グラフ」→設定から`,
      ),
    ]);
  }
  if (/^予算(\s|$)/.test(t)) {
    const rest = t.replace(/^予算\s*/, '').trim();
    // 「予算 50000」→ 全体予算
    const numOnly = rest.match(/^(\d+)\s*円?$/);
    if (numOnly) {
      const amount = parseInt(numOnly[1], 10);
      await repo.setBudget(userId, amount);
      return reply(env, replyToken, [text(`月の予算を ${yen(amount)} に設定しました。`)]);
    }
    // 「予算 食費 30000」「予算 食費 なし」→ カテゴリ別予算
    const catMatch = rest.match(/^(.+?)\s+(\d+)\s*円?$/) ?? rest.match(/^(.+?)\s+(なし)$/);
    if (catMatch) {
      const catName = catMatch[1];
      const amountStr = catMatch[2];
      const cats = await repo.categories(userId);
      const cat = cats.find((c) => c.type === 'expense' && c.name === catName && !c.parentId && !c.saving);
      if (!cat) {
        const child = cats.find((c) => c.type === 'expense' && c.name === catName && c.parentId);
        if (child) {
          const parent = cats.find((c) => c.id === child.parentId);
          return reply(env, replyToken, [
            text(
              `予算は親カテゴリ単位で設定できます。${parent ? `「予算 ${parent.name} ${amountStr}」のように送ってください。` : ''}`,
            ),
          ]);
        }
        return reply(env, replyToken, [text(`支出カテゴリ「${catName}」が見つかりません。`)]);
      }
      if (clearsBudget(amountStr)) {
        await repo.deleteCategoryBudget(userId, catName);
        return reply(env, replyToken, [text(`${catName}の予算を解除しました。`)]);
      }
      const amount = parseInt(amountStr, 10);
      await repo.setCategoryBudget(userId, catName, amount);
      return reply(env, replyToken, [text(`${catName}の月予算を ${yen(amount)} に設定しました。`)]);
    }
    // 「予算」→ 全体 + カテゴリ別を表示
    if (!rest) {
      const [budget, catBudgets] = await Promise.all([repo.budget(userId), repo.categoryBudgets(userId)]);
      const lines: string[] = [];
      if (budget) {
        lines.push(`月予算 ${yen(budget)}`);
      } else {
        lines.push('月予算は未設定です。');
      }
      if (catBudgets.length) {
        lines.push('', 'カテゴリ別:');
        for (const cb of catBudgets) {
          lines.push(`・${cb.categoryName} ${yen(cb.amount)}`);
        }
      }
      lines.push('', '変更は「予算 50000」（全体）か「予算 食費 30000」（カテゴリ別）のように送ってください。');
      return reply(env, replyToken, [text(lines.join('\n'))]);
    }
    return reply(env, replyToken, [
      text('「予算 50000」（全体）か「予算 食費 30000」（カテゴリ別）のように送ってください。'),
    ]);
  }

  // 記録
  const [cats, pay] = await Promise.all([repo.categories(userId), repo.paymentContext(userId)]);
  if (t.includes('\n')) return recordLines(ctx, t, cats, today, pay);
  const { date, rest } = extractDate(t, today);
  const parsed = parseWithPayment(rest, cats, pay.accounts);
  if (!parsed) {
    return reply(env, replyToken, [
      text('うまく読み取れませんでした。「ランチ 800」のように送ってください。\n「ヘルプ」で使い方を表示します。'),
    ]);
  }
  const paymentAccountId = choosePayment({ ...parsed, source: 'text', store: '' }, parsed.chosenPaymentId, pay);
  const id = await repo.addEntry(userId, { ...parsed, date, source: 'text', paymentAccountId });
  const entry = await repo.mustGetEntry(userId, id);
  return replyRecorded(ctx, entry);
}

// ---------------- レシート画像 ----------------
async function handleImage(ctx: Ctx, messageId: string): Promise<void> {
  const { env, repo, userId, replyToken } = ctx;
  await showLoading(env, userId, 30);
  const today = todayJST();
  try {
    const { data, mime } = await getContent(env, messageId);
    const cats = (await repo.categories(userId)).filter((c) => c.type === 'expense').map((c) => c.name);
    const r = await readReceipt(env, data, mime, cats, today);
    if (!r.isReceipt) {
      await reply(env, replyToken, [
        text('レシートを読み取れませんでした。明るい場所で、レシート全体が写るように撮ってみてください。'),
      ]);
      return;
    }
    // 未来日付・極端に古い日付は今日に寄せる
    const date = r.date && r.date <= today && r.date >= shiftMonth(monthOf(today), -12) + '-01' ? r.date : today;
    const memo =
      r.items
        .slice(0, 3)
        .map((i) => i.name)
        .join('、') + (r.items.length > 3 ? ' など' : '');
    const id = await repo.addEntry(userId, {
      type: 'expense',
      category: r.category,
      amount: r.total,
      memo,
      store: r.store,
      date,
      source: 'receipt',
    });
    const entry = await repo.mustGetEntry(userId, id);
    await replyRecorded(ctx, entry, 'レシートを読み取りました ✓');
  } catch (e) {
    console.error(e);
    if (e instanceof ReceiptUnavailableError) {
      return reply(env, replyToken, [
        text(
          'レシート読み取りが混み合っているか、利用回数の上限に達しています。時間をおいて送るか、「ランチ 800」のように文字で記録してください。',
        ),
      ]);
    }
    return reply(env, replyToken, [text('読み取り中にエラーが起きました。少し待ってからもう一度送ってください。')]);
  }
}

// ---------------- ポストバック ----------------
async function handlePostback(ctx: Ctx, data: string): Promise<void> {
  const { env, repo, userId, replyToken } = ctx;
  const p = new URLSearchParams(data);
  const id = Number(p.get('id'));
  const action = p.get('action');

  if (action === 'summary') return replySummary(ctx, monthOf(todayJST()));
  if (action === 'undoall') {
    const ids = (p.get('ids') ?? '')
      .split(',')
      .map(Number)
      .filter((n) => n > 0);
    let deleted = 0;
    for (const i of ids) if (await repo.deleteEntry(userId, i)) deleted++;
    return reply(env, replyToken, [
      text(deleted ? `${deleted}件取り消しました。` : '取り消せる記録がありませんでした（削除済みかもしれません）。'),
    ]);
  }

  const entry = id ? await repo.getEntry(userId, id) : null;
  if (!entry) return reply(env, replyToken, [text('その記録は見つかりませんでした（削除済みかもしれません）。')]);

  if (action === 'fixamt') {
    await repo.setAmountFix(userId, id, new Date(Date.now() + FIX_WAIT_MS));
    return reply(env, replyToken, [
      text(`${describe(entry)}
正しい金額を数字だけで送ってください（例：6500）。`),
    ]);
  }
  if (action === 'undo') {
    await repo.deleteEntry(userId, id);
    return reply(env, replyToken, [text(`取り消しました\n${describe(entry)}`)]);
  }
  if (action === 'cat') {
    const cats = (await repo.categories(userId)).filter((c) => c.type === entry.type && c.name !== entry.category);
    if (!cats.length) return reply(env, replyToken, [text('ほかに変更できるカテゴリがありません。')]);
    // カテゴリを選ぶ場面なので、13個の枠は全部カテゴリに使う
    return sendReply(env, replyToken, [
      text(
        'どのカテゴリに変更しますか？',
        cats.map((c) => qrPostback(c.name, `action=setcat&id=${id}&c=${encodeURIComponent(c.name)}`, c.name)),
      ),
    ]);
  }
  if (action === 'setcat') {
    const c = p.get('c');
    if (!c) return;
    await repo.updateEntry(userId, id, { category: c });
    const updated = await repo.mustGetEntry(userId, id);
    // 自分で選んだカテゴリなので、親を選んでも子は聞き直さない
    return replyRecorded(ctx, updated, 'カテゴリを変更しました ✓', { askChild: false, previous: entry });
  }
}

/** 改行で区切った複数の記録をまとめて記録する */
async function recordLines(
  ctx: Ctx,
  input: string,
  cats: Category[],
  today: string,
  pay: PaymentContext,
): Promise<void> {
  const { env, repo, userId, replyToken } = ctx;
  const { entries, failed } = parseLines(input, cats, today, pay.accounts);
  if (!entries.length) {
    return reply(env, replyToken, [
      text('うまく読み取れませんでした。1行に1件ずつ「ランチ 800」のように送ってください。'),
    ]);
  }
  const ids: number[] = [];
  for (const e of entries) {
    const paymentAccountId = choosePayment({ ...e, source: 'text', store: '' }, e.chosenPaymentId, pay);
    ids.push(await repo.addEntry(userId, { ...e, source: 'text', paymentAccountId }));
  }
  if (ids.length === 1 && !failed.length) return replyRecorded(ctx, await repo.mustGetEntry(userId, ids[0]));

  const recorded = await Promise.all(ids.map((id) => repo.mustGetEntry(userId, id)));
  // 全部が同じ月（先月の分をまとめて記録したときなど）なら、その月の支出を出す
  const months = [...new Set(entries.map((e) => monthOf(e.date)))];
  const month = months.length === 1 ? months[0] : monthOf(today);
  const isThisMonth = month === monthOf(today);
  const [s, budget, catBudgets, fixedCosts] = await Promise.all([
    repo.monthSummary(userId, month),
    repo.budget(userId),
    repo.categoryBudgets(userId),
    repo.fixedCosts(userId),
  ]);

  const lines = [
    `${ids.length}件記録しました ✓`,
    ...recorded.map((r) => describe(r) + paymentNote(r.paymentAccountId, pay)),
  ];
  if (failed.length) lines.push('', '読み取れなかった行', ...failed.map((f) => `・${f}`));
  lines.push('', `${isThisMonth ? '今月' : `${Number(month.slice(5))}月`}の支出 ${yen(s.expense)}`);
  const alerts: (string | null)[] = [];
  if (isThisMonth) {
    const added = spendingDelta(
      recorded.filter((r) => monthOf(r.date) === month),
      [],
      cats,
    );
    const groups = groupByParent(s.byCategory, cats);
    const fixed = monthFixed(fixedCosts, month, today, cats);
    const reports = catBudgets
      .filter((b) => added.byGroup.has(b.categoryName))
      .map((cb) =>
        budgetReport({
          spent: groups.find((g) => g.name === cb.categoryName)?.total ?? 0,
          added: added.byGroup.get(cb.categoryName) ?? 0,
          budget: cb.amount,
          fixed: fixed.byGroup.get(cb.categoryName),
          today,
          name: cb.categoryName,
          warn: true,
        }),
      );
    if (budget) {
      reports.push(budgetReport({ spent: s.expense, added: added.total, budget, fixed: fixed.all, today, warn: true }));
    }
    for (const r of reports) {
      if (r.line) lines.push(r.line);
      alerts.push(r.alert);
    }
  }
  await reply(
    env,
    replyToken,
    withAlerts(lines, alerts, [
      qrPostback('まとめて取り消す', `action=undoall&ids=${ids.join(',')}`, 'まとめて取り消す'),
      qrMessage('今月'),
    ]),
  );
}

// ---------------- 返信の組み立て ----------------
/** 子カテゴリを持つ親に記録したときに、子を選ぶボタンをいくつまで出すか（クイックリプライは13個まで） */
const MAX_CHILD_BUTTONS = 8;

interface RecordedOptions {
  askChild?: boolean;
  /** 直す前の記録。予算の8割などを、この変更でまたいだかを調べるのに使う */
  previous?: Entry;
}

async function replyRecorded(
  ctx: Ctx,
  e: Entry,
  title = '記録しました ✓',
  options: RecordedOptions = {},
): Promise<void> {
  const { env, repo, userId, replyToken } = ctx;
  const { askChild = true, previous } = options;
  const month = monthOf(e.date);
  const today = todayJST();
  const isThisMonth = month === monthOf(today);
  const [s, budget, cats, catBudgets, pay, fixedCosts] = await Promise.all([
    repo.monthSummary(userId, month),
    repo.budget(userId),
    repo.categories(userId),
    repo.categoryBudgets(userId),
    repo.paymentContext(userId),
    repo.fixedCosts(userId),
  ]);
  const label = isThisMonth ? '今月' : `${Number(month.slice(5))}月`;
  // 「日用品 500」のように子を持つ親に記録したら、子を選べるようにする（選ばなければ親のまま）
  const children = askChild ? childrenOf(cats, e.category).slice(0, MAX_CHILD_BUTTONS) : [];

  const lines = [title, describe(e) + paymentNote(e.paymentAccountId, pay)];
  const alerts: (string | null)[] = [];
  if (children.length) {
    lines.push(`${e.category}のどれですか？下のボタンで選べます（選ばなければ${e.category}のまま）。`);
  }
  if (e.type === 'expense' && e.category in s.savingByCategory) {
    // 貯金・投資は使ったお金ではないので、支出や予算の残りは出さない
    lines.push('', `${label}の貯金・投資 ${yen(s.saving)}`);
  } else if (e.type === 'expense') {
    lines.push('', `${label}の${e.category} ${yen(s.byCategory[e.category] ?? 0)}`);
    const groupName = parentName(cats, e.category) ?? e.category;
    const group = groupByParent(s.byCategory, cats).find((g) => g.name === groupName);
    const catBudget = catBudgets.find((cb) => cb.categoryName === groupName);
    // 子カテゴリの記録か、子を持つ親への記録なら、親の合計も出す
    if (group?.children.length) lines.push(`${label}の${groupName}（合計） ${yen(group.total)}`);
    const added = spendingDelta([e], previous ? [previous] : [], cats);
    const fixed = monthFixed(fixedCosts, month, today, cats);
    const reports = [];
    if (catBudget) {
      reports.push(
        budgetReport({
          spent: group?.total ?? 0,
          added: added.byGroup.get(groupName) ?? 0,
          budget: catBudget.amount,
          fixed: fixed.byGroup.get(groupName),
          today,
          name: groupName,
          warn: isThisMonth,
        }),
      );
    }
    reports.push({ line: `${label}の支出 ${yen(s.expense)}`, alert: null });
    if (budget) {
      reports.push(
        budgetReport({ spent: s.expense, added: added.total, budget, fixed: fixed.all, today, warn: isThisMonth }),
      );
    }
    for (const r of reports) {
      if (r.line) lines.push(r.line);
      alerts.push(r.alert);
    }
  } else {
    lines.push('', `${label}の収入 ${yen(s.income)}`);
  }

  await reply(
    env,
    replyToken,
    withAlerts(lines, alerts, [
      ...children.map((c) => qrPostback(c.name, `action=setcat&id=${e.id}&c=${encodeURIComponent(c.name)}`, c.name)),
      qrPostback('取り消す', `action=undo&id=${e.id}`, '取り消す'),
      qrPostback('カテゴリ変更', `action=cat&id=${e.id}`, 'カテゴリ変更'),
      qrMessage('今月'),
    ]),
  );
}

/** 予算の警告は、記録の返信に埋もれないように別の吹き出しにする。クイックリプライは最後の吹き出しにしか付かない */
function withAlerts(lines: string[], alerts: (string | null)[], quickReplies: LineMessage[]): LineMessage[] {
  const shown = alerts.filter((a): a is string => a !== null);
  if (!shown.length) return [text(lines.join('\n'), quickReplies)];
  return [text(lines.join('\n')), text(shown.join('\n\n'), quickReplies)];
}

async function replySummary(ctx: Ctx, month: string): Promise<void> {
  const { env, repo, userId, replyToken } = ctx;
  const [s, budget, cats, catBudgets, fixedCosts] = await Promise.all([
    repo.monthSummary(userId, month),
    repo.budget(userId),
    repo.categories(userId),
    repo.categoryBudgets(userId),
    repo.fixedCosts(userId),
  ]);
  const [y, m] = month.split('-');
  const lines = [
    `${y}年${Number(m)}月の家計簿`,
    '',
    `支出 ${yen(s.expense)}`,
    `収入 ${yen(s.income)}`,
    `収支 ${signedYen(s.income - s.expense)}`,
  ];
  if (s.saving) lines.push(`（うち貯金・投資に ${yen(s.saving)}）`);
  if (budget) {
    const fixed = monthFixed(fixedCosts, month, todayJST(), cats).all;
    const { line } = budgetReport({ spent: s.expense, added: 0, budget, fixed, today: todayJST(), warn: false });
    if (line) lines.push(line);
  }
  const groups = groupByParent(s.byCategory, cats);
  if (groups.length) {
    lines.push('', '― カテゴリ別 ―');
    for (const g of groups) {
      const cb = catBudgets.find((b) => b.categoryName === g.name);
      if (cb) {
        lines.push(`${g.name} ${yen(g.total)} / ${yen(cb.amount)}`);
      } else {
        lines.push(`${g.name} ${yen(g.total)}`);
      }
      for (const c of g.children) lines.push(`  ${c.name} ${yen(c.amount)}`);
    }
  }
  await reply(env, replyToken, [text(lines.join('\n'), [qrMessage('先月')])]);
}

async function replyIncoming(ctx: Ctx, today: string): Promise<void> {
  const { env, repo, userId, replyToken } = ctx;
  const [y, m] = today.split('-').map(Number);
  const report = await loadReport(env, repo, userId, y, m, Date.now());
  await reply(env, replyToken, [text(incomingText(report), [qrUri('シフト収入', liffUrl(env, '/shift'))])]);
}

function describe(e: Entry): string {
  const sign = e.type === 'income' ? '+' : '';
  const what = [e.store, e.memo].filter(Boolean).join(' ');
  const datePart = e.date !== todayJST() ? `${Number(e.date.slice(5, 7))}/${Number(e.date.slice(8))} ` : '';
  return `${datePart}[${e.category}] ${what ? what + ' ' : ''}${sign}${yen(e.amount)}`;
}

/**
 * クイックリプライは最新の返信にしか出ないので、返信には「グラフ」と「レシート撮影」を左端に付ける。
 * グループへの断りと、カテゴリを選ぶ返信だけは sendReply で送り、付けない
 */
function reply(env: Env, replyToken: string, messages: LineMessage[]): Promise<void> {
  return sendReply(env, replyToken, withLeadingQuickReplies(messages, [qrUri('グラフ', liffUrl(env)), qrCamera()]));
}

function defaultQuickReplies(): LineMessage[] {
  return [qrMessage('今月'), qrMessage('予算'), qrMessage('カテゴリ')];
}

import type { Env, EntryType } from './types';
import { Repo } from './db';
import { verifyIdToken } from './line';
import { json, monthOf, shiftMonth, todayJST } from './util';
import { findRecurring, monthlyTotal, sanitizeFixedCost } from './fixed';
import { loadGoals, sanitizeGoal } from './goals';
import { ACCOUNT_KINDS, assetSummary, balanceForm, isInvestment, isLiability, mergeAccount } from './assets';
import { canSetDefaultPayment, PAYMENT_KINDS, paymentAccounts } from './payment';
import { undoBatch } from './changes';
import { groupByParent, orderCategories, parentError, parentName } from './category';
import { handleShiftApi } from './shift/api';
import { hashWidgetKey, newWidgetKey } from './widget';
import { budgetUse, monthFixed } from './budget';
import { loadReport } from './shift/report';
import { monthOutlook } from './outlook';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * 今月に入る給料と仕送り。シフト収入を使っていなければ、カレンダーも祝日も読まない。
 * 読めなくてもホームと固定費の見込みは出したいので、失敗したら予定なしとして calendarError を立てる
 */
async function incomingThisMonth(env: Env, repo: Repo, userId: string, month: string) {
  try {
    const [jobs, allowances] = await Promise.all([repo.shiftJobs(userId), repo.allowances(userId)]);
    if (!jobs.length && !allowances.length) return { items: [], calendarError: false };
    const [y, m] = month.split('-').map(Number);
    const report = await loadReport(env, repo, userId, y, m, Date.now());
    return { items: report.incoming, calendarError: report.errors.length > 0 };
  } catch (e) {
    console.error('outlook incoming failed', e instanceof Error ? e.message : e);
    return { items: [], calendarError: true };
  }
}

/** LIFF画面から呼ばれるAPI（/api/...） */
export async function handleApi(req: Request, env: Env, url: URL): Promise<Response> {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const userId = token ? await verifyIdToken(env, token) : null;
  if (!userId) return json({ error: 'unauthorized' }, 401);

  const repo = new Repo(env.DB);
  await repo.ensureUser(userId);
  const path = url.pathname.replace(/^\/api/, '');
  const method = req.method;
  const body =
    method === 'GET' || method === 'DELETE' ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);

  // 月のダッシュボード
  if (method === 'GET' && path === '/summary') {
    const q = url.searchParams.get('month') ?? '';
    const month = /^\d{4}-\d{2}$/.test(q) ? q : monthOf(todayJST());
    // 見込みは今月だけ。カレンダーを読むのに時間がかかるので、ほかの読み込みと並べて始める
    const report = month === monthOf(todayJST()) ? incomingThisMonth(env, repo, userId, month) : null;
    const [
      summary,
      trend,
      budget,
      categories,
      remind,
      changes,
      fixed,
      goals,
      accounts,
      balances,
      balanceRemind,
      catBudgets,
      widgetKey,
    ] = await Promise.all([
      repo.monthSummary(userId, month),
      repo.trend(userId, month, 6),
      repo.budget(userId),
      repo.categories(userId),
      repo.remind(userId),
      repo.changeBatches(userId, 10),
      repo.fixedCosts(userId),
      loadGoals(repo, userId, todayJST()),
      repo.accounts(userId),
      repo.balances(userId),
      repo.balanceRemind(userId),
      repo.categoryBudgets(userId),
      repo.hasWidgetKey(userId),
    ]);
    const groups = groupByParent(summary.byCategory, categories);
    const monthFixedCosts = monthFixed(fixed, month, todayJST(), categories);
    const incoming = await report;
    return json({
      ...summary,
      // 親でまとめたカテゴリ別（画面で同じ計算を持たないように、ここで作る）
      groups,
      trend,
      budget,
      categoryBudgets: catBudgets,
      // 固定費を除いた予算と支出（ADR 0021）。カテゴリの use が null なら、固定費だけで予算に届いている
      budgetUse: {
        total: budget ? budgetUse(summary.expense, budget, monthFixedCosts.all) : null,
        // 0円の予算は割合が出せないので、予算がないものとして扱う（#70）
        categories: catBudgets
          .filter((cb) => cb.amount > 0)
          .map((cb) => ({
            categoryName: cb.categoryName,
            use: budgetUse(
              groups.find((g) => g.name === cb.categoryName)?.total ?? 0,
              cb.amount,
              monthFixedCosts.byGroup.get(cb.categoryName),
              true,
            ),
          })),
      },
      // 月末の収支の見込み（ADR 0022）。calendarError なら、給料の予定が入っていない
      outlook: incoming
        ? {
            ...monthOutlook(summary.income, summary.expense, incoming.items, monthFixedCosts.all, todayJST()),
            calendarError: incoming.calendarError,
          }
        : null,
      categories: orderCategories(categories),
      remind,
      balanceRemind,
      widgetKey,
      payment: {
        defaultId: await repo.defaultPaymentAccountId(userId, accounts),
        choices: paymentAccounts(accounts).map((a) => ({ id: a.id, name: a.name })),
        kinds: PAYMENT_KINDS,
      },
      changes,
      fixedCosts: { items: fixed, monthlyTotal: monthlyTotal(fixed) },
      goals,
      assets: { kinds: ACCOUNT_KINDS, ...assetSummary(accounts, balances, monthOf(todayJST())) },
      today: todayJST(),
    });
  }

  // 予算
  if (method === 'PUT' && path === '/budget') {
    const amount = Math.max(0, Math.round(Number(body.amount) || 0));
    await repo.setBudget(userId, amount);
    return json({ ok: true, budget: amount });
  }

  // カテゴリ別予算
  if (method === 'PUT' && path === '/category-budgets') {
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    const amount = Math.max(0, Math.round(Number(body.amount) || 0));
    if (!category) return json({ error: 'カテゴリを指定してください' }, 400);
    if (amount) {
      await repo.setCategoryBudget(userId, category, amount);
    } else {
      await repo.deleteCategoryBudget(userId, category);
    }
    return json({ ok: true, category, amount });
  }

  // ウィジェットのキー（ADR 0020）。キーはここで1度だけ返し、ハッシュだけを置く
  if (method === 'POST' && path === '/widget-key') {
    const key = newWidgetKey();
    await repo.setWidgetKey(userId, await hashWidgetKey(key));
    return json({ key });
  }
  if (method === 'DELETE' && path === '/widget-key') {
    await repo.deleteWidgetKey(userId);
    return json({ ok: true });
  }

  // 固定費・サブスク（画面からの変更は人が見ているので、変更の履歴には残さない。ADR 0012）
  if (method === 'GET' && path === '/fixed/candidates') {
    const from = `${shiftMonth(monthOf(todayJST()), -5)}-01`;
    const [entries, registered] = await Promise.all([repo.expensesSince(userId, from), repo.fixedCosts(userId)]);
    return json(findRecurring(entries, registered));
  }
  if (method === 'POST' && path === '/fixed') {
    const f = sanitizeFixedCost(body);
    if (!f.amount) return json({ error: '金額を入れてください' }, 400);
    if (f.id && !(await repo.getFixedCost(userId, f.id)))
      return json({ error: 'その固定費は見つかりませんでした' }, 404);
    return json(await repo.saveFixedCost(userId, f));
  }
  const fixedMatch = path.match(/^\/fixed\/(\d+)$/);
  if (method === 'DELETE' && fixedMatch) {
    await repo.deleteFixedCost(userId, Number(fixedMatch[1]));
    return json({ ok: true });
  }

  // 貯金の目標
  if (method === 'POST' && path === '/goals') {
    const accounts = await repo.accounts(userId);
    const raw = sanitizeGoal(body);
    // 借金・カードの口座や、ない口座はつながない
    const g = {
      ...raw,
      accountIds: raw.accountIds.filter((id) => accounts.some((a) => a.id === id && !isLiability(a.kind))),
    };
    if (!g.target) return json({ error: '目標の額を入れてください' }, 400);
    if (g.id && !(await repo.getGoal(userId, g.id))) return json({ error: 'その目標は見つかりませんでした' }, 404);
    return json(await repo.saveGoal(userId, g));
  }
  const goalMatch = path.match(/^\/goals\/(\d+)$/);
  if (method === 'DELETE' && goalMatch) {
    await repo.deleteGoal(userId, Number(goalMatch[1]));
    return json({ ok: true });
  }

  // 資産（画面からの変更は人が見ているので、変更の履歴には残さない。ADR 0012）
  if (method === 'POST' && path === '/accounts') {
    const accounts = await repo.accounts(userId);
    const before = accounts.find((x) => x.id === Number(body.id));
    if (Number(body.id) && !before) return json({ error: 'その口座は見つかりませんでした' }, 404);
    return json(await repo.saveAccount(userId, mergeAccount(before, body)));
  }
  const accountMatch = path.match(/^\/accounts\/(\d+)$/);
  if (method === 'DELETE' && accountMatch) {
    await repo.deleteAccount(userId, Number(accountMatch[1]));
    return json({ ok: true });
  }
  if (path === '/balances') {
    const month = str(method === 'GET' ? url.searchParams.get('month') : body.month);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: '月が正しくありません' }, 400);
    const accounts = await repo.accounts(userId);
    if (method === 'GET') return json(balanceForm(accounts, await repo.balances(userId), month));
    const items = Array.isArray(body.items) ? (body.items as Record<string, unknown>[]) : [];
    for (const item of items) {
      const account = accounts.find((a) => a.id === Number(item.accountId));
      const balance = Math.round(Number(item.balance));
      // 空のままの口座は入れない（前の月の残高のままにする）
      if (!account || item.balance === null || item.balance === '' || !(balance >= 0)) continue;
      const contribution = isInvestment(account.kind) ? Math.max(0, Math.round(Number(item.contribution)) || 0) : 0;
      await repo.setBalance(userId, { accountId: account.id, month, balance, contribution });
    }
    return json({ ok: true });
  }

  // AI による変更の取り消し
  if (method === 'POST' && path === '/changes/undo') {
    const batch = str(body.batch);
    const changes = batch ? await repo.changesOf(userId, batch) : [];
    if (!changes.length) return json({ error: 'その変更は見つかりませんでした' }, 404);
    const outcome = await undoBatch(repo, userId, changes);
    await repo.markUndone(userId, batch);
    return json({ ok: true, ...outcome });
  }

  // いつもの支払い方法（ADR 0019）。0 は決めていない
  if (method === 'PUT' && path === '/default-payment') {
    const id = Number(body.accountId);
    if (!canSetDefaultPayment(id, await repo.accounts(userId)))
      return json({ error: 'その口座は支払い方法にできません' }, 400);
    await repo.setDefaultPaymentAccount(userId, id);
    return json({ ok: true });
  }

  // 記録忘れ通知
  if (method === 'PUT' && path === '/balance-remind') {
    await repo.setBalanceRemind(userId, body.on === true);
    return json({ ok: true });
  }
  if (method === 'PUT' && path === '/remind') {
    await repo.setRemind(userId, body.on === true);
    return json({ ok: true, remind: body.on === true });
  }

  // 記録の追加・編集・削除
  if (method === 'POST' && path === '/entries') {
    const type = body.type === 'income' ? 'income' : 'expense';
    const amount = Math.round(Number(body.amount) || 0);
    const date = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : todayJST();
    if (amount <= 0 || typeof body.category !== 'string') return json({ error: 'invalid' }, 400);
    const id = await repo.addEntry(userId, {
      type,
      category: body.category,
      amount,
      memo: str(body.memo),
      date,
      source: 'app',
    });
    return json({ ok: true, id });
  }
  const entryMatch = path.match(/^\/entries\/(\d+)$/);
  if (entryMatch) {
    const id = Number(entryMatch[1]);
    if (method === 'DELETE') return json({ ok: await repo.deleteEntry(userId, id) });
    if (method === 'PATCH') {
      await repo.updateEntry(userId, id, {
        type: body.type === 'income' || body.type === 'expense' ? body.type : undefined,
        category: typeof body.category === 'string' ? body.category : undefined,
        amount: body.amount != null ? Math.round(Number(body.amount)) : undefined,
        memo: typeof body.memo === 'string' ? body.memo : undefined,
        date: typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : undefined,
      });
      return json({ ok: true });
    }
  }

  // カテゴリ
  if (method === 'POST' && path === '/categories') {
    const name = str(body.name).trim().slice(0, 20);
    const type: EntryType = body.type === 'income' ? 'income' : 'expense';
    if (!name) return json({ error: 'invalid' }, 400);
    const parentId = Number(body.parentId) || 0;
    const error = parentError(await repo.categories(userId), { id: 0, type }, parentId);
    if (error) return json({ error }, 400);
    try {
      await repo.addCategory(userId, name, type, str(body.keywords), parentId, body.saving === true);
    } catch {
      return json({ error: '同じ名前のカテゴリがあります' }, 409);
    }
    return json({ ok: true });
  }
  if (method === 'PUT' && path === '/categories/order') {
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isFinite) : [];
    await repo.reorderCategories(userId, ids);
    return json({ ok: true });
  }
  const catMatch = path.match(/^\/categories\/(\d+)$/);
  if (catMatch) {
    const id = Number(catMatch[1]);
    if (method === 'DELETE') {
      await repo.deleteCategory(userId, id);
      return json({ ok: true });
    }
    if (method === 'PATCH') {
      const parentId = body.parentId == null ? undefined : Number(body.parentId) || 0;
      if (parentId !== undefined) {
        const cats = await repo.categories(userId);
        const self = cats.find((c) => c.id === id);
        if (!self) return json({ error: 'not found' }, 404);
        const error = parentError(cats, self, parentId);
        if (error) return json({ error }, 400);
      }
      await repo.updateCategory(userId, id, {
        parentId,
        name: typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 20) : undefined,
        keywords: typeof body.keywords === 'string' ? body.keywords : undefined,
        saving: typeof body.saving === 'boolean' ? body.saving : undefined,
      });
      return json({ ok: true });
    }
  }

  // CSVエクスポート（Excel で文字化けしないよう BOM 付き）
  if (method === 'GET' && path === '/export.csv') {
    const [rows, cats] = await Promise.all([repo.allEntries(userId), repo.categories(userId)]);
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const csv =
      '﻿日付,種別,親カテゴリ,カテゴリ,金額,店名,メモ,入力方法\n' +
      rows
        .map((r) =>
          [
            r.date,
            r.type === 'income' ? '収入' : '支出',
            parentName(cats, r.category) ?? '',
            r.category,
            r.amount,
            r.store,
            r.memo,
            r.source,
          ]
            .map(esc)
            .join(','),
        )
        .join('\n');
    return new Response(csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="kakeibo.csv"',
      },
    });
  }

  if (path.startsWith('/shift/')) return handleShiftApi(env, repo, userId, method, path, body, url);

  return json({ error: 'not found' }, 404);
}

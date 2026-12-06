import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { groupByParent, savingNames } from '../src/category';
import {
  accountChange,
  balanceChange,
  budgetChange,
  categoryBudgetChange,
  entryChange,
  fixedCostChange,
  goalChange,
  undoBatch,
} from '../src/changes';
import {
  ACCOUNT_KINDS,
  assetSummary,
  isInvestment,
  isLiability,
  mergeAccount,
  type Account,
  type AccountKind,
  type Balance,
} from '../src/assets';
import { choosePayment, unusablePaymentId } from '../src/payment';
import { loadGoals, sanitizeGoal } from '../src/goals';
import { financialOverview } from '../src/overview';
import { findRecurring, monthlyTotal, sanitizeFixedCost } from '../src/fixed';
import { Repo } from '../src/db';
import { loadReport } from '../src/shift/report';
import { monthOf, shiftMonth, todayJST } from '../src/util';
import { monthFixed } from '../src/budget';
import type { McpEnv } from './env';
import { budgetStatus, categoryTree, compareGroups, usageInsights } from './stats';

const MONTH = z
  .string()
  .regex(/^\d{4}-\d{2}$/)
  .describe('YYYY-MM（日本時間）。省略すると今月');
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

/** 読んだページの文に釣られた AI が、ほかのサイトの URL を持ち主の LINE に送らないように。文字は URI に使えるものだけ */
export const WEEKLY_REPORT_URL = /^https:\/\/claude\.ai\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/;

export const weeklyReportInput = z.object({
  body: z.string().trim().min(1).max(2000).describe('トークに出す文。数行の短いまとめにする'),
  url: z
    .string()
    // LINE の uri アクションは1000文字まで
    .max(1000)
    .regex(WEEKLY_REPORT_URL, 'claude.ai の URL だけ置ける')
    .describe('ふりかえりのページ（claude.ai のアーティファクト）'),
});

/** 結果を JSON で返す（AI が読みやすいように、文章ではなく構造で） */
const result = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] });
/** AI に直してもらうための失敗（例外ではなく、ツールの結果として返す） */
const error = (message: string) => ({ content: [{ type: 'text' as const, text: message }], isError: true });

/**
 * 家計簿の MCP サーバー（1リクエストごとに作る）。userId は LINE ログインで確かめた本人。
 * 読み取り（kakeibo:read）と、記録の追加・修正・削除（kakeibo:write）。予算やカテゴリなどの設定は変えない。
 * 金額は円の整数、日付は日本時間の 'YYYY-MM-DD'
 */
export function createServer(env: McpEnv, userId: string): McpServer {
  const repo = new Repo(env.DB);
  const server = new McpServer({ name: 'kakeibot', version: '0.1.0' });

  server.registerTool(
    'list_categories',
    {
      title: 'カテゴリの一覧',
      description:
        '家計簿のカテゴリ（支出・収入）を、親と子のまとまりで返す。keywords はトークで記録するときの自動判定に使う言葉。',
      annotations: READ_ONLY,
    },
    async () => result(categoryTree(await repo.categories(userId))),
  );

  server.registerTool(
    'search_entries',
    {
      title: '記録を探す',
      description:
        '条件に合う記録を新しい順に返す。count・expense・income は limit に関係なく条件に合うすべての件数と合計。' +
        'category に親カテゴリを渡すと、その子カテゴリの記録も含める。',
      inputSchema: z.object({
        from: DATE.optional().describe('この日以降（YYYY-MM-DD）'),
        to: DATE.optional().describe('この日まで（YYYY-MM-DD）'),
        category: z.string().optional().describe('カテゴリ名'),
        keyword: z.string().optional().describe('メモ・店名・カテゴリ名に含まれる言葉'),
        type: z.enum(['expense', 'income']).optional(),
        min_amount: z.number().int().optional(),
        max_amount: z.number().int().optional(),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      let categories: string[] | undefined;
      if (args.category) {
        const cats = await repo.categories(userId);
        const self = cats.find((c) => c.name === args.category);
        categories = [args.category, ...cats.filter((c) => self && c.parentId === self.id).map((c) => c.name)];
      }
      const found = await repo.searchEntries(userId, {
        from: args.from,
        to: args.to,
        type: args.type,
        categories,
        keyword: args.keyword,
        minAmount: args.min_amount,
        maxAmount: args.max_amount,
        limit: args.limit,
      });
      return result({ ...found, truncated: found.count > found.entries.length });
    },
  );

  server.registerTool(
    'get_summary',
    {
      title: '月の収支',
      description:
        'その月の支出・収入・収支と、支出のカテゴリ別（親でまとめ、子の内訳つき。share は支出全体に占める割合%）、月の予算。' +
        'expense は使ったお金で、貯金・投資のカテゴリ（NISA の積立など。純資産は減らない）は入れず saving に分ける。balance は収入 − 支出で、貯金・投資に回した分を含む余り。',
      inputSchema: z.object({ month: MONTH.optional() }),
      annotations: READ_ONLY,
    },
    async ({ month }) => {
      const m = month ?? monthOf(todayJST());
      const [s, cats, budget, catBudgets] = await Promise.all([
        repo.monthSummary(userId, m),
        repo.categories(userId),
        repo.budget(userId),
        repo.categoryBudgets(userId),
      ]);
      const groups = groupByParent(s.byCategory, cats).map((g) => {
        const cb = catBudgets.find((b) => b.categoryName === g.name);
        return {
          ...g,
          share: s.expense ? Math.round((g.total / s.expense) * 1000) / 10 : 0,
          budget: cb?.amount ?? null,
        };
      });
      return result({
        month: m,
        expense: s.expense,
        income: s.income,
        balance: s.income - s.expense,
        saving: s.saving,
        savingByCategory: s.savingByCategory,
        budget: budget || null,
        expenseByCategory: groups,
        incomeByCategory: s.incomeByCategory,
        entryCount: s.entries.length,
      });
    },
  );

  server.registerTool(
    'compare_months',
    {
      title: '2つの月を比べる',
      description:
        '2つの月の支出・収入と、カテゴリ別（親でまとめた）支出の差を、差の大きい順に返す。diff は month_b − month_a。',
      inputSchema: z.object({ month_a: MONTH, month_b: MONTH }),
      annotations: READ_ONLY,
    },
    async ({ month_a, month_b }) => {
      const [a, b, cats] = await Promise.all([
        repo.monthSummary(userId, month_a),
        repo.monthSummary(userId, month_b),
        repo.categories(userId),
      ]);
      return result({
        monthA: { month: month_a, expense: a.expense, income: a.income, saving: a.saving },
        monthB: { month: month_b, expense: b.expense, income: b.income, saving: b.saving },
        expenseDiff: b.expense - a.expense,
        byCategory: compareGroups(groupByParent(a.byCategory, cats), groupByParent(b.byCategory, cats)),
      });
    },
  );

  server.registerTool(
    'get_budget_status',
    {
      title: '予算のペース',
      description:
        '月の予算に対する支出のペース。固定費（自動で記録するもの）は予算から先に引いて見る。' +
        'budget は決めた予算、fixedCosts はその月の固定費、flexibleBudget は予算 − 固定費、' +
        'spent は固定費も含めた支出、flexibleSpent は固定費を除いた支出、percentUsed は flexibleBudget の何%を使ったか。' +
        'remaining は flexibleBudget − flexibleSpent（ふだんは予算 − 支出 − まだ払っていない固定費と同じ）。' +
        'dailyAverage と projectedTotal（このペースで月末まで使ったときの、固定費を含む支出）は固定費を除いた支出の日割り。' +
        'safeDailySpend は残りの日（今日を含む）に1日いくらまでなら予算に収まるか。予算がなければ budget は null。' +
        'byCategory にはカテゴリ別予算のペースも出る。固定費だけで予算に届くカテゴリは flexibleBudget が 0 以下になる。' +
        'flexibleBudget が負なのは、使いすぎではなく固定費が予算より多いということ。' +
        '固定費は払う日になったら記録されたとみなし、過ぎた月も今の固定費の登録で計算するので、' +
        'あとで足した固定費があると過ぎた月の flexibleSpent は少なめに出る。月どうしの比べには compare_months を使う。',
      inputSchema: z.object({ month: MONTH.optional() }),
      annotations: READ_ONLY,
    },
    async ({ month }) => {
      const today = todayJST();
      const m = month ?? monthOf(today);
      const [s, budget, cats, catBudgets, fixedCosts] = await Promise.all([
        repo.monthSummary(userId, m),
        repo.budget(userId),
        repo.categories(userId),
        repo.categoryBudgets(userId),
        repo.fixedCosts(userId),
      ]);
      const fixed = monthFixed(fixedCosts, m, today, cats);
      const overall = budgetStatus(m, today, s.expense, budget, fixed.all);
      const groups = groupByParent(s.byCategory, cats);
      const byCategory = catBudgets.map((cb) => {
        const spent = groups.find((g) => g.name === cb.categoryName)?.total ?? 0;
        return {
          category: cb.categoryName,
          ...budgetStatus(m, today, spent, cb.amount, fixed.byGroup.get(cb.categoryName)),
        };
      });
      return result({ ...overall, byCategory });
    },
  );

  server.registerTool(
    'get_shift_income',
    {
      title: 'シフト収入',
      description:
        'Google カレンダーのシフトから計算した、その月の入金予定・働いた分・シフト一覧と、その年に支給される給与（勤務済み・予定）と目安ライン。' +
        'jobs はバイト先ごとの時給・締め日・給料日などの設定（「目安ラインまであと何時間働けるか」の計算に使う）。',
      inputSchema: z.object({ month: MONTH.optional() }),
      annotations: { ...READ_ONLY, openWorldHint: true },
    },
    async ({ month }) => {
      const [y, m] = (month ?? monthOf(todayJST())).split('-').map(Number);
      const [report, jobs] = await Promise.all([
        loadReport(env, repo, userId, y, m, Date.now()),
        repo.shiftJobs(userId),
      ]);
      return result({ ...report, jobs });
    },
  );

  // ---------- アプリを良くする ----------
  server.registerTool(
    'get_usage_insights',
    {
      title: '使い方の分析',
      description:
        'アプリの直しどころを考えるための、使い方のまとめ（直近 months か月）。' +
        'bySource は記録の付け方（text=トーク、receipt=レシート、app=家計簿の画面、payday=給料日の自動記録、ai=AI から）、' +
        'other は「その他」になった記録（topMemos はカテゴリのキーワードに足す候補）、edited はあとで直された記録、' +
        'daysWithoutEntries は記録のない日と曜日、recordedLater はあとからまとめて付けた記録。feedback はこの人が送った要望。' +
        '改善案は、アプリの設定で直せること（キーワード・子カテゴリなど）と、アプリ自体の直し（要望として send_feedback で残す）に分けて伝える。',
      inputSchema: z.object({ months: z.number().int().min(1).max(12).default(3) }),
      annotations: READ_ONLY,
    },
    async ({ months }) => {
      const today = todayJST();
      const from = `${shiftMonth(monthOf(today), -(months - 1))}-01`;
      const [rows, feedback] = await Promise.all([repo.entriesForInsights(userId, from), repo.feedback(userId)]);
      return result({ ...usageInsights(rows, from, today), feedback });
    },
  );

  server.registerTool(
    'send_feedback',
    {
      title: 'アプリへの要望を残す',
      description:
        '家計簿アプリへの要望や不便なところを、開発者に届くよう残す（非公開）。' +
        'ユーザーが言ったことを、何に困っていて、どうなるとよいかが分かる1〜3文にまとめて送る。金額や店名などの個人の情報は入れない。',
      inputSchema: z.object({ body: z.string().min(1).max(1000).describe('要望の文') }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ body }) => {
      const id = await repo.addFeedback(userId, body.trim());
      return result({ saved: true, id });
    },
  );

  // ---------- 書き込み（スコープ kakeibo:write。許可がなければ index.ts が 403 で求め直す） ----------
  server.registerTool(
    'send_weekly_report',
    {
      title: '週のふりかえりを LINE に送る',
      description:
        '週のふりかえりの文と、そのページの URL を置く。その日の夜9時（日本時間）に、家計簿のトークへ LINE で届く。' +
        '9時を過ぎて置いたものは、次の日の夜9時に届く。前に置いてまだ届いていないものは置き換わる。' +
        'トークで「ふりかえり」と送ると、最後に置いたものがいつでも返る。',
      inputSchema: weeklyReportInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ body, url }) => {
      await repo.saveWeeklyReport(userId, body, url);
      return result({ saved: true, delivery: '今日の夜9時（日本時間）。過ぎていれば次の日の夜9時' });
    },
  );

  server.registerTool(
    'add_entries',
    {
      title: '記録を追加する',
      description:
        '家計簿に記録を追加する（まとめて30件まで）。category は list_categories の name か children の name をそのまま使う。' +
        '支出か収入かはカテゴリで決まる。1件でもカテゴリが見つからなければ、何も記録せずにエラーを返す。' +
        'レシートや購入履歴の写真から記録するときは、合計ではなく品目ごとに分けるかどうかをユーザーに合わせる。',
      inputSchema: z.object({
        entries: z
          .array(
            z.object({
              date: DATE.optional().describe('YYYY-MM-DD（日本時間）。省略すると今日'),
              category: z.string().describe('カテゴリ名'),
              amount: z.number().int().positive().describe('金額（円）'),
              memo: z.string().max(100).optional().describe('何に使ったか（例: ランチ）'),
              store: z.string().max(50).optional().describe('店名'),
              paymentAccountId: z
                .number()
                .int()
                .optional()
                .describe(
                  '払った口座の id（get_assets。使っている預金・電子マネー・カード）。省くと、口座の店の言葉か、いつもの支払い方法になる。収入には付かない',
                ),
            }),
          )
          .min(1)
          .max(30),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ entries }) => {
      const cats = await repo.categories(userId);
      const unknown = entries.map((e) => e.category).filter((name) => !cats.some((c) => c.name === name));
      if (unknown.length) {
        return error(
          `カテゴリが見つかりません: ${[...new Set(unknown)].join('、')}。list_categories の名前を使ってください。何も記録していません。`,
        );
      }
      const today = todayJST();
      const pay = await repo.paymentContext(userId);
      const typed = entries.map((e) => ({ ...e, type: cats.find((c) => c.name === e.category)?.type ?? 'expense' }));
      const wrongPayment = unusablePaymentId(typed, pay.accounts);
      if (wrongPayment) {
        return error(
          `id ${wrongPayment} の口座は支払い方法にできません（使っている預金・電子マネー・カードだけ）。get_assets の id を使ってください。何も記録していません。`,
        );
      }
      const added = [];
      for (const { type, ...e } of typed) {
        const id = await repo.addEntry(userId, {
          type,
          category: e.category,
          amount: e.amount,
          memo: e.memo ?? '',
          store: e.store ?? '',
          date: e.date ?? today,
          source: 'ai',
          paymentAccountId: choosePayment(
            { type, source: 'ai', memo: e.memo ?? '', store: e.store ?? '' },
            e.paymentAccountId ?? 0,
            pay,
          ),
        });
        added.push(await repo.mustGetEntry(userId, id));
      }
      await repo.recordChanges(
        userId,
        crypto.randomUUID(),
        added.map((e) => entryChange('insert', null, e)),
      );
      return result({ added });
    },
  );

  server.registerTool(
    'update_entry',
    {
      title: '記録を直す',
      description:
        '記録の日付・カテゴリ・金額・メモを直す（渡したものだけ変える）。id は search_entries や add_entries の結果のもの。' +
        'カテゴリを変えると、支出か収入かもそのカテゴリに合わせる。',
      inputSchema: z.object({
        id: z.number().int(),
        date: DATE.optional(),
        category: z.string().optional(),
        amount: z.number().int().positive().optional(),
        memo: z.string().max(100).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ id, date, category, amount, memo }) => {
      const before = await repo.getEntry(userId, id);
      if (!before) return error(`id ${id} の記録が見つかりません（消されたか、別の人の記録です）。`);
      let type = undefined;
      if (category) {
        const cat = (await repo.categories(userId)).find((c) => c.name === category);
        if (!cat) return error(`カテゴリ「${category}」が見つかりません。list_categories の名前を使ってください。`);
        type = cat.type;
      }
      await repo.updateEntry(userId, id, { date, category, amount, memo, type });
      const after = await repo.mustGetEntry(userId, id);
      await repo.recordChanges(userId, crypto.randomUUID(), [entryChange('update', before, after)]);
      return result({ before, after });
    },
  );

  server.registerTool(
    'delete_entry',
    {
      title: '記録を消す',
      description: '記録を1件消す。元に戻せないので、消す前に、どの記録かをユーザーに確かめる。',
      inputSchema: z.object({ id: z.number().int() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const entry = await repo.getEntry(userId, id);
      if (!entry) return error(`id ${id} の記録が見つかりません（もう消されたか、別の人の記録です）。`);
      await repo.deleteEntry(userId, id);
      await repo.recordChanges(userId, crypto.randomUUID(), [entryChange('delete', entry, null)]);
      return result({ deleted: entry });
    },
  );

  server.registerTool(
    'set_budget',
    {
      title: '月の予算を変える',
      description:
        '月の予算（支出の上限、円）を変える。0 で予算なし。category を指定するとカテゴリ別予算を変える（親カテゴリの名前。貯金・投資のカテゴリは不可）。' +
        '変える前に、いくらにするかをユーザーに確かめる。undo_changes で戻せる。',
      inputSchema: z.object({
        amount: z.number().int().min(0).describe('円。0 で予算なし'),
        category: z.string().optional().describe('親カテゴリの名前。省略すると全体予算'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ amount, category }) => {
      if (category) {
        const before = await repo.categoryBudget(userId, category);
        if (amount) {
          await repo.setCategoryBudget(userId, category, amount);
        } else {
          await repo.deleteCategoryBudget(userId, category);
        }
        await repo.recordChanges(userId, crypto.randomUUID(), [categoryBudgetChange(category, before, amount)]);
        return result({ category, before, after: amount });
      }
      const before = await repo.budget(userId);
      await repo.setBudget(userId, amount);
      await repo.recordChanges(userId, crypto.randomUUID(), [budgetChange(before, amount)]);
      return result({ before, after: amount });
    },
  );

  // ---------- 固定費・サブスク ----------
  server.registerTool(
    'list_fixed_costs',
    {
      title: '固定費・サブスクの一覧',
      description:
        '登録した固定費・サブスク（家賃・スマホ・サブスクなど）。monthlyTotal は、やめていないものを毎月かかる額にならした合計（毎年のものは12で割る）。' +
        'autoRecord が true のものは、払う日の朝に家計簿へ支出として自動で記録される。手で記録したものも含め、記録された固定費は家計簿の支出に入っている。' +
        '毎月いくら貯金・投資に回せるかは、収入の平均から支出の平均を引いて考え、固定費をもう一度は引かない。年払いのように月によって出ない分は、monthlyTotal でならして考える。',
      annotations: READ_ONLY,
    },
    async () => {
      const items = await repo.fixedCosts(userId);
      return result({ items, monthlyTotal: monthlyTotal(items) });
    },
  );

  server.registerTool(
    'find_recurring_payments',
    {
      title: '固定費の候補を探す',
      description:
        '直近 months か月の記録から、毎月のように同じくらいの金額で出ている支払い（固定費・サブスクの候補）を探す。登録済みのものは除く。' +
        '見つけたものを登録するかは、ユーザーに確かめてから save_fixed_cost で登録する。',
      inputSchema: z.object({ months: z.number().int().min(2).max(12).default(6) }),
      annotations: READ_ONLY,
    },
    async ({ months }) => {
      const from = `${shiftMonth(monthOf(todayJST()), -(months - 1))}-01`;
      const [entries, registered] = await Promise.all([repo.expensesSince(userId, from), repo.fixedCosts(userId)]);
      return result(findRecurring(entries, registered));
    },
  );

  server.registerTool(
    'save_fixed_cost',
    {
      title: '固定費を登録・変更する',
      description:
        '固定費・サブスクを登録する（id を省く）か、変える（id を渡す。渡したものだけでなく、すべての項目を送る）。' +
        'やめたサブスクは消さずに active を false にすると、あとで見返せる。category は支出のカテゴリ名（list_categories）。undo_changes で戻せる。',
      inputSchema: z.object({
        id: z.number().int().optional(),
        name: z.string().min(1).max(30),
        amount: z.number().int().positive().describe('1回に払う額（円）'),
        category: z.string(),
        cycle: z.enum(['monthly', 'yearly']).default('monthly'),
        day: z.number().int().min(1).max(31).default(1).describe('払う日（31は月末）'),
        month: z.number().int().min(0).max(12).optional().describe('毎年のとき、払う月（1〜12）。毎月なら省くか 0'),
        active: z.boolean().default(true),
        autoRecord: z
          .boolean()
          .default(true)
          .describe('払う日の朝に家計簿へ自動で記録する。true のものは手で記録しないようユーザーに伝える'),
        memo: z.string().max(100).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      const cats = await repo.categories(userId);
      if (!cats.some((c) => c.name === args.category && c.type === 'expense')) {
        return error(`支出のカテゴリ「${args.category}」が見つかりません。list_categories の名前を使ってください。`);
      }
      const before = args.id ? await repo.getFixedCost(userId, args.id) : null;
      if (args.id && !before) return error(`id ${args.id} の固定費が見つかりません。`);
      const saved = await repo.saveFixedCost(userId, sanitizeFixedCost({ ...args, id: args.id ?? 0 }));
      await repo.recordChanges(userId, crypto.randomUUID(), [
        fixedCostChange(before ? 'update' : 'insert', before, saved),
      ]);
      return result({ before, after: saved });
    },
  );

  server.registerTool(
    'delete_fixed_cost',
    {
      title: '固定費を消す',
      description:
        '固定費を消す。やめたサブスクは、消さずに save_fixed_cost で active を false にする方がよい。undo_changes で戻せる。',
      inputSchema: z.object({ id: z.number().int() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const before = await repo.getFixedCost(userId, id);
      if (!before) return error(`id ${id} の固定費が見つかりません。`);
      await repo.deleteFixedCost(userId, id);
      await repo.recordChanges(userId, crypto.randomUUID(), [fixedCostChange('delete', before, null)]);
      return result({ deleted: before });
    },
  );

  // ---------- 目標 ----------
  server.registerTool(
    'list_goals',
    {
      title: '貯金の目標と見通し',
      description:
        '貯金の目標（金額・期限・今貯まっている額）と見通し。monthlySurplus は直近3か月（今月を除く）の収支の平均で、記録のない月は数えない。' +
        'perMonth は期限までに届くための毎月の額、reachMonth と onTrack は、余りをすべてその目標に回したときに届く月と、期限に間に合うか。' +
        '目標が複数あれば余りを分け合うので、perMonth の合計と monthlySurplus を比べて考える。' +
        'accountIds で口座をつないだ目標の saved は、口座の今の残高の合計（残高は get_assets の month の時点）。' +
        'つないでいない目標の saved はユーザーが入れた額なので、古ければ今いくら貯まっているかを聞いて save_goal で直すか、口座をつなぐ。',
      annotations: READ_ONLY,
    },
    async () => result(await loadGoals(repo, userId, todayJST())),
  );

  server.registerTool(
    'save_goal',
    {
      title: '目標を登録・変更する',
      description:
        '貯金の目標を登録する（id を省く）か、変える（id を渡す。すべての項目を送る）。今貯まっている額（saved）の更新にも使う。undo_changes で戻せる。',
      inputSchema: z.object({
        id: z.number().int().optional(),
        name: z.string().min(1).max(30),
        target: z.number().int().positive().describe('目標の額（円）'),
        saved: z.number().int().min(0).default(0).describe('今貯まっている額（円）。accountIds を渡すときは使わない'),
        accountIds: z
          .array(z.number().int())
          .max(10)
          .default([])
          .describe(
            'この目標のために貯めている口座（get_assets の id。借金は除く）。渡すと、今貯まっている額は口座の今の残高の合計になる',
          ),
        deadline: z
          .string()
          .regex(/^(\d{4}-(0[1-9]|1[0-2]))?$/)
          .optional()
          .describe("期限の月 'YYYY-MM'。なければ省くか ''"),
        memo: z.string().max(100).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      const before = args.id ? await repo.getGoal(userId, args.id) : null;
      if (args.id && !before) return error(`id ${args.id} の目標が見つかりません。`);
      const accounts = await repo.accounts(userId);
      const wrong = args.accountIds.find((id) => !accounts.some((a) => a.id === id && !isLiability(a.kind)));
      if (wrong)
        return error(`id ${wrong} の口座が見つからないか、借金かカードの口座です。get_assets の id を使ってください。`);
      const saved = await repo.saveGoal(userId, sanitizeGoal({ ...args, id: args.id ?? 0 }));
      await repo.recordChanges(userId, crypto.randomUUID(), [goalChange(before ? 'update' : 'insert', before, saved)]);
      return result({ before, after: saved });
    },
  );

  server.registerTool(
    'delete_goal',
    {
      title: '目標を消す',
      description: '目標を消す。undo_changes で戻せる。',
      inputSchema: z.object({ id: z.number().int() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const before = await repo.getGoal(userId, id);
      if (!before) return error(`id ${id} の目標が見つかりません。`);
      await repo.deleteGoal(userId, id);
      await repo.recordChanges(userId, crypto.randomUUID(), [goalChange('delete', before, null)]);
      return result({ deleted: before });
    },
  );

  // ---------- 資産と借金 ----------
  server.registerTool(
    'get_assets',
    {
      title: '資産と借金',
      description:
        '口座ごとの今の残高（month はその残高を入れた月。古ければ今の残高を聞いて record_balances で入れる）、資産・借金・純資産の合計、' +
        '資産の種類ごとの割合（allocation）、月ごとの純資産と、投資の口座で入れた額（contribution）と値動き（marketGain）。' +
        '借金とカードの balance は返していない額（liability が true）。資産の分け方の見直しや推移のふりかえりに使う。銘柄や商品を勧めるのではなく、数字をもとに考え方を一緒に整理する。',
      inputSchema: z.object({ months: z.number().int().min(1).max(36).default(12) }),
      annotations: READ_ONLY,
    },
    async ({ months }) => {
      const [accounts, balances] = await Promise.all([repo.accounts(userId), repo.balances(userId)]);
      return result({ kinds: ACCOUNT_KINDS, ...assetSummary(accounts, balances, monthOf(todayJST()), months) });
    },
  );

  server.registerTool(
    'save_account',
    {
      title: '口座を登録・変更する',
      description:
        '資産や借金の口座を登録する（id を省く）か、変える（id を渡す。省いた項目は今の値のまま）。' +
        '解約した口座は active を false にする（これまでの残高は残る。消すのは家計簿の画面から）。' +
        'クレジットカード（card）は、締め日・支払日（31 は月末）も送る。0 にすると決めていない扱い。undo_changes で戻せる。',
      inputSchema: z.object({
        id: z.number().int().optional(),
        name: z.string().min(1).max(30),
        kind: z
          .enum(Object.keys(ACCOUNT_KINDS) as [AccountKind, ...AccountKind[]])
          .describe(JSON.stringify(ACCOUNT_KINDS)),
        active: z.boolean().optional().describe('解約したら false。登録で省くと true'),
        memo: z.string().max(100).optional(),
        closingDay: z.number().int().min(0).max(31).optional().describe('カードの締め日'),
        paymentDay: z.number().int().min(0).max(31).optional().describe('カードの支払日'),
        aliases: z
          .string()
          .max(100)
          .optional()
          .describe(
            '支払い方法として指す言葉（「、」「,」か空白で区切る。例「ペイペイ、paypay」）。トークの1行の頭か終わりに書くと、この口座で払ったことになる',
          ),
        storeWords: z
          .string()
          .max(100)
          .optional()
          .describe(
            'メモや店名にこの言葉があれば、この口座で払ったことにする（「、」「,」で区切る。空白は言葉の一部）。支払い方法にできない種類（NISA など）に変えると、呼び名と店の言葉は消える',
          ),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      const accounts = await repo.accounts(userId);
      const before = accounts.find((a) => a.id === args.id) ?? null;
      if (args.id && !before) return error(`id ${args.id} の口座が見つかりません。`);
      // 省いた項目は入力に現れない（zod の optional）ので、前の値のまま残る
      const account = mergeAccount(before ?? undefined, { ...args, id: args.id ?? 0 });
      const saved = await repo.saveAccount(userId, account);
      await repo.recordChanges(userId, crypto.randomUUID(), [
        accountChange(before ? 'update' : 'insert', before, saved),
      ]);
      return result({ before, after: saved });
    },
  );

  server.registerTool(
    'record_balances',
    {
      title: '月の残高を入れる',
      description:
        '口座ごとの、その月の残高を入れる（同じ月をもう一度入れると上書き）。借金は返していない額を正の数で。' +
        'contribution はその月に入れた額（積立など）で、投資の口座（NISA・iDeCo・証券・暗号資産）だけ使う。省くと前の月と同じ額にする。undo_changes で戻せる。',
      inputSchema: z.object({
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .optional()
          .describe("'YYYY-MM'。省くと今月"),
        items: z
          .array(
            z.object({
              accountId: z.number().int(),
              balance: z.number().int().min(0),
              contribution: z.number().int().min(0).optional(),
            }),
          )
          .min(1)
          .max(30),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ month = monthOf(todayJST()), items }) => {
      const accounts = await repo.accounts(userId);
      const missing = items.find((i) => !accounts.some((a) => a.id === i.accountId));
      if (missing) return error(`id ${missing.accountId} の口座が見つかりません。get_assets の id を使ってください。`);
      const changes = [];
      for (const item of items) {
        const account = accounts.find((a) => a.id === item.accountId) as Account;
        const previous = await repo.getBalance(userId, account.id, shiftMonth(month, -1));
        const after: Balance = {
          accountId: account.id,
          month,
          balance: item.balance,
          contribution: isInvestment(account.kind) ? (item.contribution ?? previous?.contribution ?? 0) : 0,
        };
        const before = await repo.getBalance(userId, account.id, month);
        await repo.setBalance(userId, after);
        changes.push(balanceChange(account.name, before, after));
      }
      await repo.recordChanges(userId, crypto.randomUUID(), changes);
      return result({ month, recorded: changes.map((c) => c.summary) });
    },
  );

  // ---------- 相談のまとめ ----------
  server.registerTool(
    'get_financial_overview',
    {
      title: 'お金の相談のまとめ',
      description:
        'お金の相談を始めるときに最初に呼ぶ。直近3か月（今月を除く。記録のない月は数えない）の収入・支出・余りの平均、' +
        '（expense は使ったお金。NISA の積立などの貯金・投資は saving に分け、surplus は収入 − 支出、leftAfterSaving は貯金・投資に回したあとに残る額）、' +
        'カテゴリごとの支出の平均と割合、固定費（毎月にならした額）、予算と平均の差、預金・現金で生活費の何か月分を持っているか、' +
        '目標ごとの毎月の額と見通し（totalPerMonth と monthlySurplus を比べる）、資産の合計・分け方・期間中の変化（積み立てた分と値動き）を返す。' +
        '相談の例：毎月いくら貯金・投資に回せるか、目標から逆算するといくら要るか、資産の分け方の見直し、資産の推移のふりかえり、お金の使い方。' +
        'warnings に入っていることは、答える前にユーザーに確かめる（収入を記録していない月があると余りが実際より少なく出る、など）。' +
        '細かく見るときは search_entries・get_summary・list_fixed_costs・list_goals・get_assets を使う。' +
        '銘柄や商品を名指しで勧めず、数字をもとに考え方と選び方を一緒に整理する。',
      annotations: READ_ONLY,
    },
    async () => {
      const today = todayJST();
      const thisMonth = monthOf(today);
      const months = [3, 2, 1].map((k) => shiftMonth(thisMonth, -k));
      const [summaries, categories, fixedCosts, goals, accounts, balances, budget, catBudgets] = await Promise.all([
        Promise.all(months.map((m) => repo.monthSummary(userId, m))),
        repo.categories(userId),
        repo.fixedCosts(userId),
        loadGoals(repo, userId, today),
        repo.accounts(userId),
        repo.balances(userId),
        repo.budget(userId),
        repo.categoryBudgets(userId),
      ]);
      return result(
        financialOverview({
          thisMonth,
          months: summaries.map((s) => ({
            month: s.month,
            income: s.income,
            expense: s.expense,
            saving: s.saving,
            byCategory: Object.fromEntries(groupByParent(s.byCategory, categories).map((g) => [g.name, g.total])),
          })),
          savings: savingNames(categories),
          fixedCosts,
          budget,
          categoryBudgets: catBudgets,
          goals,
          assets: assetSummary(accounts, balances, thisMonth, 12),
        }),
      );
    },
  );

  // ---------- 変更の履歴と取り消し ----------
  server.registerTool(
    'list_changes',
    {
      title: 'AI による変更の履歴',
      description:
        'AI（このサーバー）が家計簿に加えた変更を、1回の依頼ごとに新しい順で返す。batch を undo_changes に渡すと、その回の変更を戻せる。',
      inputSchema: z.object({ limit: z.number().int().min(1).max(50).default(10) }),
      annotations: READ_ONLY,
    },
    async ({ limit }) => result(await repo.changeBatches(userId, limit)),
  );

  server.registerTool(
    'undo_changes',
    {
      title: '変更を取り消す',
      description:
        'AI が加えた変更を、1回の依頼の単位で元に戻す。batch を省くと、まだ取り消していない直前の回を戻す。' +
        'その後にユーザーが直した記録は戻さず skipped で返す。戻す前に、どの変更を戻すかをユーザーに確かめる。',
      inputSchema: z.object({ batch: z.string().optional().describe('list_changes の batch') }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ batch }) => {
      const target = batch ?? (await repo.latestUndoableBatch(userId));
      if (!target) return error('取り消せる変更がありません。');
      const changes = await repo.changesOf(userId, target);
      if (!changes.length) return error(`変更 ${target} が見つかりません。list_changes の batch を使ってください。`);
      const outcome = await undoBatch(repo, userId, changes);
      await repo.markUndone(userId, target);
      return result({ batch: target, ...outcome });
    },
  );

  return server;
}

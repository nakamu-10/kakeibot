import type { Category, Env } from './types';
import { Repo } from './db';
import { groupByParent, orderCategories } from './category';
import { budgetUse, monthFixed, type BudgetUse } from './budget';
import type { FixedCost } from './fixed';
import { daysInMonth, monthOf, todayJST } from './util';

export interface Remaining {
  name: string;
  budget: number;
  spent: number;
  remaining: number;
}

export interface WidgetData {
  month: string;
  daysLeft: number;
  total: Remaining | null;
  categories: Remaining[];
}

/**
 * 固定費を除いた予算と支出で返す。貼ってあるスクリプトは予算で割るので、固定費だけで予算に届いたとき
 * （固定費を除いた予算が 0 以下）は、決めた予算と、固定費も足した支出で返す。残りは同じで、超えていれば棒とリングは赤でいっぱいになる
 */
function remaining(name: string, use: BudgetUse): Remaining {
  const [budget, spent] = use.budget > 0 ? [use.budget, use.spent] : [use.budget + use.fixed, use.spent + use.fixed];
  return { name, budget, spent, remaining: budget - spent };
}

/**
 * 予算を決めたものだけを返す。カテゴリは画面と同じ並び順。
 * 予算は名前で残るので、あとで子にしたものや貯金にしたものは、使った額が数えられないので出さない。
 * 予算と使った額は固定費を除いた額にする（ADR 0021）。固定費だけで予算に届き、ほかに使っていないカテゴリと、
 * 0円の予算（スクリプトが 0 で割る）は出さない
 */
export function widgetData(
  today: string,
  expense: number,
  groups: { name: string; total: number }[],
  cats: Pick<Category, 'id' | 'name' | 'type' | 'sort' | 'parentId' | 'saving'>[],
  budget: number,
  categoryBudgets: { categoryName: string; amount: number }[],
  fixedCosts: Pick<FixedCost, 'amount' | 'category' | 'cycle' | 'day' | 'month' | 'active' | 'autoRecord'>[],
): WidgetData {
  const month = monthOf(today);
  const fixed = monthFixed(fixedCosts, month, today, cats);
  const ids = new Set(cats.map((c) => c.id));
  const budgeted = orderCategories(cats).flatMap((c) => {
    const isTop = c.parentId === 0 || !ids.has(c.parentId);
    const cb = categoryBudgets.find((b) => b.categoryName === c.name);
    if (!isTop || c.type !== 'expense' || c.saving || !cb || cb.amount <= 0) return [];
    const spent = groups.find((g) => g.name === c.name)?.total ?? 0;
    const use = budgetUse(spent, cb.amount, fixed.byGroup.get(c.name), true);
    return use ? [remaining(c.name, use)] : [];
  });
  const total = budget ? budgetUse(expense, budget, fixed.all) : null;
  return {
    month,
    daysLeft: daysInMonth(month) - Number(today.slice(8, 10)) + 1,
    total: total ? remaining('全体', total) : null,
    categories: budgeted,
  };
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export function newWidgetKey(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** 32 バイトの乱数なので総当たりでは当たらず、遅いハッシュは要らない（ADR 0020） */
export async function hashWidgetKey(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 「Bearer <キー>」のキー。なければ null */
export function bearerKey(header: string | null): string | null {
  return header?.match(/^Bearer\s+(\S+)\s*$/i)?.[1] ?? null;
}

/** 今月の予算の残り。ウィジェットの表示と、記録したあとの残りで同じ計算を使う */
export async function loadWidgetData(repo: Repo, userId: string): Promise<WidgetData> {
  const today = todayJST();
  const [s, budget, cats, catBudgets, fixedCosts] = await Promise.all([
    repo.monthSummary(userId, monthOf(today)),
    repo.budget(userId),
    repo.categories(userId),
    repo.categoryBudgets(userId),
    repo.fixedCosts(userId),
  ]);
  return widgetData(today, s.expense, groupByParent(s.byCategory, cats), cats, budget, catBudgets, fixedCosts);
}

/** GET /widget/remaining。iPhone のウィジェットが、ウィジェットのキーで予算の残りを読む */
export async function handleWidget(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'GET') return widgetJson({ error: 'method not allowed' }, 405);
  const key = bearerKey(req.headers.get('authorization'));
  const repo = new Repo(env.DB);
  const userId = key ? await repo.userIdByWidgetKey(await hashWidgetKey(key)) : null;
  if (!userId) return widgetJson({ error: 'unauthorized' }, 401);
  return widgetJson(await loadWidgetData(repo, userId));
}

// ウィジェットは数分おきに読みに来る。途中の経路に残りの額を残さない
export function widgetJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

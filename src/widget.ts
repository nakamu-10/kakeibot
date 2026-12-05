import type { Env } from './types';
import { Repo } from './db';
import { groupByParent } from './category';
import { daysInMonth, monthOf, todayJST } from './util';

interface Remaining {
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

const remaining = (name: string, budget: number, spent: number): Remaining => ({
  name,
  budget,
  spent,
  remaining: budget - spent,
});

/** 予算を決めたものだけを返す。カテゴリは予算を決めた順 */
export function widgetData(
  today: string,
  expense: number,
  groups: { name: string; total: number }[],
  budget: number,
  categoryBudgets: { categoryName: string; amount: number }[],
): WidgetData {
  const month = monthOf(today);
  return {
    month,
    daysLeft: daysInMonth(month) - Number(today.slice(8, 10)) + 1,
    total: budget ? remaining('全体', budget, expense) : null,
    categories: categoryBudgets.map((cb) =>
      remaining(cb.categoryName, cb.amount, groups.find((g) => g.name === cb.categoryName)?.total ?? 0),
    ),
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

/** GET /widget/remaining。iPhone のウィジェットが、ウィジェットのキーで予算の残りを読む */
export async function handleWidget(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'GET') return widgetJson({ error: 'method not allowed' }, 405);
  const key = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const repo = new Repo(env.DB);
  const userId = key ? await repo.userIdByWidgetKey(await hashWidgetKey(key)) : null;
  if (!userId) return widgetJson({ error: 'unauthorized' }, 401);

  const today = todayJST();
  const [s, budget, cats, catBudgets] = await Promise.all([
    repo.monthSummary(userId, monthOf(today)),
    repo.budget(userId),
    repo.categories(userId),
    repo.categoryBudgets(userId),
  ]);
  return widgetJson(widgetData(today, s.expense, groupByParent(s.byCategory, cats), budget, catBudgets));
}

// ウィジェットは数分おきに読みに来る。途中の経路に残りの額を残さない
function widgetJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

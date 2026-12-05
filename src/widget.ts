import type { Category, Env } from './types';
import { Repo } from './db';
import { groupByParent, orderCategories } from './category';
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

/**
 * 予算を決めたものだけを返す。カテゴリは画面と同じ並び順。
 * 予算は名前で残るので、あとで子にしたものや貯金にしたものは、使った額が数えられないので出さない
 */
export function widgetData(
  today: string,
  expense: number,
  groups: { name: string; total: number }[],
  cats: Pick<Category, 'id' | 'name' | 'type' | 'sort' | 'parentId' | 'saving'>[],
  budget: number,
  categoryBudgets: { categoryName: string; amount: number }[],
): WidgetData {
  const month = monthOf(today);
  const ids = new Set(cats.map((c) => c.id));
  const budgeted = orderCategories(cats).flatMap((c) => {
    const isTop = c.parentId === 0 || !ids.has(c.parentId);
    const cb = categoryBudgets.find((b) => b.categoryName === c.name);
    if (!isTop || c.type !== 'expense' || c.saving || !cb) return [];
    return [remaining(c.name, cb.amount, groups.find((g) => g.name === c.name)?.total ?? 0)];
  });
  return {
    month,
    daysLeft: daysInMonth(month) - Number(today.slice(8, 10)) + 1,
    total: budget ? remaining('全体', budget, expense) : null,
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

/** GET /widget/remaining。iPhone のウィジェットが、ウィジェットのキーで予算の残りを読む */
export async function handleWidget(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'GET') return widgetJson({ error: 'method not allowed' }, 405);
  const key = bearerKey(req.headers.get('authorization'));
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
  return widgetJson(widgetData(today, s.expense, groupByParent(s.byCategory, cats), cats, budget, catBudgets));
}

// ウィジェットは数分おきに読みに来る。途中の経路に残りの額を残さない
function widgetJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

import type { Category, Entry } from './types';
import type { FixedCost } from './fixed';
import { parentName, savingNames } from './category';
import { daysInMonth, yen } from './util';

const WARN_RATIOS = [1, 0.9, 0.8];

type Spending = Pick<Entry, 'type' | 'category' | 'amount'>;

/**
 * 予算の何%を使ったか。予算が 0 以下なら割合は出せないので null。
 * 100% までは切り捨てる。四捨五入だと 79.6% が「80%」と出て、まだ8割に届いていないのに届いたように見える。
 * 超えたら切り上げる。切り捨てると ¥1 超えただけでも「100%」になり、超えたように見えない
 */
export function usedPercent(spent: number, budget: number): number | null {
  if (budget <= 0) return null;
  // spent / budget * 100 だと、29 / 100 が 28.999… になって 28% と出る
  const raw = (spent * 100) / budget;
  return spent > budget ? Math.ceil(raw) : Math.floor(raw);
}

/**
 * 「食費の予算残り ¥12,000（60% 使用）」。name を省くと全体の予算。
 * fixed があるときは、spent と budget に固定費を除いた額を渡す
 */
export function budgetLine(spent: number, budget: number, name = '', fixed = 0): string {
  const prefix = name ? `${name}の` : '';
  const scope = fixed ? '固定費を除いて' : '';
  const percent = usedPercent(spent, budget);
  if (percent === null) {
    const reason = fixed ? '（固定費だけで予算に届いています）' : '';
    if (spent > budget) return `${prefix}予算を ${yen(spent - budget)} 超えています${reason}`;
    return fixed ? `${prefix}予算は固定費だけで使い切っています` : `${prefix}予算を使い切っています`;
  }
  if (spent > budget) return `${prefix}予算を ${yen(spent - budget)} 超えています（${scope}${percent}% 使用）`;
  return `${prefix}予算残り ${yen(budget - spent)}（${scope}${percent}% 使用）`;
}

export interface MonthFixed {
  total: number;
  paid: number;
}

const NO_FIXED: MonthFixed = { total: 0, paid: 0 };

/**
 * その月に払う固定費を、全体と親カテゴリごとに足す（ADR 0021）。
 * 自動で記録するものだけを数え、払う日が今日までなら記録されたとみなす。自動の記録は朝8時なので、
 * 今日の分を「まだ」にすると記録のあと夜まで二重に引いてしまう。
 * 手で記録するものは、いつ記録されるか分からないので、ふつうの支出として扱う。
 * 貯金・投資のカテゴリのものは支出ではないので数えない
 */
export function monthFixed(
  list: Pick<FixedCost, 'amount' | 'category' | 'cycle' | 'day' | 'month' | 'active' | 'autoRecord'>[],
  month: string,
  today: string,
  cats: Pick<Category, 'id' | 'name' | 'type' | 'parentId' | 'saving'>[],
): { all: MonthFixed; byGroup: Map<string, MonthFixed> } {
  const saving = savingNames(cats);
  const all = { ...NO_FIXED };
  const byGroup = new Map<string, MonthFixed>();
  for (const f of list) {
    if (!f.active || !f.autoRecord || saving.has(f.category)) continue;
    if (f.cycle === 'yearly' && f.month !== Number(month.slice(5, 7))) continue;
    const payDate = `${month}-${String(Math.min(f.day, daysInMonth(month))).padStart(2, '0')}`;
    const paid = payDate <= today ? f.amount : 0;
    const group = parentName(cats, f.category) ?? f.category;
    const g = byGroup.get(group) ?? { ...NO_FIXED };
    g.total += f.amount;
    g.paid += paid;
    byGroup.set(group, g);
    all.total += f.amount;
    all.paid += paid;
  }
  return { all, byGroup };
}

interface BudgetInput {
  /** 固定費も含めた、その月の支出 */
  spent: number;
  /** この記録で増えた支出 */
  added: number;
  budget: number;
  fixed?: MonthFixed;
  today: string;
  /** 省くと全体の予算 */
  name?: string;
  /** 先月の分を記録したときは、もう使い方を変えられないので警告しない */
  warn: boolean;
}

/** 「予算 食費 なし」「予算 食費 00」のように、カテゴリの予算を消す金額か */
export const clearsBudget = (amount: string) => amount === 'なし' || Number(amount) === 0;

export interface BudgetUse {
  /** 固定費を除いた予算 */
  budget: number;
  /** 固定費を除いた支出 */
  spent: number;
  /** その月の固定費 */
  fixed: number;
  /** 固定費を除いた予算の何%を使ったか（usedPercent） */
  percent: number | null;
}

/**
 * 固定費を予算から先に引く。まだ払っていない分も引いておく（ADR 0021）。
 * 固定費だけで予算に届き、ほかに使っていないカテゴリ（家賃だけの「住居」など）は、
 * 残りを見ても使い方を変えられないので null
 */
export function budgetUse(spent: number, budget: number, fixed = NO_FIXED, isCategory = false): BudgetUse | null {
  const free = budget - fixed.total;
  // 自動の記録を手で消したり減らしたりすると、払ったはずの額が支出に入っておらず、負になる
  const used = Math.max(0, spent - fixed.paid);
  if (isCategory && free <= 0 && used === 0) return null;
  return { budget: free, spent: used, fixed: fixed.total, percent: usedPercent(used, free) };
}

/** 予算の残りの行と、8割などの警告 */
export function budgetReport(input: BudgetInput): { line: string | null; alert: string | null } {
  const { spent, added, today, name = '', warn } = input;
  const fixed = input.fixed ?? NO_FIXED;
  const use = budgetUse(spent, input.budget, fixed, name !== '');
  if (!use) return { line: null, alert: null };
  const before = Math.max(0, spent - added - fixed.paid);
  return {
    line: budgetLine(use.spent, use.budget, name, use.fixed),
    alert: warn ? budgetAlert(before, use.spent, use.budget, today, name, use.fixed) : null,
  };
}

/**
 * 記録を足したり直したりして、親カテゴリごとと月の合計で、支出がいくら増えたか。
 * before は直す前の記録（新しく足したなら空）。収入と貯金・投資は支出に数えない
 */
export function spendingDelta(
  after: Spending[],
  before: Spending[],
  cats: Pick<Category, 'id' | 'name' | 'type' | 'parentId' | 'saving'>[],
): { byGroup: Map<string, number>; total: number } {
  const saving = savingNames(cats);
  const byGroup = new Map<string, number>();
  let total = 0;
  const add = (e: Spending, sign: number) => {
    if (e.type !== 'expense' || saving.has(e.category)) return;
    const group = parentName(cats, e.category) ?? e.category;
    byGroup.set(group, (byGroup.get(group) ?? 0) + sign * e.amount);
    total += sign * e.amount;
  };
  for (const e of after) add(e, 1);
  for (const e of before) add(e, -1);
  return { byGroup, total };
}

/**
 * 8割・9割・10割をこの記録でまたいだときの警告。超えたあとは、支出が増えるたびに出す。
 * name を省くと全体の予算。today は月末までの日数を出すのに使う
 */
export function budgetAlert(
  before: number,
  after: number,
  budget: number,
  today: string,
  name = '',
  fixed = 0,
): string | null {
  if (after <= before) return null;
  const subject = (name || '今月の支出') + (fixed ? '（固定費を除く）' : '');
  if (after > budget) return `${subject}が予算を超えています。超えた額は ${yen(after - budget)} です。`;
  const crossed = WARN_RATIOS.find((r) => before < budget * r && budget * r <= after);
  if (!crossed) return null;
  if (crossed === 1) return `${subject}の予算を使い切りました。`;
  const daysLeft = daysInMonth(today.slice(0, 7)) - Number(today.slice(8, 10)) + 1;
  const perDay = Math.floor((budget - after) / daysLeft);
  return (
    `${subject}が予算の${crossed * 10}割を超えました。残りは ${yen(budget - after)} です。\n` +
    `月末まであと${daysLeft}日なので、1日 ${yen(perDay)} までにすると収まります。`
  );
}

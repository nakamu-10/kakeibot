import type { Category, Entry } from './types';
import { parentName, savingNames } from './category';
import { daysInMonth, yen } from './util';

const WARN_RATIOS = [1, 0.9, 0.8];

type Spending = Pick<Entry, 'type' | 'category' | 'amount'>;

/** 「食費の予算残り ¥12,000（60% 使用）」。name を省くと全体の予算 */
export function budgetLine(spent: number, budget: number, name = ''): string {
  const prefix = name ? `${name}の` : '';
  if (spent > budget) {
    // 切り捨てると ¥1 超えただけでも「100% 使用」になり、超えたように見えない
    const over = Math.ceil((spent * 100) / budget);
    return `${prefix}予算を ${yen(spent - budget)} 超えています（${over}% 使用）`;
  }
  // 四捨五入だと 79.6% が「80%」と出て、まだ8割に届いていないのに届いたように見える
  const percent = Math.floor((spent * 100) / budget);
  return `${prefix}予算残り ${yen(budget - spent)}（${percent}% 使用）`;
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
  // 収入に同じ名前のカテゴリがあっても、支出の親を引く
  const expenseCats = cats.filter((c) => c.type === 'expense');
  const saving = savingNames(expenseCats);
  const byGroup = new Map<string, number>();
  let total = 0;
  const add = (e: Spending, sign: number) => {
    if (e.type !== 'expense' || saving.has(e.category)) return;
    const group = parentName(expenseCats, e.category) ?? e.category;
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
export function budgetAlert(before: number, after: number, budget: number, today: string, name = ''): string | null {
  if (after <= before) return null;
  const subject = name || '今月の支出';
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

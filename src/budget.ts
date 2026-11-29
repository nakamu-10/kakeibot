import { daysInMonth, yen } from './util';

const WARN_RATIOS = [1, 0.9, 0.8];

/** 「食費の予算残り ¥12,000（60% 使用）」。name を省くと全体の予算 */
export function budgetLine(spent: number, budget: number, name = ''): string {
  const prefix = name ? `${name}の` : '';
  // 四捨五入だと 79.6% が「80%」と出て、まだ8割に届いていないのに届いたように見える
  const percent = Math.floor((spent / budget) * 100);
  if (spent > budget) return `${prefix}予算を ${yen(spent - budget)} 超えています（${percent}% 使用）`;
  return `${prefix}予算残り ${yen(budget - spent)}（${percent}% 使用）`;
}

/**
 * 8割・9割・10割をこの記録でまたいだときの警告。超えたあとは記録のたびに出す。
 * name を省くと全体の予算。today は月末までの日数を出すのに使う
 */
export function budgetAlert(before: number, after: number, budget: number, today: string, name = ''): string | null {
  const subject = name || '今月の支出';
  if (after > budget) return `${subject}が予算を超えています。超えた額は ${yen(after - budget)} です。`;
  const crossed = WARN_RATIOS.find((r) => before < budget * r && budget * r <= after);
  if (!crossed) return null;
  if (crossed === 1) return `${subject}の予算を使い切りました。`;
  // 月末まで今日を含めて何日あるか
  const daysLeft = daysInMonth(today.slice(0, 7)) - Number(today.slice(8, 10)) + 1;
  const perDay = Math.floor((budget - after) / daysLeft);
  return (
    `${subject}が予算の${crossed * 10}割を超えました。残りは ${yen(budget - after)} です。\n` +
    `月末まであと${daysLeft}日なので、1日 ${yen(perDay)} までにすると収まります。`
  );
}

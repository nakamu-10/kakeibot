import { yen } from './util';

const WARN_RATIO = 0.8;

/** 「食費の予算残り ¥12,000（60% 使用）」。name を省くと全体の予算 */
export function budgetLine(spent: number, budget: number, name = ''): string {
  const prefix = name ? `${name}の` : '';
  // 四捨五入だと 79.6% が「80%」と出て、警告がないのに8割に見える
  const percent = Math.floor((spent / budget) * 100);
  if (spent > budget) return `${prefix}予算を ${yen(spent - budget)} 超えています（${percent}% 使用）`;
  const warn = spent >= budget * WARN_RATIO ? '。8割を超えました' : '';
  return `${prefix}予算残り ${yen(budget - spent)}（${percent}% 使用${warn}）`;
}

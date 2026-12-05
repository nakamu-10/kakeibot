import type { MonthFixed } from './budget';

export interface IncomingPay {
  payDate: string;
  total: number;
}

export interface MonthOutlook {
  /** 月末の収支の見込み */
  balance: number;
  /** これから入る予定の収入 */
  incomeLeft: number;
  /** これから入る日（重なりなし・早い順） */
  payDates: string[];
  /** これから払う固定費 */
  fixedLeft: number;
}

/**
 * 月末の収支の見込み（ADR 0022）。記録した収支に、これから入る収入を足し、これから払う固定費を引く。
 * 給料・仕送り・自動の固定費は、どれも払う日の朝に記録されるので、今日の分は記録済みとみなす（ADR 0021 と同じ）
 */
export function monthOutlook(
  income: number,
  expense: number,
  incoming: IncomingPay[],
  fixed: MonthFixed,
  today: string,
): MonthOutlook {
  const coming = incoming.filter((x) => x.payDate > today && x.total > 0);
  const incomeLeft = coming.reduce((t, x) => t + x.total, 0);
  const fixedLeft = fixed.total - fixed.paid;
  return {
    balance: income + incomeLeft - expense - fixedLeft,
    incomeLeft,
    payDates: [...new Set(coming.map((x) => x.payDate))].sort(),
    fixedLeft,
  };
}

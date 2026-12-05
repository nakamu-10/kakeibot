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

/** 見込みから抜けているもの。salary：カレンダーが読めず給料がない。all：入る予定を読めなかった */
type Missing = 'salary' | 'all' | null;

interface IncomingReport {
  incoming: IncomingPay[];
  errors: string[];
  hasCalendar: boolean;
}

/**
 * 今月に入る給料と仕送り。シフト収入を使っていなければ、カレンダーも祝日も読まない。
 * 読めなくてもホームと固定費の見込みは出したいので、失敗したら予定なしで何が抜けたかを返す
 */
export async function loadIncoming(
  usesShiftIncome: () => Promise<boolean>,
  loadReport: () => Promise<IncomingReport>,
): Promise<{ items: IncomingPay[]; missing: Missing }> {
  // 使っているかが分からなければ、使っていない人に「読めなかった」と出さないよう、知らせない
  const uses = await usesShiftIncome().catch(() => false);
  if (!uses) return { items: [], missing: null };
  try {
    const report = await loadReport();
    // カレンダーをまだ貼っていないのは失敗ではないので、知らせない
    const missing = report.hasCalendar && report.errors.length > 0 ? 'salary' : null;
    return { items: report.incoming, missing };
  } catch (e) {
    console.error('outlook incoming failed', e instanceof Error ? e.message : e);
    return { items: [], missing: 'all' };
  }
}

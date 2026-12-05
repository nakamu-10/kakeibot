import { describe, expect, it, vi } from 'vitest';
import { loadIncoming, monthOutlook } from './outlook';

describe('monthOutlook', () => {
  const incoming = [
    { payDate: '2026-12-15', total: 10920 },
    { payDate: '2026-12-25', total: 27000 },
    { payDate: '2026-12-25', total: 160000 },
  ];

  it('給料日の前は、入る予定を足し、払う前の固定費を引く', () => {
    expect(monthOutlook(0, 21029, incoming, { total: 84094, paid: 0 }, '2026-12-05')).toEqual({
      balance: 92797,
      incomeLeft: 197920,
      payDates: ['2026-12-15', '2026-12-25'],
      fixedLeft: 84094,
    });
  });

  it('払う日の当日は、記録済みとして数えない', () => {
    const o = monthOutlook(10920, 21029, incoming, { total: 84094, paid: 0 }, '2026-12-15');
    expect(o.incomeLeft).toBe(187000);
    expect(o.payDates).toEqual(['2026-12-25']);
    expect(o.balance).toBe(10920 + 187000 - 21029 - 84094);
  });

  it('月末には、記録した収支と同じになる', () => {
    const o = monthOutlook(197920, 120000, incoming, { total: 84094, paid: 84094 }, '2026-12-31');
    expect(o).toEqual({ balance: 77920, incomeLeft: 0, payDates: [], fixedLeft: 0 });
  });

  it('0円の予定は数えない', () => {
    const o = monthOutlook(0, 0, [{ payDate: '2026-12-25', total: 0 }], { total: 0, paid: 0 }, '2026-12-05');
    expect(o.payDates).toEqual([]);
  });
});

describe('loadIncoming', () => {
  const report = { incoming: [{ payDate: '2026-12-25', total: 160000 }], errors: [], hasCalendar: true };

  it('シフト収入を使っていなければ、レポートを読まない', async () => {
    let read = false;
    const r = await loadIncoming(
      () => Promise.resolve(false),
      () => {
        read = true;
        return Promise.resolve(report);
      },
    );
    expect(r).toEqual({ items: [], missing: null });
    expect(read).toBe(false);
  });

  it('カレンダーが読めなければ、給料が抜けていると返す', async () => {
    const r = await loadIncoming(
      () => Promise.resolve(true),
      () => Promise.resolve({ ...report, errors: ['カレンダーを読めませんでした（500）'] }),
    );
    expect(r).toEqual({ items: report.incoming, missing: 'salary' });
  });

  it('カレンダーをまだ貼っていなければ、知らせない', async () => {
    const r = await loadIncoming(
      () => Promise.resolve(true),
      () => Promise.resolve({ ...report, errors: ['シフトのカレンダーが未登録です'], hasCalendar: false }),
    );
    expect(r.missing).toBeNull();
  });

  it('使っているかを確かめられなければ、知らせない', async () => {
    const r = await loadIncoming(
      () => Promise.reject(new Error('D1 down')),
      () => Promise.resolve(report),
    );
    expect(r).toEqual({ items: [], missing: null });
  });

  it('読み込みに失敗したら、入る予定が抜けていると返す', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await loadIncoming(
      () => Promise.resolve(true),
      () => Promise.reject(new Error('D1 down')),
    );
    expect(r).toEqual({ items: [], missing: 'all' });
  });
});

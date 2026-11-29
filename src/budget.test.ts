import { describe, expect, it } from 'vitest';
import { budgetAlert, budgetLine, spendingDelta } from './budget';

describe('budgetLine', () => {
  it('カテゴリの残りと使った割合を出す', () => {
    expect(budgetLine(18000, 30000, '食費')).toBe('食費の予算残り ¥12,000（60% 使用）');
  });

  it('名前がなければ全体の予算として出す', () => {
    expect(budgetLine(45000, 50000)).toBe('予算残り ¥5,000（90% 使用）');
  });

  it('8割に届かないうちは、切り捨てて79%と出す', () => {
    expect(budgetLine(23990, 30000, '食費')).toBe('食費の予算残り ¥6,010（79% 使用）');
  });

  it('超えたら超えた額を出す', () => {
    expect(budgetLine(32000, 30000, '食費')).toBe('食費の予算を ¥2,000 超えています（107% 使用）');
  });

  it('割り切れる額で、小数の誤差で1%ずれない', () => {
    expect(budgetLine(33000, 30000, '食費')).toContain('（110% 使用）');
    expect(budgetLine(8700, 30000, '食費')).toContain('（29% 使用）');
  });

  it('少しでも超えたら、101%と切り上げて出す', () => {
    expect(budgetLine(30001, 30000, '食費')).toBe('食費の予算を ¥1 超えています（101% 使用）');
  });
});

describe('budgetAlert', () => {
  // 11月は30日まで。20日は月末まで今日を含めて11日
  const today = '2026-11-20';

  it('8割をまたいだら、残りと1日に使える額を知らせる', () => {
    expect(budgetAlert(23000, 24500, 30000, today, '食費')).toBe(
      '食費が予算の8割を超えました。残りは ¥5,500 です。\n月末まであと11日なので、1日 ¥500 までにすると収まります。',
    );
  });

  it('8割ちょうどでも知らせる', () => {
    expect(budgetAlert(23000, 24000, 30000, today, '食費')).toContain('8割を超えました');
  });

  it('8割を超えたあと、9割に届くまでは知らせない', () => {
    expect(budgetAlert(24500, 26000, 30000, today, '食費')).toBeNull();
  });

  it('9割をまたいだら知らせる', () => {
    expect(budgetAlert(26000, 27500, 30000, today, '食費')).toContain('食費が予算の9割を超えました');
  });

  it('8割と9割を一度にまたいだら、9割だけ知らせる', () => {
    expect(budgetAlert(20000, 28000, 30000, today, '食費')).toContain('9割を超えました');
  });

  it('ちょうど使い切ったら知らせる', () => {
    expect(budgetAlert(28000, 30000, 30000, today, '食費')).toBe('食費の予算を使い切りました。');
  });

  it('超えたあとは記録のたびに知らせる', () => {
    expect(budgetAlert(31000, 31500, 30000, today, '食費')).toBe('食費が予算を超えています。超えた額は ¥1,500 です。');
  });

  it('名前がなければ月の支出として知らせる', () => {
    expect(budgetAlert(39000, 41000, 50000, today)).toContain('今月の支出が予算の8割を超えました');
  });

  it('金額を減らして8割を下回ったときは知らせない', () => {
    expect(budgetAlert(25000, 23000, 30000, today, '食費')).toBeNull();
  });

  it('月末の日は、残りをそのまま1日に使える額にする', () => {
    expect(budgetAlert(23000, 24000, 30000, '2026-11-30', '食費')).toContain('あと1日なので、1日 ¥6,000 まで');
  });

  it('超えたあとでも、支出が増えなければ知らせない', () => {
    expect(budgetAlert(31500, 31500, 30000, today, '食費')).toBeNull();
    expect(budgetAlert(32000, 31000, 30000, today, '食費')).toBeNull();
  });
});

describe('spendingDelta', () => {
  const cats = [
    { id: 1, name: '食費', parentId: 0, saving: false },
    { id: 2, name: '外食', parentId: 1, saving: false },
    { id: 3, name: '自炊', parentId: 1, saving: false },
    { id: 4, name: '交通費', parentId: 0, saving: false },
    { id: 5, name: '貯金', parentId: 0, saving: true },
    { id: 6, name: '投資', parentId: 0, saving: true },
    { id: 7, name: 'NISA', parentId: 6, saving: false },
    { id: 8, name: '外食', parentId: 0, saving: false, type: 'income' as const },
  ].map((c) => ({ type: 'expense' as const, ...c }));
  const expense = (category: string, amount: number) => ({ type: 'expense' as const, category, amount });

  it('新しい記録を親カテゴリでまとめて足す', () => {
    const d = spendingDelta([expense('外食', 800), expense('自炊', 300), expense('交通費', 200)], [], cats);
    expect(Object.fromEntries(d.byGroup)).toEqual({ 食費: 1100, 交通費: 200 });
    expect(d.total).toBe(1300);
  });

  it('貯金・投資と収入は支出に数えない', () => {
    const d = spendingDelta(
      [expense('貯金', 10000), { type: 'income', category: '給料', amount: 50000 }, expense('外食', 800)],
      [],
      cats,
    );
    expect(Object.fromEntries(d.byGroup)).toEqual({ 食費: 800 });
    expect(d.total).toBe(800);
  });

  it('貯金・投資の親の子も支出に数えない', () => {
    const d = spendingDelta([expense('NISA', 10000), expense('外食', 500)], [], cats);
    expect(d.total).toBe(500);
  });

  it('NISA から外食へ移したら、月の支出が増える', () => {
    expect(spendingDelta([expense('外食', 3000)], [expense('NISA', 3000)], cats).total).toBe(3000);
  });

  it('金額を直したら差だけ足す', () => {
    const d = spendingDelta([expense('外食', 1200)], [expense('外食', 800)], cats);
    expect(d.byGroup.get('食費')).toBe(400);
    expect(d.total).toBe(400);
  });

  it('同じ親の子どうしで移しても、親の支出は増えない', () => {
    const d = spendingDelta([expense('自炊', 800)], [expense('外食', 800)], cats);
    expect(d.byGroup.get('食費')).toBe(0);
    expect(d.total).toBe(0);
  });

  it('ほかの親へ移したら、移した先だけ増える', () => {
    const d = spendingDelta([expense('交通費', 800)], [expense('外食', 800)], cats);
    expect(Object.fromEntries(d.byGroup)).toEqual({ 交通費: 800, 食費: -800 });
    expect(d.total).toBe(0);
  });

  it('貯金から移したら、月の支出も増える', () => {
    const d = spendingDelta([expense('外食', 5000)], [expense('貯金', 5000)], cats);
    expect(d.byGroup.get('食費')).toBe(5000);
    expect(d.total).toBe(5000);
  });
});

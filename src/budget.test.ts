import { describe, expect, it } from 'vitest';
import {
  budgetAlert,
  budgetLine,
  budgetReport,
  budgetUse,
  clearsBudget,
  usedPercent,
  monthFixed,
  spendingDelta,
} from './budget';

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

describe('monthFixed', () => {
  const cats = [
    { id: 1, name: '住居', parentId: 0, saving: false },
    { id: 2, name: '通信費', parentId: 0, saving: false },
    { id: 3, name: 'スマホ', parentId: 2, saving: false },
    { id: 4, name: 'サブスク', parentId: 0, saving: false },
    { id: 5, name: '積立', parentId: 0, saving: true },
  ].map((c) => ({ type: 'expense' as const, ...c }));
  const fixed = (category: string, amount: number, day: number, more = {}) => ({
    category,
    amount,
    day,
    cycle: 'monthly' as const,
    month: 0,
    active: true,
    autoRecord: true,
    ...more,
  });

  it('払う日が今日までのものを払った分に数える', () => {
    const r = monthFixed(
      [fixed('住居', 70000, 1), fixed('サブスク', 1000, 6), fixed('サブスク', 500, 5)],
      '2026-12',
      '2026-12-05',
      cats,
    );
    expect(r.all).toEqual({ total: 71500, paid: 70500 });
    expect(r.byGroup.get('サブスク')).toEqual({ total: 1500, paid: 500 });
  });

  it('子カテゴリの固定費は親にまとめる', () => {
    const r = monthFixed([fixed('スマホ', 4000, 1), fixed('通信費', 3000, 1)], '2026-12', '2026-12-05', cats);
    expect(r.byGroup.get('通信費')).toEqual({ total: 7000, paid: 7000 });
  });

  it('毎年のものは払う月だけ数える', () => {
    const yearly = fixed('サブスク', 12000, 29, { cycle: 'yearly', month: 4 });
    expect(monthFixed([yearly], '2026-12', '2026-12-05', cats).all.total).toBe(0);
    expect(monthFixed([yearly], '2027-04', '2027-04-30', cats).all).toEqual({ total: 12000, paid: 12000 });
  });

  it('月末より後の日は月末に払う', () => {
    const r = monthFixed([fixed('住居', 70000, 31)], '2027-02', '2027-02-28', cats);
    expect(r.all.paid).toBe(70000);
  });

  it('やめたものと貯金・投資のものは数えない', () => {
    const r = monthFixed(
      [fixed('住居', 70000, 1, { active: false }), fixed('積立', 30000, 1)],
      '2026-12',
      '2026-12-05',
      cats,
    );
    expect(r.all).toEqual({ total: 0, paid: 0 });
  });

  it('手で記録する固定費は数えない', () => {
    const r = monthFixed([fixed('住居', 70000, 27, { autoRecord: false })], '2026-12', '2026-12-28', cats);
    expect(r.all).toEqual({ total: 0, paid: 0 });
  });

  it('過ぎた月は全部払った分にする', () => {
    expect(monthFixed([fixed('住居', 70000, 27)], '2026-11', '2026-12-05', cats).all.paid).toBe(70000);
  });
});

describe('budgetReport', () => {
  const today = '2026-12-05';

  it('固定費を予算と支出から除いて、割合を出す', () => {
    const r = budgetReport({
      spent: 104243,
      added: 800,
      budget: 200000,
      fixed: { total: 84094, paid: 84094 },
      today,
      warn: true,
    });
    expect(r.line).toBe('予算残り ¥95,757（固定費を除いて17% 使用）');
  });

  it('まだ払っていない固定費も、残りから先に引く', () => {
    const r = budgetReport({
      spent: 20000,
      added: 800,
      budget: 200000,
      fixed: { total: 80000, paid: 0 },
      today,
      warn: true,
    });
    expect(r.line).toBe('予算残り ¥100,000（固定費を除いて16% 使用）');
  });

  it('固定費がなければ今までと同じ', () => {
    const r = budgetReport({ spent: 18000, added: 800, budget: 30000, today, name: '食費', warn: true });
    expect(r.line).toBe('食費の予算残り ¥12,000（60% 使用）');
  });

  it('固定費だけで予算に届くカテゴリは出さない', () => {
    const r = budgetReport({
      spent: 72420,
      added: 0,
      budget: 72420,
      fixed: { total: 72420, paid: 72420 },
      today,
      name: '住居',
      warn: true,
    });
    expect(r).toEqual({ line: null, alert: null });
  });

  it('家賃の記録で全体の8割をまたいでも、固定費を除けば警告しない', () => {
    const r = budgetReport({
      spent: 170000,
      added: 70000,
      budget: 200000,
      fixed: { total: 70000, paid: 70000 },
      today,
      warn: true,
    });
    expect(r.alert).toBeNull();
  });

  it('固定費を除いた予算の8割をまたいだら、そう書いて警告する', () => {
    const r = budgetReport({
      spent: 175000,
      added: 10000,
      budget: 200000,
      fixed: { total: 70000, paid: 70000 },
      today,
      warn: true,
    });
    expect(r.alert).toContain('今月の支出（固定費を除く）が予算の8割を超えました');
  });

  it('固定費のほかにも使ったカテゴリは、固定費だけで予算に届いても超えた額を出す', () => {
    const r = budgetReport({
      spent: 10000,
      added: 3000,
      budget: 7000,
      fixed: { total: 7000, paid: 7000 },
      today,
      name: '通信費',
      warn: true,
    });
    expect(r.line).toBe('通信費の予算を ¥3,000 超えています（固定費だけで予算に届いています）');
    expect(r.alert).toBe('通信費（固定費を除く）が予算を超えています。超えた額は ¥3,000 です。');
  });

  it('全体の予算は、固定費だけで届いても隠さない', () => {
    const r = budgetReport({
      spent: 70000,
      added: 0,
      budget: 60000,
      fixed: { total: 70000, paid: 70000 },
      today,
      warn: false,
    });
    expect(r.line).toBe('予算を ¥10,000 超えています（固定費だけで予算に届いています）');
  });

  it('全体の予算と固定費が同じで、ほかに使っていなければ使い切りと出す', () => {
    const r = budgetReport({
      spent: 70000,
      added: 0,
      budget: 70000,
      fixed: { total: 70000, paid: 70000 },
      today,
      warn: false,
    });
    expect(r.line).toBe('予算は固定費だけで使い切っています');
  });

  it('固定費のない 0 円の予算でも、割合を Infinity や NaN にしない', () => {
    expect(budgetLine(800, 0, '食費')).toBe('食費の予算を ¥800 超えています');
    expect(budgetLine(0, 0)).toBe('予算を使い切っています');
    const r = budgetReport({ spent: 0, added: 0, budget: 0, today, name: '食費', warn: true });
    expect(r).toEqual({ line: null, alert: null });
  });

  it('記録を消した固定費があっても、使った額を負にしない', () => {
    const r = budgetReport({
      spent: 1000,
      added: 1000,
      budget: 100000,
      fixed: { total: 70000, paid: 70000 },
      today,
      warn: true,
    });
    expect(r.line).toBe('予算残り ¥30,000（固定費を除いて0% 使用）');
  });

  it('warn が false なら警告しない', () => {
    const r = budgetReport({ spent: 31000, added: 5000, budget: 30000, today, name: '食費', warn: false });
    expect(r.alert).toBeNull();
    expect(r.line).toContain('超えています');
  });
});

describe('clearsBudget', () => {
  it('「なし」と、0 を何桁で書いても予算を消す', () => {
    expect(clearsBudget('なし')).toBe(true);
    expect(clearsBudget('0')).toBe(true);
    expect(clearsBudget('000')).toBe(true);
  });

  it('0 より大きい額は消さない', () => {
    expect(clearsBudget('30000')).toBe(false);
    expect(clearsBudget('0100')).toBe(false);
  });
});

describe('budgetUse', () => {
  it('固定費を予算と支出の両方から除く', () => {
    expect(budgetUse(104243, 200000, { total: 84094, paid: 84094 })).toEqual({
      budget: 115906,
      spent: 20149,
      fixed: 84094,
      percent: 17,
    });
  });

  it('固定費だけで予算に届き、ほかに使っていないカテゴリは null', () => {
    expect(budgetUse(72420, 72420, { total: 72420, paid: 72420 }, true)).toBeNull();
  });

  it('全体の予算は、固定費だけで届いても null にしない', () => {
    expect(budgetUse(70000, 60000, { total: 70000, paid: 70000 })).toEqual({
      budget: -10000,
      spent: 0,
      fixed: 70000,
      percent: null,
    });
  });
});

describe('usedPercent', () => {
  it('100% までは切り捨て、超えたら切り上げる', () => {
    expect(usedPercent(796, 1000)).toBe(79);
    expect(usedPercent(1001, 1000)).toBe(101);
    expect(usedPercent(1000, 1000)).toBe(100);
  });

  it('小数の誤差で 1% ずれない', () => {
    expect(usedPercent(29, 100)).toBe(29);
    expect(usedPercent(57, 100)).toBe(57);
    expect(usedPercent(110, 100)).toBe(110);
  });

  it('予算が 0 以下なら null', () => {
    expect(usedPercent(0, 0)).toBeNull();
    expect(usedPercent(800, -1000)).toBeNull();
  });
});

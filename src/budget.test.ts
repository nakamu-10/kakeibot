import { describe, expect, it } from 'vitest';
import { budgetAlert, budgetLine } from './budget';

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
    expect(budgetLine(32000, 30000, '食費')).toBe('食費の予算を ¥2,000 超えています（106% 使用）');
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
});

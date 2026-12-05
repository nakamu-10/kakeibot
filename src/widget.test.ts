import { describe, expect, it } from 'vitest';
import { hashWidgetKey, newWidgetKey, widgetData } from './widget';

describe('widgetData', () => {
  const groups = [
    { name: '食費', total: 18000 },
    { name: '娯楽', total: 6500 },
    { name: '交通費', total: 3000 },
  ];

  it('全体とカテゴリの予算・使った額・残りを、予算を決めた順に返す', () => {
    const data = widgetData('2026-12-05', 27500, groups, 50000, [
      { categoryName: '娯楽', amount: 10000 },
      { categoryName: '食費', amount: 30000 },
    ]);
    expect(data).toEqual({
      month: '2026-12',
      daysLeft: 27,
      total: { name: '全体', budget: 50000, spent: 27500, remaining: 22500 },
      categories: [
        { name: '娯楽', budget: 10000, spent: 6500, remaining: 3500 },
        { name: '食費', budget: 30000, spent: 18000, remaining: 12000 },
      ],
    });
  });

  it('全体の予算がなければ total は null', () => {
    expect(widgetData('2026-12-05', 27500, groups, 0, []).total).toBeNull();
  });

  it('まだ使っていないカテゴリは、予算がそのまま残り', () => {
    const data = widgetData('2026-12-05', 0, [], 0, [{ categoryName: '食費', amount: 30000 }]);
    expect(data.categories).toEqual([{ name: '食費', budget: 30000, spent: 0, remaining: 30000 }]);
  });

  it('超えたら残りは負の数', () => {
    const data = widgetData('2026-12-05', 18000, groups, 0, [{ categoryName: '食費', amount: 15000 }]);
    expect(data.categories[0].remaining).toBe(-3000);
  });

  it('月末の日は、月末まで1日', () => {
    expect(widgetData('2026-12-31', 0, [], 0, []).daysLeft).toBe(1);
  });
});

describe('ウィジェットのキー', () => {
  it('URL に入れられる43文字で、毎回ちがう', () => {
    const a = newWidgetKey();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newWidgetKey()).not.toBe(a);
  });

  it('ハッシュは SHA-256 の16進で、同じキーなら同じ', async () => {
    const hash = await hashWidgetKey('abc');
    expect(hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await hashWidgetKey('abc')).toBe(hash);
  });
});

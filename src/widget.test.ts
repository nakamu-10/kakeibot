import { describe, expect, it } from 'vitest';
import { bearerKey, hashWidgetKey, newWidgetKey, widgetData } from './widget';

describe('widgetData', () => {
  const groups = [
    { name: '食費', total: 18000 },
    { name: '娯楽', total: 6500 },
    { name: '交通費', total: 3000 },
  ];
  const cat = (id: number, name: string, sort: number, more: { parentId?: number; saving?: boolean } = {}) => ({
    id,
    name,
    type: 'expense' as const,
    sort,
    parentId: more.parentId ?? 0,
    saving: more.saving ?? false,
  });
  const cats = [cat(1, '食費', 1), cat(2, '娯楽', 2), cat(3, '交通費', 3)];

  it('全体とカテゴリの予算・使った額・残りを、カテゴリの並び順に返す', () => {
    const data = widgetData(
      '2026-12-05',
      27500,
      groups,
      cats,
      50000,
      [
        { categoryName: '娯楽', amount: 10000 },
        { categoryName: '食費', amount: 30000 },
      ],
      [],
    );
    expect(data).toEqual({
      month: '2026-12',
      daysLeft: 27,
      total: { name: '全体', budget: 50000, spent: 27500, remaining: 22500 },
      categories: [
        { name: '食費', budget: 30000, spent: 18000, remaining: 12000 },
        { name: '娯楽', budget: 10000, spent: 6500, remaining: 3500 },
      ],
    });
  });

  it('全体の予算がなければ total は null', () => {
    expect(widgetData('2026-12-05', 27500, groups, cats, 0, [], []).total).toBeNull();
  });

  it('まだ使っていないカテゴリは、予算がそのまま残り', () => {
    const data = widgetData('2026-12-05', 0, [], cats, 0, [{ categoryName: '食費', amount: 30000 }], []);
    expect(data.categories).toEqual([{ name: '食費', budget: 30000, spent: 0, remaining: 30000 }]);
  });

  it('超えたら残りは負の数', () => {
    const data = widgetData('2026-12-05', 18000, groups, cats, 0, [{ categoryName: '食費', amount: 15000 }], []);
    expect(data.categories[0].remaining).toBe(-3000);
  });

  it('予算を付けたあとで子にしたもの・貯金にしたもの・消したものは出さない', () => {
    const moved = [
      cat(1, '食費', 1),
      cat(4, '趣味', 2),
      cat(2, '娯楽', 1, { parentId: 4 }),
      cat(5, '投資', 3, { saving: true }),
    ];
    const data = widgetData(
      '2026-12-05',
      0,
      [],
      moved,
      0,
      [
        { categoryName: '娯楽', amount: 10000 },
        { categoryName: '投資', amount: 20000 },
        { categoryName: '消したカテゴリ', amount: 5000 },
        { categoryName: '食費', amount: 30000 },
      ],
      [],
    );
    expect(data.categories.map((c) => c.name)).toEqual(['食費']);
  });

  it('予算と使った額は、固定費を除いた額にする', () => {
    const withRent = [...cats, cat(6, '住居', 4), cat(7, '通信費', 5)];
    const rent = {
      amount: 70000,
      category: '住居',
      cycle: 'monthly' as const,
      day: 1,
      month: 0,
      active: true,
      autoRecord: true,
    };
    const phone = { ...rent, amount: 5000, category: '通信費' };
    const data = widgetData(
      '2026-12-05',
      100000,
      [...groups, { name: '住居', total: 70000 }, { name: '通信費', total: 7500 }],
      withRent,
      200000,
      [
        { categoryName: '食費', amount: 30000 },
        { categoryName: '住居', amount: 70000 },
        { categoryName: '通信費', amount: 5000 },
      ],
      [rent, phone],
    );
    expect(data.total).toEqual({ name: '全体', budget: 125000, spent: 25000, remaining: 100000 });
    // 住居は固定費だけなので出さない。通信費は固定費だけで予算に届いたうえに使ったので、決めた予算に対して超過で出す
    expect(data.categories).toEqual([
      { name: '食費', budget: 30000, spent: 18000, remaining: 12000 },
      { name: '通信費', budget: 5000, spent: 7500, remaining: -2500 },
    ]);
  });

  it('全体の予算が固定費だけで届いたら、決めた予算に対して返し、0 で割らせない', () => {
    const rent = {
      amount: 70000,
      category: '食費',
      cycle: 'monthly' as const,
      day: 1,
      month: 0,
      active: true,
      autoRecord: true,
    };
    expect(widgetData('2026-12-05', 70000, [], cats, 70000, [], [rent]).total).toEqual({
      name: '全体',
      budget: 70000,
      spent: 70000,
      remaining: 0,
    });
    expect(widgetData('2026-12-05', 70000, [], cats, 60000, [], [rent]).total).toEqual({
      name: '全体',
      budget: 60000,
      spent: 70000,
      remaining: -10000,
    });
    // 払う日がまだの固定費も、支出に足して返す（残りは「予算 − 支出 − これから払う固定費」）
    expect(widgetData('2026-12-05', 0, [], cats, 60000, [], [{ ...rent, day: 25 }]).total).toEqual({
      name: '全体',
      budget: 60000,
      spent: 70000,
      remaining: -10000,
    });
  });

  it('0円の予算のカテゴリは出さない', () => {
    const data = widgetData('2026-12-05', 18000, groups, cats, 0, [{ categoryName: '食費', amount: 0 }], []);
    expect(data.categories).toEqual([]);
  });

  it('月末の日は、月末まで1日', () => {
    expect(widgetData('2026-12-31', 0, [], cats, 0, [], []).daysLeft).toBe(1);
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

  it('Authorization ヘッダーから Bearer のキーを取り出す', () => {
    expect(bearerKey('Bearer abc_-1')).toBe('abc_-1');
    expect(bearerKey('bearer abc')).toBe('abc');
  });

  it('ヘッダーがない・Bearer でない・キーが空なら null', () => {
    expect(bearerKey(null)).toBeNull();
    expect(bearerKey('Basic abc')).toBeNull();
    expect(bearerKey('Bearer ')).toBeNull();
    expect(bearerKey('abc')).toBeNull();
  });
});

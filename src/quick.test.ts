import { describe, expect, it } from 'vitest';
import { parseRecordRequest, parseUndoId, quickMenu, remainingOf } from './quick';

const cat = (id: number, name: string, parentId = 0, saving = false, type: 'expense' | 'income' = 'expense') => ({
  id,
  name,
  type,
  sort: id,
  parentId,
  saving,
});
const cats = [
  cat(1, '食費'),
  cat(2, '日用品'),
  cat(3, '服・雑貨', 2),
  cat(4, '貯金', 0, true),
  cat(5, '給料', 0, false, 'income'),
];

describe('quickMenu', () => {
  it('親を記録の多い順に並べ、貯金と収入は出さない', () => {
    const menu = quickMenu(cats, [
      { category: '食費', memo: 'ランチ', count: 3 },
      { category: '服・雑貨', memo: '靴下', count: 5 },
      { category: '貯金', memo: '積立', count: 9 },
    ]);
    expect(menu.map((g) => g.name)).toEqual(['日用品', '食費']);
  });

  it('子の記録は親にまとめ、メモには記録するカテゴリを付ける', () => {
    const menu = quickMenu(cats, [
      { category: '日用品', memo: '洗剤', count: 1 },
      { category: '服・雑貨', memo: '靴下', count: 5 },
    ]);
    expect(menu[0]).toEqual({
      name: '日用品',
      children: ['服・雑貨'],
      memos: [
        { memo: '靴下', category: '服・雑貨' },
        { memo: '洗剤', category: '日用品' },
      ],
    });
  });

  it('メモは多い順に6つまでで、メモのない記録は数だけに使う', () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({ category: '食費', memo: `m${i}`, count: i + 1 }));
    rows.push({ category: '食費', memo: '', count: 100 });
    const food = quickMenu(cats, rows).find((g) => g.name === '食費');
    expect(food?.memos.map((m) => m.memo)).toEqual(['m7', 'm6', 'm5', 'm4', 'm3', 'm2']);
  });

  it('親と子で同じメモを使っていたら、回数を足して1つにする', () => {
    const menu = quickMenu(cats, [
      { category: '日用品', memo: '洗剤', count: 1 },
      { category: '服・雑貨', memo: '洗剤', count: 4 },
      { category: '日用品', memo: '電池', count: 3 },
    ]);
    // 洗剤は 1+4 回で、電池の 2 回より多い。記録するカテゴリは多いほう
    expect(menu[0].memos).toEqual([
      { memo: '洗剤', category: '服・雑貨' },
      { memo: '電池', category: '日用品' },
    ]);
  });

  it('貯金・投資の印が子に付いていたら、その子は候補に出さない', () => {
    const withSavingChild = [...cats, cat(6, '積立', 2, true)];
    const menu = quickMenu(withSavingChild, [{ category: '積立', memo: 'NISA', count: 9 }]);
    const daily = menu.find((g) => g.name === '日用品');
    expect(daily?.children).toEqual(['服・雑貨']);
    expect(daily?.memos).toEqual([]);
  });

  it('貯金・投資の親は、子ごと候補から外れる', () => {
    const withSavingParent = [...cats, cat(6, '積立', 4)];
    const menu = quickMenu(withSavingParent, [{ category: '積立', memo: 'NISA', count: 9 }]);
    expect(menu.map((g) => g.name)).toEqual(['食費', '日用品']);
  });

  it('同じ回数のメモは、入ってくる順によらず同じ並びにする', () => {
    const rows = [
      { category: '食費', memo: 'パン', count: 2 },
      { category: '食費', memo: 'うどん', count: 2 },
    ];
    const a = quickMenu(cats, rows)[0].memos;
    const b = quickMenu(cats, [...rows].reverse())[0].memos;
    expect(a).toEqual(b);
  });

  it('記録のないカテゴリも、並び順のまま出す', () => {
    expect(quickMenu(cats, []).map((g) => g.name)).toEqual(['食費', '日用品']);
  });
});

describe('parseRecordRequest', () => {
  it('支出のカテゴリと整数の金額を受け取り、メモは前後の空白を除く', () => {
    expect(parseRecordRequest({ category: '食費', amount: 800, memo: ' ランチ ' }, cats)).toEqual({
      ok: true,
      value: { category: '食費', memo: 'ランチ', amount: 800 },
    });
  });

  it('収入のカテゴリ・知らないカテゴリは断る', () => {
    expect(parseRecordRequest({ category: '給料', amount: 100 }, cats).ok).toBe(false);
    expect(parseRecordRequest({ category: 'ない', amount: 100 }, cats).ok).toBe(false);
    expect(parseRecordRequest(null, cats).ok).toBe(false);
  });

  it('メモは100文字までで、絵文字の途中では切らない', () => {
    const r = parseRecordRequest({ category: '食費', amount: 1, memo: '🍙'.repeat(101) }, cats);
    expect(r.ok && r.value.memo).toBe('🍙'.repeat(100));
  });

  it('貯金・投資のカテゴリ（とその子）は断る', () => {
    const withSaving = [...cats, cat(6, '積立', 4)];
    expect(parseRecordRequest({ category: '貯金', amount: 100 }, withSaving).ok).toBe(false);
    expect(parseRecordRequest({ category: '積立', amount: 100 }, withSaving).ok).toBe(false);
  });

  it('金額は1円以上の整数だけ。文字・小数・0・大きすぎる額は断る', () => {
    for (const amount of ['800', 1.5, 0, -1, 10_000_001, null]) {
      expect(parseRecordRequest({ category: '食費', amount }, cats).ok).toBe(false);
    }
  });
});

describe('parseUndoId', () => {
  it('正の整数だけを受け取る', () => {
    expect(parseUndoId('7')).toBe(7);
    for (const bad of [null, '', '0', '-1', '1.5', '1e300', 'abc', '99999999999999999999']) {
      expect(parseUndoId(bad)).toBeNull();
    }
  });
});

describe('remainingOf', () => {
  const data = { categories: [{ name: '日用品', budget: 5000, spent: 1000, remaining: 4000 }] };

  it('子で記録したら、親の予算の残りを返す', () => {
    expect(remainingOf(data, cats, '服・雑貨')?.remaining).toBe(4000);
  });

  it('予算のないカテゴリは null', () => {
    expect(remainingOf(data, cats, '食費')).toBeNull();
  });
});

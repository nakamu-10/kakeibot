import { describe, expect, it } from 'vitest';
import { sanitizeAccount } from './assets';
import { DEFAULT_CATEGORIES, extractDate, parseAmountOnly, parseEntry, parseLines } from './parse';
import { extractInteractionText, parseReceiptJson, receiptModels, shouldTryNextModel } from './receipt';

const p = (s: string) => parseEntry(s, DEFAULT_CATEGORIES);

describe('parseEntry', () => {
  it('キーワードから自動判定', () => {
    expect(p('ランチ 800')).toEqual({ type: 'expense', category: '食費', amount: 800, memo: 'ランチ' });
    expect(p('スーパー 2,480')).toMatchObject({ category: '食費', amount: 2480 });
    expect(p('電車１２０円')).toMatchObject({ category: '交通費', amount: 120 });
    expect(p('コーヒー500')).toMatchObject({ category: '食費', amount: 500, memo: 'コーヒー' });
  });
  it('カテゴリ名を直接指定', () => {
    expect(p('食費 800')).toEqual({ type: 'expense', category: '食費', amount: 800, memo: '' });
    expect(p('趣味 ガンプラ 3000')).toEqual({ type: 'expense', category: '趣味', amount: 3000, memo: 'ガンプラ' });
  });
  it('金額が先', () => {
    expect(p('800 ランチ')).toMatchObject({ category: '食費', amount: 800 });
  });
  it('収入', () => {
    expect(p('+給料 50000')).toMatchObject({ type: 'income', category: '給与', amount: 50000 });
    expect(p('＋５００００')).toMatchObject({ type: 'income', category: 'その他収入', amount: 50000 });
    expect(p('収入 バイト 30000')).toMatchObject({ type: 'income', category: '給与' });
    expect(p('バイト代 42000')).toMatchObject({ type: 'income', category: '給与' });
  });
  it('不明はその他、金額なしはnull', () => {
    expect(p('謎の出費 999')).toMatchObject({ category: 'その他', amount: 999 });
    expect(p('こんにちは')).toBeNull();
  });
});

describe('extractDate', () => {
  it('相対・絶対日付', () => {
    expect(extractDate('昨日 ランチ 800', '2026-11-24')).toEqual({ date: '2026-11-23', rest: 'ランチ 800' });
    expect(extractDate('11/20 本 1200', '2026-11-24')).toEqual({ date: '2026-11-20', rest: '本 1200' });
    expect(extractDate('12/30 飲み会 4000', '2027-01-03').date).toBe('2026-12-30');
    expect(extractDate('ランチ 800', '2026-11-24').date).toBe('2026-11-24');
  });
});

describe('parseReceiptJson', () => {
  it('JSONを取り出して整形', () => {
    const r = parseReceiptJson(
      '```json\n{"is_receipt":true,"store":"セブン","date":"2026-11-24","total":"648","category":"食費","items":[{"name":"おにぎり","price":150}]}\n```',
      ['食費', 'その他'],
    );
    expect(r).toMatchObject({ isReceipt: true, store: 'セブン', total: 648, category: '食費' });
    expect(parseReceiptJson('{"is_receipt": false}', ['食費']).isReceipt).toBe(false);
    expect(parseReceiptJson('{"total": 100, "category": "謎"}', ['食費', 'その他']).category).toBe('その他');
  });
  it('読めない日付（空文字）は null にする', () => {
    const r = parseReceiptJson('{"is_receipt":true,"store":"","date":"","total":500,"category":"食費","items":[]}', [
      '食費',
    ]);
    expect(r).toMatchObject({ isReceipt: true, date: null, total: 500 });
  });
});

describe('extractInteractionText', () => {
  it('model_output のテキストをつなげて返す', () => {
    const json = {
      status: 'completed',
      steps: [
        { type: 'user_input', content: [{ type: 'text', text: '無視される' }] },
        {
          type: 'model_output',
          content: [
            { type: 'text', text: '{"is_receipt":' },
            { type: 'text', text: 'false}' },
          ],
        },
      ],
    };
    expect(extractInteractionText(json)).toBe('{"is_receipt":false}');
  });
  it('completed でなければエラー', () => {
    expect(() => extractInteractionText({ status: 'incomplete', steps: [] })).toThrow('incomplete');
  });
  it('テキストがなければエラー', () => {
    expect(() => extractInteractionText({ status: 'completed', steps: [] })).toThrow('テキスト');
  });
});

describe('receiptModels', () => {
  it('カンマ区切りを試す順に並べる', () => {
    expect(receiptModels('a, b ,,a')).toEqual(['a', 'b']);
  });
  it('未設定なら軽いモデルから試す', () => {
    expect(receiptModels('')[0]).toBe('gemini-3.5-flash-lite');
  });
});

describe('shouldTryNextModel', () => {
  it('混雑・回数上限・時間切れなら次のモデルへ', () => {
    expect([503, 500, 429, 408].map(shouldTryNextModel)).toEqual([true, true, true, true]);
  });
  it('リクエストの誤りやキーの誤りでは次へ進まない', () => {
    expect([400, 401, 403, 404].map(shouldTryNextModel)).toEqual([false, false, false, false]);
  });
});

describe('parseAmountOnly', () => {
  it('金額だけの入力', () => {
    expect(parseAmountOnly('6500')).toBe(6500);
    expect(parseAmountOnly('6500円')).toBe(6500);
    expect(parseAmountOnly('ランチ 800')).toBeNull();
    expect(parseAmountOnly('0')).toBeNull();
  });
});

describe('parseLines', () => {
  const today = '2026-11-28';
  const lines = (...l: string[]) => l.join('\n');
  it('1行に1件ずつ読み、読めない行は failed に入れる', () => {
    const r = parseLines(lines('ランチ 800', '', 'コンビニ 350', 'あいうえお'), DEFAULT_CATEGORIES, today);
    expect(r.entries).toEqual([
      { type: 'expense', category: '食費', amount: 800, memo: 'ランチ', date: today, chosenPaymentId: 0 },
      { type: 'expense', category: '食費', amount: 350, memo: 'コンビニ', date: today, chosenPaymentId: 0 },
    ]);
    expect(r.failed).toEqual(['あいうえお']);
  });
  it('日付だけの行は次の行からの日付。行頭の日付はその行だけ', () => {
    const r = parseLines(
      lines('昨日', 'ランチ 800', '11/20 本 1200', '電車 220', '今日', 'スーパー 2480'),
      DEFAULT_CATEGORIES,
      today,
    );
    expect(r.entries.map((e) => [e.date, e.amount])).toEqual([
      ['2026-11-27', 800],
      ['2026-11-20', 1200],
      ['2026-11-27', 220],
      ['2026-11-28', 2480],
    ]);
  });
  it('収入も混ぜられる', () => {
    const r = parseLines(lines('+給料 50000', 'ランチ 800'), DEFAULT_CATEGORIES, today);
    expect(r.entries.map((e) => e.type)).toEqual(['income', 'expense']);
  });
  it('行の終わりか頭の口座の名前・呼び名を支払い方法にし、メモから外す', () => {
    const paypay = sanitizeAccount({ id: 2, name: 'PayPay', kind: 'emoney', aliases: 'ペイペイ' });
    const r = parseLines(
      lines('昨日 ランチ 800 ペイペイ', 'PayPay コンビニ 350', '本 1200'),
      DEFAULT_CATEGORIES,
      today,
      [paypay],
    );
    expect(r.entries.map((e) => [e.date, e.memo, e.amount, e.chosenPaymentId])).toEqual([
      ['2026-11-27', 'ランチ', 800, 2],
      ['2026-11-28', 'コンビニ', 350, 2],
      ['2026-11-28', '本', 1200, 0],
    ]);
  });
  it('収入には支払い方法を付けず、外した語をメモに戻す', () => {
    const paypay = sanitizeAccount({ id: 2, name: 'PayPay', kind: 'emoney' });
    const r = parseLines(lines('バイト代 42000 PayPay', 'PayPay バイト代 42000'), DEFAULT_CATEGORIES, today, [paypay]);
    expect(r.entries).toMatchObject([
      { type: 'income', amount: 42000, memo: 'バイト代 PayPay', chosenPaymentId: 0 },
      { type: 'income', amount: 42000, memo: 'PayPay バイト代', chosenPaymentId: 0 },
    ]);
  });
});

describe('日付だけの行（先月の分をまとめて記録）', () => {
  const today = '2026-11-28';
  it('「10月26日」の行のあとは、全部その日付', () => {
    const r = parseLines(
      ['１０月２６日', '趣味　81,706円', '食費　51,432円', '交通費　1,148円'].join('\n'),
      DEFAULT_CATEGORIES,
      today,
    );
    expect(r.failed).toEqual([]);
    expect(r.entries.map((e) => [e.date, e.category, e.amount])).toEqual([
      ['2026-10-26', '趣味', 81706],
      ['2026-10-26', '食費', 51432],
      ['2026-10-26', '交通費', 1148],
    ]);
  });
  it('「10/26」「2026/10/26」だけの行も日付', () => {
    expect(extractDate('10/26', today)).toEqual({ date: '2026-10-26', rest: '' });
    expect(extractDate('2026/10/26', today)).toEqual({ date: '2026-10-26', rest: '' });
  });
});

import { describe, expect, it } from 'vitest';
import { sanitizeAccount } from './assets';
import {
  canSetDefaultPayment,
  choosePayment,
  defaultPayment,
  paymentAccounts,
  paymentNote,
  splitPaymentWord,
  unusablePaymentId,
  usesDefaultPayment,
} from './payment';

const bank = sanitizeAccount({ id: 1, name: '銀行', kind: 'savings' });
const paypay = sanitizeAccount({ id: 2, name: 'PayPay', kind: 'emoney', aliases: 'ペイペイ，pp' });
const card = sanitizeAccount({ id: 3, name: 'カードA', kind: 'card', storeWords: 'メルカリ、楽天' });
const nisa = sanitizeAccount({ id: 4, name: 'NISA', kind: 'nisa' });
const closed = sanitizeAccount({ id: 5, name: '昔のカード', kind: 'card', active: false });
const accounts = [bank, paypay, card, nisa, closed];

describe('paymentAccounts', () => {
  it('支払い方法にできるのは、使っている預金・電子マネー・カード', () => {
    expect(paymentAccounts(accounts).map((a) => a.id)).toEqual([1, 2, 3]);
  });
});

describe('canSetDefaultPayment', () => {
  it('0（決めていない）と、支払いに使える口座だけにできる', () => {
    expect(canSetDefaultPayment(0, accounts)).toBe(true);
    expect(canSetDefaultPayment(2, accounts)).toBe(true);
    expect(canSetDefaultPayment(4, accounts)).toBe(false);
    expect(canSetDefaultPayment(5, accounts)).toBe(false);
    expect(canSetDefaultPayment(99, accounts)).toBe(false);
    expect(canSetDefaultPayment(Number('x'), accounts)).toBe(false);
  });
});

describe('defaultPayment', () => {
  it('解約した口座や、支払いに使えない口座なら決めていない扱い', () => {
    expect(defaultPayment(3, accounts)).toBe(3);
    expect(defaultPayment(5, accounts)).toBe(0);
    expect(defaultPayment(4, accounts)).toBe(0);
    expect(defaultPayment(99, accounts)).toBe(0);
  });
});

describe('usesDefaultPayment', () => {
  it('人が払った支出だけに付ける', () => {
    for (const source of ['text', 'receipt', 'app', 'ai', 'widget'])
      expect(usesDefaultPayment('expense', source)).toBe(true);
    expect(usesDefaultPayment('income', 'text')).toBe(false);
    expect(usesDefaultPayment('expense', 'fixed')).toBe(false);
    expect(usesDefaultPayment('expense', 'payday')).toBe(false);
  });
});

describe('splitPaymentWord', () => {
  it('行の終わりか頭の語が口座の名前か呼び名なら、外して口座を返す', () => {
    expect(splitPaymentWord('ランチ 800 ペイペイ', accounts)).toEqual({
      rest: 'ランチ 800',
      word: 'ペイペイ',
      atHead: false,
      accountId: 2,
    });
    expect(splitPaymentWord('ＰａｙＰａｙ ランチ 800', accounts)).toMatchObject({
      rest: 'ランチ 800',
      atHead: true,
      accountId: 2,
    });
    expect(splitPaymentWord('ランチ 800 PP', accounts)).toMatchObject({ rest: 'ランチ 800', accountId: 2 });
    expect(splitPaymentWord('ランチ 800 カードA', accounts)).toMatchObject({ rest: 'ランチ 800', accountId: 3 });
  });
  it('呼び名は「,」「，」「、」と空白のどれで区切ってもよい', () => {
    for (const aliases of ['ペイペイ,pp', 'ペイペイ，pp', 'ペイペイ、pp', 'ペイペイ pp']) {
      const a = sanitizeAccount({ id: 9, name: '電子マネー', kind: 'emoney', aliases });
      expect(splitPaymentWord('ランチ 800 pp', [a]).accountId).toBe(9);
    }
  });
  it('外すと金額だけになるときは、その語をメモに残す', () => {
    expect(splitPaymentWord('カードA 3000', accounts)).toEqual({
      rest: 'カードA 3000',
      word: '',
      atHead: false,
      accountId: 3,
    });
    expect(splitPaymentWord('ペイペイ 500円', accounts)).toMatchObject({ rest: 'ペイペイ 500円', accountId: 2 });
    expect(splitPaymentWord('ペイペイ 800 円', accounts)).toMatchObject({ rest: 'ペイペイ 800 円', accountId: 2 });
  });
  it('文の途中、1語だけの行、支払いに使えない口座は見ない', () => {
    expect(splitPaymentWord('ランチ ペイペイ 800', accounts)).toEqual({
      rest: 'ランチ ペイペイ 800',
      word: '',
      atHead: false,
      accountId: 0,
    });
    expect(splitPaymentWord('ペイペイ', accounts)).toEqual({ rest: 'ペイペイ', word: '', atHead: false, accountId: 0 });
    expect(splitPaymentWord('本 1200 NISA', accounts)).toEqual({
      rest: '本 1200 NISA',
      word: '',
      atHead: false,
      accountId: 0,
    });
    expect(splitPaymentWord('本 1200 昔のカード', accounts)).toEqual({
      rest: '本 1200 昔のカード',
      word: '',
      atHead: false,
      accountId: 0,
    });
  });
});

describe('choosePayment', () => {
  const pay = { accounts, defaultId: 1 };
  const lunch = { type: 'expense' as const, source: 'text', memo: 'ランチ', store: '' };
  it('言葉で指した口座、店の言葉、いつもの支払い方法の順', () => {
    expect(choosePayment(lunch, 2, pay)).toBe(2);
    expect(choosePayment({ ...lunch, memo: 'メルカリ 服' }, 0, pay)).toBe(3);
    expect(choosePayment({ ...lunch, memo: '本', store: '楽天ブックス' }, 0, pay)).toBe(3);
    expect(choosePayment({ ...lunch, memo: 'メルカリ 服' }, 2, pay)).toBe(2);
    expect(choosePayment(lunch, 0, pay)).toBe(1);
  });
  it('店の言葉は「,」「，」「、」だけで区切り、空白はその言葉の一部', () => {
    const prime = sanitizeAccount({ id: 9, name: 'カードB', kind: 'card', storeWords: 'Amazon Prime、ユニクロ' });
    const pay2 = { accounts: [prime], defaultId: 0 };
    expect(choosePayment({ ...lunch, memo: 'Amazon Prime 年会費' }, 0, pay2)).toBe(9);
    expect(choosePayment({ ...lunch, memo: 'ユニクロ シャツ' }, 0, pay2)).toBe(9);
    expect(choosePayment({ ...lunch, memo: 'Prime Video' }, 0, pay2)).toBe(0);
    expect(choosePayment({ ...lunch, memo: 'Amazon 本' }, 0, pay2)).toBe(0);
  });
  it('店の言葉は「,」「，」でも区切れ、空白の数は気にしない。店名とメモはつながない', () => {
    const prime = (storeWords: string) => ({
      accounts: [sanitizeAccount({ id: 9, name: 'カードB', kind: 'card', storeWords })],
      defaultId: 0,
    });
    expect(choosePayment({ ...lunch, memo: 'ユニクロ' }, 0, prime('Amazon Prime,ユニクロ'))).toBe(9);
    expect(choosePayment({ ...lunch, memo: 'ユニクロ' }, 0, prime('Amazon Prime，ユニクロ'))).toBe(9);
    expect(choosePayment({ ...lunch, memo: 'Amazon Prime 年会費' }, 0, prime('Amazon  Prime'))).toBe(9);
    expect(choosePayment({ ...lunch, store: 'Amazon', memo: 'Prime 年会費' }, 0, prime('Amazon Prime'))).toBe(0);
  });
  it('収入と自動の記録には付けない。使えない口座を指していたら、いつもの支払い方法', () => {
    expect(choosePayment({ ...lunch, type: 'income' }, 2, pay)).toBe(0);
    expect(choosePayment({ ...lunch, source: 'fixed', memo: 'メルカリ' }, 0, pay)).toBe(0);
    expect(choosePayment(lunch, 5, pay)).toBe(1);
    expect(choosePayment(lunch, 0, { accounts, defaultId: 0 })).toBe(0);
  });
});

describe('paymentNote', () => {
  it('いつもと違う支払い方法のときだけ添える', () => {
    const pay = { accounts, defaultId: 3 };
    expect(paymentNote(2, pay)).toBe('（PayPay）');
    expect(paymentNote(3, pay)).toBe('');
    expect(paymentNote(0, pay)).toBe('');
    expect(paymentNote(99, pay)).toBe('');
  });
});

describe('unusablePaymentId', () => {
  const expense = (paymentAccountId?: number) => ({ type: 'expense' as const, paymentAccountId });
  it('支出の行で、使えない口座を指していたらその id', () => {
    expect(unusablePaymentId([expense(2), expense(3)], accounts)).toBeUndefined();
    expect(unusablePaymentId([expense(2), expense(99)], accounts)).toBe(99);
    expect(unusablePaymentId([expense(4)], accounts)).toBe(4);
    expect(unusablePaymentId([expense(5)], accounts)).toBe(5);
  });
  it('指していない行（省いた・0）と、収入の行は見ない', () => {
    expect(unusablePaymentId([expense(), expense(0)], accounts)).toBeUndefined();
    expect(unusablePaymentId([{ type: 'income', paymentAccountId: 4 }, expense(2)], accounts)).toBeUndefined();
  });
});

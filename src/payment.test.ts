import { describe, expect, it } from 'vitest';
import { sanitizeAccount } from './assets';
import { canSetDefaultPayment, defaultPayment, paymentAccounts, paymentFor, usesDefaultPayment } from './payment';

const bank = sanitizeAccount({ id: 1, name: '銀行', kind: 'savings' });
const paypay = sanitizeAccount({ id: 2, name: 'PayPay', kind: 'emoney' });
const card = sanitizeAccount({ id: 3, name: 'カードA', kind: 'card' });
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
    for (const source of ['text', 'receipt', 'app', 'ai']) expect(usesDefaultPayment('expense', source)).toBe(true);
    expect(usesDefaultPayment('income', 'text')).toBe(false);
    expect(usesDefaultPayment('expense', 'fixed')).toBe(false);
    expect(usesDefaultPayment('expense', 'payday')).toBe(false);
  });
  it('まとめて記録するときも、支出にだけいつもの支払い方法を付ける', () => {
    expect(paymentFor('expense', 'text', 3)).toBe(3);
    expect(paymentFor('income', 'text', 3)).toBe(0);
    expect(paymentFor('expense', 'ai', 3)).toBe(3);
    expect(paymentFor('income', 'ai', 3)).toBe(0);
  });
});

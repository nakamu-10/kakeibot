import { describe, expect, it } from 'vitest';
import { sanitizeAccount } from './assets';
import {
  defaultPayment,
  findPaymentAccount,
  paymentAccounts,
  paymentCommand,
  paymentCommandName,
  paymentFor,
  usesDefaultPayment,
} from './payment';

const bank = sanitizeAccount({ id: 1, name: '銀行', kind: 'savings' });
const paypay = sanitizeAccount({ id: 2, name: 'PayPay', kind: 'emoney' });
const card = sanitizeAccount({ id: 3, name: 'カードA', kind: 'card' });
const nisa = sanitizeAccount({ id: 4, name: 'NISA', kind: 'nisa' });
const closed = sanitizeAccount({ id: 5, name: '昔のカード', kind: 'card', active: false });
const accounts = [bank, paypay, card, nisa, closed];

describe('paymentAccounts / findPaymentAccount', () => {
  it('支払い方法にできるのは、使っている預金・電子マネー・カード', () => {
    expect(paymentAccounts(accounts).map((a) => a.id)).toEqual([1, 2, 3]);
  });
  it('名前で探す。全角と半角、大文字と小文字、前後の空白は区別しない', () => {
    expect(findPaymentAccount(' paypay ', accounts)?.id).toBe(2);
    expect(findPaymentAccount('ｐａｙｐａｙ', accounts)?.id).toBe(2);
    expect(findPaymentAccount('PayPay', [sanitizeAccount({ id: 6, name: 'ＰａｙＰａｙ', kind: 'emoney' })])?.id).toBe(
      6,
    );
    expect(findPaymentAccount('NISA', accounts)).toBeUndefined();
    expect(findPaymentAccount('昔のカード', accounts)).toBeUndefined();
  });
});

describe('paymentCommandName', () => {
  const card2 = sanitizeAccount({ id: 7, name: '楽天カード2', kind: 'card' });
  it('「支払い」「支払い ○○」は指示。金額で終わるものは記録', () => {
    expect(paymentCommandName('支払い', accounts)).toBe('');
    expect(paymentCommandName('支払い方法', accounts)).toBe('');
    expect(paymentCommandName('支払い PayPay', accounts)).toBe('PayPay');
    expect(paymentCommandName('支払い 3000', accounts)).toBeNull();
    expect(paymentCommandName('支払い 家賃 60000円', accounts)).toBeNull();
    expect(paymentCommandName('ランチ 800', accounts)).toBeNull();
  });
  it('名前に数字が続くものは指示。その口座がなくても記録にはしない', () => {
    expect(paymentCommandName('支払い 楽天カード2', [...accounts, card2])).toBe('楽天カード2');
    expect(paymentCommandName('支払い 楽天カード2', accounts)).toBe('楽天カード2');
    expect(paymentCommand('楽天カード2', accounts, 0).setId).toBeUndefined();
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

describe('paymentCommand', () => {
  it('名前を送ると、その口座をいつもの支払い方法にする', () => {
    expect(paymentCommand('カードA', accounts, 0)).toEqual({
      text: 'いつもの支払い方法を「カードA」にしました。支払い方法を付けずに記録した支出は、カードAで払ったものとして記録します。',
      setId: 3,
    });
  });
  it('名前がなければ今の設定と選べる口座を返す', () => {
    expect(paymentCommand('', accounts, 2)).toEqual({
      text: 'いつもの支払い方法は「PayPay」です。\n変えるときは「支払い 口座の名前」と送ってください。\n・銀行\n・PayPay\n・カードA',
    });
    expect(paymentCommand('', accounts, 0).text).toMatch(/^いつもの支払い方法は、まだ決めていません。/);
  });
  it('見つからない名前や、口座がないときは変えない', () => {
    expect(paymentCommand('NISA', accounts, 0).setId).toBeUndefined();
    expect(paymentCommand('NISA', accounts, 0).text).toMatch(/^「NISA」という口座が見つかりませんでした。/);
    expect(paymentCommand('PayPay', [nisa], 0)).toEqual({
      text: '支払い方法にする口座がまだありません。家計簿の「資産」で、カードや PayPay などの口座を足してください。',
    });
  });
});

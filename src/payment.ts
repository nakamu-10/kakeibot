import type { Account, AccountKind } from './assets';
import type { EntryType } from './types';

// 現金や口座振替は「預金・現金」の口座で表す（ADR 0019）
const PAYMENT_KINDS = new Set<AccountKind>(['savings', 'emoney', 'card']);

/** 支払い方法にできる口座 */
export function paymentAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.active && PAYMENT_KINDS.has(a.kind));
}

/** いつもの支払い方法。その口座を解約したり消したりしていたら、決めていない扱い（0） */
export function defaultPayment(defaultId: number, accounts: Account[]): number {
  return paymentAccounts(accounts).some((a) => a.id === defaultId) ? defaultId : 0;
}

/** いつもの支払い方法にできるか。0 は「決めていない」に戻す */
export function canSetDefaultPayment(id: number, accounts: Account[]): boolean {
  return id === 0 || paymentAccounts(accounts).some((a) => a.id === id);
}

/** いつもの支払い方法を付ける記録か。人が払った支出だけで、給料日や固定費の自動記録には付けない */
export function usesDefaultPayment(type: EntryType, source: string): boolean {
  return type === 'expense' && ['text', 'receipt', 'app', 'ai'].includes(source);
}

/** その記録に付ける支払い方法。付けない記録は 0 */
export function paymentFor(type: EntryType, source: string, defaultId: number): number {
  return usesDefaultPayment(type, source) ? defaultId : 0;
}

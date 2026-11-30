import type { Account, AccountKind } from './assets';
import type { EntryType } from './types';

// 現金や口座振替は「預金・現金」の口座で表す（ADR 0019）
const PAYMENT_KINDS = new Set<AccountKind>(['savings', 'emoney', 'card']);

/** 支払い方法にできる口座 */
export function paymentAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.active && PAYMENT_KINDS.has(a.kind));
}

/** トークの「支払い ○○」で指した口座。大文字と小文字は区別しない */
export function findPaymentAccount(name: string, accounts: Account[]): Account | undefined {
  const key = name.trim().toLowerCase();
  return paymentAccounts(accounts).find((a) => a.name.toLowerCase() === key);
}

/** いつもの支払い方法。その口座を解約したり消したりしていたら、決めていない扱い（0） */
export function defaultPayment(defaultId: number, accounts: Account[]): number {
  return paymentAccounts(accounts).some((a) => a.id === defaultId) ? defaultId : 0;
}

/** いつもの支払い方法を付ける記録か。人が払った支出だけで、給料日や固定費の自動記録には付けない */
export function usesDefaultPayment(type: EntryType, source: string): boolean {
  return type === 'expense' && ['text', 'receipt', 'app', 'ai'].includes(source);
}

/**
 * トークの「支払い」「支払い ○○」への返事。口座が見つかれば、いつもの支払い方法にする口座の id も返す
 */
export function paymentCommand(name: string, accounts: Account[], currentId: number): { text: string; setId?: number } {
  const choices = paymentAccounts(accounts);
  if (!choices.length) {
    return {
      text: '支払い方法にする口座がまだありません。家計簿の「資産」で、カードや PayPay などの口座を足してください。',
    };
  }
  const list = choices.map((a) => `・${a.name}`).join('\n');
  const usage = `変えるときは「支払い 口座の名前」と送ってください。\n${list}`;
  if (name) {
    const found = findPaymentAccount(name, accounts);
    if (!found) return { text: `「${name}」という口座が見つかりませんでした。${usage}` };
    return {
      text: `いつもの支払い方法を「${found.name}」にしました。支払い方法を付けずに記録した支出は、${found.name}で払ったものとして記録します。`,
      setId: found.id,
    };
  }
  const current = choices.find((a) => a.id === currentId);
  return {
    text: `${current ? `いつもの支払い方法は「${current.name}」です。` : 'いつもの支払い方法は、まだ決めていません。'}\n${usage}`,
  };
}

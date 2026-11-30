import type { Account, AccountKind } from './assets';
import type { EntryType } from './types';
import { normalize } from './util';

// 現金や口座振替は「預金・現金」の口座で表す（ADR 0019）
const PAYMENT_KINDS = new Set<AccountKind>(['savings', 'emoney', 'card']);

/** 支払い方法にできる口座 */
export function paymentAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.active && PAYMENT_KINDS.has(a.kind));
}

/** トークの「支払い ○○」で指した口座。全角と半角、大文字と小文字は区別しない */
export function findPaymentAccount(name: string, accounts: Account[]): Account | undefined {
  const key = normalize(name).toLowerCase();
  return paymentAccounts(accounts).find((a) => normalize(a.name).toLowerCase() === key);
}

/**
 * トークの文が「支払い」「支払い ○○」の指示なら、○○（なければ空）を返す。指示でなければ null。
 * 「支払い 3000」「支払い 家賃 60000円」のように、金額が1語で終わるものは記録として扱う。
 * 「楽天カード2」のように名前に数字が続くものは指示（その口座がなければ、見つからないと返す）
 */
export function paymentCommandName(text: string, accounts: Account[]): string | null {
  const m = /^支払い(?:方法)?(?:\s+(.+))?$/.exec(normalize(text));
  if (!m) return null;
  const name = m.at(1) ?? '';
  if (findPaymentAccount(name, accounts)) return name;
  return /(^|\s)\d+\s*円?$/.test(name) ? null : name;
}

/** いつもの支払い方法。その口座を解約したり消したりしていたら、決めていない扱い（0） */
export function defaultPayment(defaultId: number, accounts: Account[]): number {
  return paymentAccounts(accounts).some((a) => a.id === defaultId) ? defaultId : 0;
}

/** いつもの支払い方法を付ける記録か。人が払った支出だけで、給料日や固定費の自動記録には付けない */
export function usesDefaultPayment(type: EntryType, source: string): boolean {
  return type === 'expense' && ['text', 'receipt', 'app', 'ai'].includes(source);
}

/** その記録に付ける支払い方法。付けない記録は 0 */
export function paymentFor(type: EntryType, source: string, defaultId: number): number {
  return usesDefaultPayment(type, source) ? defaultId : 0;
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

import type { Account, AccountKind } from './assets';
import type { EntryType } from './types';
import { normalize } from './util';

/** 支払い方法にできる口座の種類。現金や口座振替は「預金・現金」の口座で表す（ADR 0019） */
export const PAYMENT_KINDS: AccountKind[] = ['savings', 'emoney', 'card'];

/** 支払い方法にできる口座 */
export function paymentAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.active && PAYMENT_KINDS.includes(a.kind));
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

// 日本語では「、」や全角の「，」で区切ることが多い
const words = (list: string, separator: RegExp) =>
  list
    .split(separator)
    .map((w) => normalize(w).toLowerCase())
    .filter(Boolean);

/** 支払い方法として口座を指す言葉。口座の名前と呼び名 */
// 呼び名は1語ずつ比べるので、空白でも区切る
const namesOf = (a: Account) => [normalize(a.name).toLowerCase(), ...words(a.aliases, /[,，、\s]+/)];

/**
 * 1行の終わりか頭の語が口座の名前か呼び名なら、その語（word）を外して口座の id を返す（「ランチ 800 ペイペイ」）。
 * 文の途中は見ない。メモの中の言葉を取り違えないため（ADR 0019）。
 * 外すと金額だけになるとき（「楽天 3000」）は、その語をメモに残す。
 * atHead は外した語（word）が頭にあったかで、語を外さなかったときは false
 */
export function splitPaymentWord(
  line: string,
  accounts: Account[],
): { rest: string; word: string; atHead: boolean; accountId: number } {
  const none = { rest: line, word: '', atHead: false, accountId: 0 };
  const tokens = line.trim().split(/\s+/);
  if (tokens.length < 2) return none;
  const choices = paymentAccounts(accounts);
  for (const i of [tokens.length - 1, 0]) {
    const word = normalize(tokens[i]).toLowerCase();
    const hit = choices.find((a) => namesOf(a).includes(word));
    if (!hit) continue;
    const rest = tokens.filter((_, j) => j !== i).join(' ');
    if (/^\d+\s*円?$/.test(rest)) return { ...none, accountId: hit.id };
    return { rest, word: tokens[i], atHead: i === 0, accountId: hit.id };
  }
  return none;
}

export interface PaymentContext {
  accounts: Account[];
  defaultId: number;
}

/** その記録に付ける支払い方法。言葉で指した口座、店の言葉に当たった口座、いつもの支払い方法の順。付けない記録は 0 */
export function choosePayment(
  e: { type: EntryType; source: string; memo: string; store: string },
  chosenId: number,
  { accounts, defaultId }: PaymentContext,
): number {
  if (!usesDefaultPayment(e.type, e.source)) return 0;
  const choices = paymentAccounts(accounts);
  if (choices.some((a) => a.id === chosenId)) return chosenId;
  const where = normalize(`${e.store} ${e.memo}`).toLowerCase();
  const byStore = choices.find((a) => words(a.storeWords, /[,，、]/).some((w) => where.includes(w)));
  return byStore?.id ?? defaultPayment(defaultId, accounts);
}

/**
 * AI が指した支払い方法のうち、使えない口座の id（すべて使えれば undefined）。
 * 0 は指していない扱い。支払い方法を付けない収入の行は見ない
 */
export function unusablePaymentId(
  entries: { type: EntryType; paymentAccountId?: number }[],
  accounts: Account[],
): number | undefined {
  const usable = new Set(paymentAccounts(accounts).map((a) => a.id));
  return entries.find((e) => e.type === 'expense' && e.paymentAccountId && !usable.has(e.paymentAccountId))
    ?.paymentAccountId;
}

/** 記録の返信に添える支払い方法。いつもの支払い方法と同じか、決めていなければ空 */
export function paymentNote(paymentAccountId: number, { accounts, defaultId }: PaymentContext): string {
  if (!paymentAccountId || paymentAccountId === defaultId) return '';
  const a = accounts.find((x) => x.id === paymentAccountId);
  return a ? `（${a.name}）` : '';
}

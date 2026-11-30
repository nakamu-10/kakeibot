import { shiftMonth } from './util';

/**
 * 資産と借金（Issue #18 段階4）。口座ごとに、月に1回の残高を入れる。
 * 投資の口座では、その月に入れた額（積立など）も入れ、増えた分を「入れた分」と「値動き」に分ける
 */

export const ACCOUNT_KINDS = {
  savings: '預金・現金',
  emoney: '電子マネー',
  nisa: 'NISA',
  ideco: 'iDeCo',
  securities: '証券（課税）',
  crypto: '暗号資産',
  other: 'その他の資産',
  card: 'クレジットカード',
  debt: '借金',
} as const;

export type AccountKind = keyof typeof ACCOUNT_KINDS;

const INVESTMENT_KINDS = new Set<AccountKind>(['nisa', 'ideco', 'securities', 'crypto']);

/** 入れた額（積立など）を入れる口座か */
export const isInvestment = (kind: AccountKind) => INVESTMENT_KINDS.has(kind);

/** 残高を借金として数える口座か。カードの残高は、まだ引き落とされていない額 */
export const isLiability = (kind: AccountKind) => kind === 'debt' || kind === 'card';

export interface Account {
  id: number;
  name: string;
  kind: AccountKind;
  /** 解約した口座は false（これまでの残高は残す） */
  active: boolean;
  memo: string;
  /** カードだけ。締め日・支払日（1〜31。31 は月末。0 は決めていない）と、引き落とし口座の id（0 は決めていない） */
  closingDay: number;
  paymentDay: number;
  debitAccountId: number;
}

export interface Balance {
  accountId: number;
  /** 'YYYY-MM' */
  month: string;
  /** その月の残高。借金とカードは、返していない額を正の数で */
  balance: number;
  /** その月に入れた額（投資の口座だけ） */
  contribution: number;
}

const isKind = (v: unknown): v is AccountKind => typeof v === 'string' && v in ACCOUNT_KINDS;

const intIn = (v: unknown, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : 0;
};

/** 画面や AI からの入力の型と範囲をそろえる */
export function sanitizeAccount(input: Record<string, unknown>): Account {
  const id = intIn(input.id, 1, Number.MAX_SAFE_INTEGER);
  const kind = isKind(input.kind) ? input.kind : 'savings';
  const card = kind === 'card';
  const debitAccountId = card ? intIn(input.debitAccountId, 1, Number.MAX_SAFE_INTEGER) : 0;
  return {
    id,
    name: (typeof input.name === 'string' ? input.name.trim() : '').slice(0, 30) || '口座',
    kind,
    active: input.active !== false,
    memo: (typeof input.memo === 'string' ? input.memo.trim() : '').slice(0, 100),
    closingDay: card ? intIn(input.closingDay, 1, 31) : 0,
    paymentDay: card ? intIn(input.paymentDay, 1, 31) : 0,
    debitAccountId: debitAccountId === id ? 0 : debitAccountId,
  };
}

/** 直すときに、入力にない項目（画面が送らないカードの締め日など）は今の値のままにする */
export function mergeAccount(before: Account | undefined, input: Record<string, unknown>): Account {
  return sanitizeAccount({ ...before, ...input });
}

/** その口座を引き落とし口座にしているカード。あるうちは、その口座を消したり借金・カードに変えたりしない */
export function cardsDebitingFrom(id: number, accounts: Account[]): Account[] {
  return accounts.filter((a) => a.kind === 'card' && a.debitAccountId === id && a.id !== id);
}

/** 取り消しで前の値に戻すとき、その後に消えた口座を引き落とし口座に戻さない */
export function withoutMissingDebit(a: Account, accounts: Account[]): Account {
  return validDebitAccount(a, accounts) ? a : { ...a, debitAccountId: 0 };
}

/** カードの引き落とし口座が、ほかの口座のうち借金でもカードでもないものか（決めていなければ問題なし） */
export function validDebitAccount(a: Account, accounts: Account[]): boolean {
  if (!a.debitAccountId) return true;
  return accounts.some((x) => x.id === a.debitAccountId && !isLiability(x.kind));
}

export function sameAccount(a: Account, b: Account): boolean {
  return (
    a.name === b.name &&
    a.kind === b.kind &&
    a.active === b.active &&
    a.memo === b.memo &&
    a.closingDay === b.closingDay &&
    a.paymentDay === b.paymentDay &&
    a.debitAccountId === b.debitAccountId
  );
}

/** その月の時点の残高（その月に入れていなければ、それより前でいちばん新しい残高） */
function balanceAt(balances: Balance[], accountId: number, month: string): Balance | undefined {
  return balances
    .filter((b) => b.accountId === accountId && b.month <= month)
    .reduce<Balance | undefined>((latest, b) => (!latest || b.month > latest.month ? b : latest), undefined);
}

/**
 * 資産のまとめ。
 * - accounts：口座ごとの今の残高と、それを入れた月（古ければ入れ直してもらう）
 * - totals：資産・借金・純資産（資産 − 借金）
 * - allocation：資産の種類ごとの額と割合
 * - history：月ごとの純資産と、投資の口座の「入れた額」と「値動き」（前の月からの増え − 入れた額）
 */
export function assetSummary(accounts: Account[], balances: Balance[], thisMonth: string, months = 12) {
  const now = accounts.map((a) => {
    const b = balanceAt(balances, a.id, thisMonth);
    return { ...a, liability: isLiability(a.kind), balance: b?.balance ?? 0, month: b?.month ?? '' };
  });
  const sum = (list: typeof now) => list.reduce((t, a) => t + a.balance, 0);
  const assets = now.filter((a) => !a.liability);
  const debts = now.filter((a) => a.liability);
  const assetTotal = sum(assets);
  const allocation = (Object.keys(ACCOUNT_KINDS) as AccountKind[])
    .filter((kind) => !isLiability(kind))
    .map((kind) => {
      const amount = sum(assets.filter((a) => a.kind === kind));
      return {
        kind,
        label: ACCOUNT_KINDS[kind],
        amount,
        share: assetTotal ? Math.round((amount / assetTotal) * 1000) / 1000 : 0,
      };
    })
    .filter((x) => x.amount > 0);

  const history = Array.from({ length: months }, (_, i) => shiftMonth(thisMonth, i - months + 1)).map((month) => {
    let netWorth = 0;
    let contribution = 0;
    let marketGain = 0;
    for (const a of accounts) {
      const b = balanceAt(balances, a.id, month);
      if (!b) continue;
      netWorth += isLiability(a.kind) ? -b.balance : b.balance;
      // その月に入れていない口座は、前の月から動いていないものとして数える
      if (!isInvestment(a.kind) || b.month !== month) continue;
      const prev = balanceAt(balances, a.id, shiftMonth(month, -1));
      if (!prev) continue;
      contribution += b.contribution;
      marketGain += b.balance - prev.balance - b.contribution;
    }
    return { month, netWorth, contribution, marketGain };
  });

  return {
    accounts: now,
    totals: { assets: assetTotal, debts: sum(debts), netWorth: assetTotal - sum(debts) },
    allocation,
    history: history.filter((h, i) => h.netWorth !== 0 || history.slice(0, i).some((x) => x.netWorth !== 0)),
  };
}

/**
 * 月の残高を入れる欄の中身。口座ごとに、その月にもう入れた値と、
 * その月より前でいちばん新しい残高（目安）を返す。入れた額は、まだなければ前の月と同じにする
 */
export function balanceForm(accounts: Account[], balances: Balance[], month: string) {
  return accounts
    .filter((a) => a.active)
    .map((a) => {
      const current = balances.find((b) => b.accountId === a.id && b.month === month);
      const last = balanceAt(balances, a.id, shiftMonth(month, -1));
      return {
        accountId: a.id,
        balance: current?.balance ?? null,
        contribution: isInvestment(a.kind) ? (current?.contribution ?? last?.contribution ?? 0) : null,
        lastBalance: last?.balance ?? null,
        lastMonth: last?.month ?? '',
      };
    });
}

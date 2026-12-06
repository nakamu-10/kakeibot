export interface Env {
  DB: D1Database;
  LINE_CHANNEL_SECRET: string;
  LINE_CHANNEL_ACCESS_TOKEN: string;
  GEMINI_API_KEY: string;
  LIFF_ID: string;
  LOGIN_CHANNEL_ID: string;
  RECEIPT_MODEL: string;
  ICAL_ENCRYPTION_KEY: string;
}

export type EntryType = 'expense' | 'income';

export interface Category {
  id: number;
  name: string;
  type: EntryType;
  sort: number;
  keywords: string;
  /** 親カテゴリの id。0 なら一番上の段 */
  parentId: number;
  /** 貯金・投資（使ったお金ではないので、支出に数えない）。親に付いていれば子も同じ */
  saving: boolean;
}

export interface Entry {
  id: number;
  type: EntryType;
  category: string;
  amount: number;
  memo: string;
  store: string;
  date: string;
  source: string;
  /** 払った口座（accounts.id）。0 は決めていない。収入と、ADR 0019 より前の記録は 0 */
  paymentAccountId: number;
}

/** AI が書いた週のふりかえり（ADR 0024） */
export interface WeeklyReport {
  userId: string;
  body: string;
  /** ふりかえりのページ（claude.ai のアーティファクト） */
  url: string;
  /** UTC の 'YYYY-MM-DD HH:MM:SS' */
  createdAt: string;
  /** LINE に送った時刻。まだなら null */
  pushedAt: string | null;
}

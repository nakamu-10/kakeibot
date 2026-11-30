-- いつもの支払い方法と、記録の支払い方法（ADR 0019。0017 のあとに1回だけ流す）
-- npx wrangler d1 execute kakeibo --remote --file=migrations/0018_default_payment.sql
-- 前の記録はさかのぼって埋めない（0 のまま）

ALTER TABLE users ADD COLUMN default_payment_account_id INTEGER NOT NULL DEFAULT 0;   -- accounts.id。0 は決めていない
ALTER TABLE entries ADD COLUMN payment_account_id INTEGER NOT NULL DEFAULT 0;         -- accounts.id。0 は決めていない

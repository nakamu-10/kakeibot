-- クレジットカードの口座（ADR 0019。0016 のあとに1回だけ流す）。締め日・支払日・引き落とし口座を持つ
-- npx wrangler d1 execute kakeibo --remote --file=migrations/0017_card_account.sql

ALTER TABLE accounts ADD COLUMN closing_day INTEGER NOT NULL DEFAULT 0;       -- 1〜31。31 は月末。0 は決めていない
ALTER TABLE accounts ADD COLUMN payment_day INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN debit_account_id INTEGER NOT NULL DEFAULT 0;  -- accounts.id。0 は決めていない

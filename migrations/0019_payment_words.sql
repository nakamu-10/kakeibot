-- 支払い方法の呼び名と店の言葉（ADR 0019。0018 のあとに1回だけ流す）
-- npx wrangler d1 execute kakeibo --remote --file=migrations/0019_payment_words.sql

ALTER TABLE accounts ADD COLUMN aliases TEXT NOT NULL DEFAULT '';       -- 支払い方法として指す言葉（カンマ区切り）
ALTER TABLE accounts ADD COLUMN store_words TEXT NOT NULL DEFAULT '';   -- メモや店名にあれば、この口座で払ったことにする言葉

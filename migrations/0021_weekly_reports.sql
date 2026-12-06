-- AI が書いた週のふりかえり。持ち主ごとに最新の1件だけ置き、夜9時の Cron が LINE に送る（ADR 0024）
CREATE TABLE IF NOT EXISTS weekly_reports (
  user_id    TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  url        TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  pushed_at  TEXT
);

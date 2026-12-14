-- iPhone から支出を記録するための、書き込み用のキー（ADR 0027）
CREATE TABLE IF NOT EXISTS record_keys (
  user_id    TEXT PRIMARY KEY,
  key_hash   TEXT NOT NULL UNIQUE,  -- キーの SHA-256（16進）。キーそのものは置かない
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

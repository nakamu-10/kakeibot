-- iPhone のウィジェット用の読み取り専用のキー（ADR 0020）
CREATE TABLE IF NOT EXISTS widget_keys (
  user_id    TEXT PRIMARY KEY,
  key_hash   TEXT NOT NULL UNIQUE,  -- キーの SHA-256（16進）。キーそのものは置かない
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

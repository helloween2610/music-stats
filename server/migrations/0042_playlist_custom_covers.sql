CREATE TABLE playlist_custom_covers (
  playlist_key TEXT PRIMARY KEY,
  playlist_name TEXT NOT NULL,
  image_base64 TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  prompt TEXT NOT NULL,
  prompt_model TEXT NOT NULL,
  image_model TEXT NOT NULL,
  cost_usd REAL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);


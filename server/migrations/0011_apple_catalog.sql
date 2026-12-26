CREATE TABLE IF NOT EXISTS apple_catalog_links (
  match_key TEXT PRIMARY KEY,
  catalog_id TEXT,
  source TEXT NOT NULL,
  imported_at TEXT NOT NULL DEFAULT (datetime('now'))
);

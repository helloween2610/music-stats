-- Cached GET responses and shared intermediate results (see src/cache.ts).
CREATE TABLE api_cache (
  key        TEXT PRIMARY KEY,               -- path + query + "|" + today (VN), or "memo:<name>|<day>"
  version    INTEGER NOT NULL,               -- settings.data_version when computed
  slow       INTEGER NOT NULL DEFAULT 0,     -- 1 = all-time / history numbers, kept up to 6 hours across versions
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
INSERT OR IGNORE INTO settings (key, value) VALUES ('data_version', '1');

-- Indexes for the heavy reads: snapshot history by song, latest plays.
CREATE INDEX rank_snapshots_entity ON rank_snapshots (kind, entity_id);
CREATE INDEX plays_played_at ON plays (played_at);

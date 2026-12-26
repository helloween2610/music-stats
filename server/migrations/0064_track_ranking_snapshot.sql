-- Materialized All-Time Song Ranking Snapshot (CQRS read model).
-- Automatically rebuilt on-demand whenever `data_version`, VN `as_of` day, or
-- `all_time_ranking_formula_v1` changes; serves Top 100 / All-Time reads in < 2 ms.

CREATE TABLE IF NOT EXISTS track_ranking_snapshot (
  mode TEXT NOT NULL,
  rank INTEGER NOT NULL,
  track_id TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT,
  level INTEGER NOT NULL,
  plays REAL NOT NULL,
  raw_plays REAL NOT NULL,
  bonus_plays REAL NOT NULL,
  effective_plays REAL NOT NULL,
  raw_duration_ms INTEGER NOT NULL,
  bonus_duration_ms INTEGER NOT NULL,
  effective_duration_ms INTEGER NOT NULL,
  minutes INTEGER NOT NULL,
  rank_weight REAL NOT NULL,
  inactivity_plays REAL NOT NULL,
  inactivity_duration_ms REAL NOT NULL,
  sleep_plays REAL NOT NULL,
  sleep_duration_ms REAL NOT NULL,
  ranking_plays REAL NOT NULL,
  ranking_duration_ms REAL NOT NULL,
  PRIMARY KEY (mode, rank)
);

CREATE INDEX IF NOT EXISTS idx_trs_mode_track ON track_ranking_snapshot(mode, track_id);

CREATE TABLE IF NOT EXISTS track_ranking_snapshot_meta (
  mode TEXT PRIMARY KEY NOT NULL,
  fingerprint TEXT NOT NULL,
  as_of TEXT NOT NULL,
  lastfm_from TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  rebuilt_at INTEGER NOT NULL
);

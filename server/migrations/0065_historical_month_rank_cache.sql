-- Persistent cache of recomputed closed-month All-Time song rankings.
-- Closed months never change when new plays happen today; they only invalidate
-- when bonus rule toggles, inactivity/sleep toggles, or the ranking formula change.

CREATE TABLE IF NOT EXISTS historical_month_rank_cache (
  period TEXT NOT NULL,
  track_id TEXT NOT NULL,
  rank INTEGER NOT NULL,
  PRIMARY KEY (period, track_id)
);

CREATE TABLE IF NOT EXISTS historical_month_rank_meta (
  period TEXT PRIMARY KEY NOT NULL,
  fingerprint TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  rebuilt_at INTEGER NOT NULL
);

-- Device-local Apple Music playlist IDs and membership differ between Mac and
-- iPhone. Keep each verified projection independently; the Worker builds one
-- canonical account ranking without replacing either device's playable roster.
CREATE TABLE IF NOT EXISTS playlist_rank_device_projections (
  device_id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  revision TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  submitted_at INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS playlist_rank_device_projection_updated
  ON playlist_rank_device_projections(submitted_at);

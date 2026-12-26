-- F23 Playlist Evolution: durable cross-device version snapshots (additive migration)
CREATE TABLE IF NOT EXISTS playlist_versions (
  version_id      TEXT PRIMARY KEY,
  playlist_key    TEXT NOT NULL,
  name_key        TEXT NOT NULL DEFAULT '',
  parent_id       TEXT,
  device_id       TEXT NOT NULL DEFAULT 'local',
  observed_at     INTEGER NOT NULL,
  source_kind     TEXT NOT NULL DEFAULT 'snapshot',
  name_at_capture TEXT NOT NULL,
  item_count      INTEGER NOT NULL DEFAULT 0,
  ordered_digest  TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'committed',
  schema_version  INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS playlist_version_items (
  version_id       TEXT NOT NULL REFERENCES playlist_versions(version_id),
  position         INTEGER NOT NULL,
  source_track_id  TEXT NOT NULL,
  occurrence_key   TEXT,
  title_at_capture TEXT NOT NULL,
  artist_at_capture TEXT NOT NULL DEFAULT '',
  album_at_capture TEXT,
  duration_s       INTEGER,
  PRIMARY KEY (version_id, position)
);

CREATE INDEX IF NOT EXISTS idx_playlist_versions_key_at
  ON playlist_versions(playlist_key, observed_at);

CREATE INDEX IF NOT EXISTS idx_playlist_versions_name_key_at
  ON playlist_versions(name_key, observed_at);

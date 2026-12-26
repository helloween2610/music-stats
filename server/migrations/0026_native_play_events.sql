-- App-completed plays are the primary source. Last.fm remains a reconciliation/fallback source.
-- Rebuild is required because the original source CHECK only allowed lark/lastfm.
DROP TRIGGER IF EXISTS cache_plays_insert;
DROP TRIGGER IF EXISTS cache_plays_delete;
DROP TRIGGER IF EXISTS cache_plays_update;
-- These triggers query `plays`. SQLite rewrites their SQL when that table is
-- renamed, so drop them before the rebuild and recreate them afterwards.
DROP TRIGGER IF EXISTS cache_library_history_insert;
DROP TRIGGER IF EXISTS cache_library_history_delete;
DROP TRIGGER IF EXISTS cache_library_history_update;

ALTER TABLE plays RENAME TO plays_before_native;

CREATE TABLE plays (
  id          INTEGER PRIMARY KEY,
  source      TEXT NOT NULL CHECK (source IN ('lark', 'lastfm', 'native')),
  played_at   INTEGER,
  play_date   TEXT NOT NULL,
  hour        INTEGER,
  minute      INTEGER,
  title       TEXT NOT NULL,
  artist      TEXT NOT NULL,
  album       TEXT,
  track_id    TEXT REFERENCES tracks(id),
  lark_record INTEGER,
  dd_sort     INTEGER,
  not_in_library INTEGER NOT NULL DEFAULT 0,
  lastfm_uts  INTEGER,
  match_tried INTEGER NOT NULL DEFAULT 0,
  native_event_id TEXT,
  completed_at INTEGER,
  native_device TEXT,
  UNIQUE (source, lastfm_uts, artist, title)
);

INSERT INTO plays (
  id, source, played_at, play_date, hour, minute, title, artist, album, track_id,
  lark_record, dd_sort, not_in_library, lastfm_uts, match_tried
)
SELECT
  id, source, played_at, play_date, hour, minute, title, artist, album, track_id,
  lark_record, dd_sort, not_in_library, lastfm_uts, match_tried
FROM plays_before_native;

DROP TABLE plays_before_native;

CREATE INDEX plays_date ON plays(play_date);
CREATE INDEX plays_track ON plays(track_id);
CREATE INDEX plays_unmatched ON plays(match_tried) WHERE track_id IS NULL;
CREATE INDEX plays_unlinked ON plays(source, artist, title) WHERE track_id IS NULL;
CREATE INDEX plays_played_at ON plays(played_at);
CREATE UNIQUE INDEX plays_native_event ON plays(native_event_id) WHERE native_event_id IS NOT NULL;
CREATE INDEX plays_native_reconcile ON plays(source, played_at, lastfm_uts);

CREATE TRIGGER cache_plays_insert AFTER INSERT ON plays BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-month',substr(NEW.play_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-day',NEW.play_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_plays_delete AFTER DELETE ON plays BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-month',substr(OLD.play_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-day',OLD.play_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_plays_update AFTER UPDATE ON plays WHEN OLD.play_date IS NOT NEW.play_date OR OLD.track_id IS NOT NEW.track_id OR OLD.source IS NOT NEW.source OR OLD.played_at IS NOT NEW.played_at OR OLD.hour IS NOT NEW.hour OR OLD.minute IS NOT NEW.minute OR OLD.title IS NOT NEW.title OR OLD.artist IS NOT NEW.artist OR OLD.album IS NOT NEW.album OR OLD.lark_record IS NOT NEW.lark_record OR OLD.dd_sort IS NOT NEW.dd_sort OR OLD.not_in_library IS NOT NEW.not_in_library OR OLD.lastfm_uts IS NOT NEW.lastfm_uts BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-month',substr(OLD.play_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-day',OLD.play_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-month',substr(NEW.play_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-day',NEW.play_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;

CREATE TRIGGER cache_library_history_insert AFTER INSERT ON tracks WHEN
  COALESCE(NEW.plays_to_12_2024,0) <> 0 OR
  EXISTS (SELECT 1 FROM plays WHERE track_id=NEW.id LIMIT 1) OR
  EXISTS (SELECT 1 FROM rank_snapshots WHERE kind='song' AND entity_id=NEW.id LIMIT 1)
BEGIN
  UPDATE cache_revisions SET revision=revision+1 WHERE domain='library-history' AND period='*';
END;
CREATE TRIGGER cache_library_history_delete AFTER DELETE ON tracks WHEN
  COALESCE(OLD.plays_to_12_2024,0) <> 0 OR
  EXISTS (SELECT 1 FROM plays WHERE track_id=OLD.id LIMIT 1) OR
  EXISTS (SELECT 1 FROM rank_snapshots WHERE kind='song' AND entity_id=OLD.id LIMIT 1)
BEGIN
  UPDATE cache_revisions SET revision=revision+1 WHERE domain='library-history' AND period='*';
END;
CREATE TRIGGER cache_library_history_update AFTER UPDATE ON tracks WHEN
  (OLD.title IS NOT NEW.title OR OLD.artist IS NOT NEW.artist OR
   OLD.album_artist IS NOT NEW.album_artist OR OLD.album IS NOT NEW.album OR
   OLD.genre IS NOT NEW.genre OR OLD.duration_s IS NOT NEW.duration_s OR
   OLD.year IS NOT NEW.year OR OLD.date_added IS NOT NEW.date_added OR
   OLD.comments IS NOT NEW.comments OR OLD.plays_to_12_2024 IS NOT NEW.plays_to_12_2024 OR
   OLD.artist_id IS NOT NEW.artist_id OR OLD.album_id IS NOT NEW.album_id OR
   OLD.genre_id IS NOT NEW.genre_id OR OLD.in_library IS NOT NEW.in_library OR
   OLD.rank_weight IS NOT NEW.rank_weight OR OLD.rank_weight_custom IS NOT NEW.rank_weight_custom) AND
  (COALESCE(OLD.plays_to_12_2024,0) <> 0 OR COALESCE(NEW.plays_to_12_2024,0) <> 0 OR
   EXISTS (SELECT 1 FROM plays WHERE track_id IN (OLD.id,NEW.id) LIMIT 1) OR
   EXISTS (SELECT 1 FROM rank_snapshots WHERE kind='song' AND entity_id IN (OLD.id,NEW.id) LIMIT 1))
BEGIN
  UPDATE cache_revisions SET revision=revision+1 WHERE domain='library-history' AND period='*';
END;

-- No rating is independent from the listening weight and Stop cutoff.
-- Migration 0026 rebuilt `plays`; SQLite rewrote these track-trigger references
-- to the temporary table name. Recreate them against the final table first.
DROP TRIGGER IF EXISTS cache_library_history_insert;
DROP TRIGGER IF EXISTS cache_library_history_delete;
DROP TRIGGER IF EXISTS cache_library_history_update;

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

ALTER TABLE tracks ADD COLUMN no_rating INTEGER NOT NULL DEFAULT 0 CHECK (no_rating IN (0, 1));

-- Preserve any legacy marker if it was previously entered manually.
UPDATE tracks SET no_rating = 1 WHERE comments LIKE '%No rating%';

-- The current picker is 25 / 50 / 75. Migrate both former 70 and 90 choices
-- to 75 as requested; 100 remains represented by no explicit selection.
UPDATE tracks
SET rank_weight_override = 0.75,
    rank_weight_custom = NULL,
    updated_at = datetime('now')
WHERE ABS(COALESCE(rank_weight_override, rank_weight_custom, rank_weight, 1) - 0.7) < 0.000001
   OR ABS(COALESCE(rank_weight_override, rank_weight_custom, rank_weight, 1) - 0.8) < 0.000001
   OR ABS(COALESCE(rank_weight_override, rank_weight_custom, rank_weight, 1) - 0.9) < 0.000001;

CREATE TRIGGER cache_no_rating_update
AFTER UPDATE OF no_rating ON tracks
WHEN OLD.no_rating IS NOT NEW.no_rating
BEGIN
  UPDATE cache_revisions SET revision = revision + 1 WHERE domain IN ('library-core', 'library-history');
END;

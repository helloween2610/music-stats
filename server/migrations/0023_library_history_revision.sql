-- Historical payloads need library metadata only for tracks that can appear in
-- history. Keep the broad library-core counter for All time/current-library
-- views, while avoiding eviction of every historical key when an unplayed
-- track is merely added to the native library.
INSERT OR IGNORE INTO cache_revisions(domain,period,revision)
VALUES ('library-history','*',1);

CREATE TRIGGER cache_library_history_insert AFTER INSERT ON tracks WHEN
  COALESCE(NEW.plays_to_12_2024,0) <> 0 OR
  EXISTS (SELECT 1 FROM plays WHERE track_id=NEW.id LIMIT 1) OR
  EXISTS (SELECT 1 FROM rank_snapshots WHERE kind='song' AND entity_id=NEW.id LIMIT 1)
BEGIN
  UPDATE cache_revisions SET revision=revision+1
  WHERE domain='library-history' AND period='*';
END;

CREATE TRIGGER cache_library_history_delete AFTER DELETE ON tracks WHEN
  COALESCE(OLD.plays_to_12_2024,0) <> 0 OR
  EXISTS (SELECT 1 FROM plays WHERE track_id=OLD.id LIMIT 1) OR
  EXISTS (SELECT 1 FROM rank_snapshots WHERE kind='song' AND entity_id=OLD.id LIMIT 1)
BEGIN
  UPDATE cache_revisions SET revision=revision+1
  WHERE domain='library-history' AND period='*';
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
  UPDATE cache_revisions SET revision=revision+1
  WHERE domain='library-history' AND period='*';
END;

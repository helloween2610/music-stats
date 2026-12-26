-- Keep the native-library generation broad for iOS paging, but give statistics
-- smaller dependency domains so passive Apple counters/metadata do not evict
-- every historical and All-time response.
INSERT OR IGNORE INTO cache_revisions(domain,period,revision) VALUES ('library-core','*',1);
INSERT OR IGNORE INTO cache_revisions(domain,period,revision) VALUES ('library-activity','*',1);
INSERT OR IGNORE INTO cache_revisions(domain,period,revision) VALUES ('library-ratings','*',1);

CREATE TRIGGER cache_library_core_insert AFTER INSERT ON tracks BEGIN
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-core','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_library_core_delete AFTER DELETE ON tracks BEGIN
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-core','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_library_core_update AFTER UPDATE ON tracks WHEN
  OLD.title IS NOT NEW.title OR OLD.artist IS NOT NEW.artist OR
  OLD.album_artist IS NOT NEW.album_artist OR OLD.album IS NOT NEW.album OR
  OLD.genre IS NOT NEW.genre OR OLD.duration_s IS NOT NEW.duration_s OR
  OLD.year IS NOT NEW.year OR OLD.date_added IS NOT NEW.date_added OR
  OLD.comments IS NOT NEW.comments OR OLD.plays_to_12_2024 IS NOT NEW.plays_to_12_2024 OR
  OLD.artist_id IS NOT NEW.artist_id OR OLD.album_id IS NOT NEW.album_id OR
  OLD.genre_id IS NOT NEW.genre_id OR OLD.in_library IS NOT NEW.in_library OR
  OLD.rank_weight IS NOT NEW.rank_weight OR OLD.rank_weight_custom IS NOT NEW.rank_weight_custom
BEGIN
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-core','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;

CREATE TRIGGER cache_library_activity_update AFTER UPDATE ON tracks
WHEN OLD.last_played IS NOT NEW.last_played BEGIN
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-activity','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_library_ratings_update AFTER UPDATE ON tracks
WHEN OLD.my_rating IS NOT NEW.my_rating BEGIN
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-ratings','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;

-- Split conflicts and server failures in route telemetry. Error codes are a
-- fixed allowlist populated by the Worker, never arbitrary response text.
ALTER TABLE usage_route_daily ADD COLUMN status_409 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_route_daily ADD COLUMN errors_4xx INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_route_daily ADD COLUMN errors_5xx INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_route_daily ADD COLUMN library_changed_errors INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_route_daily ADD COLUMN full_sync_required_errors INTEGER NOT NULL DEFAULT 0;

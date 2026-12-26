-- Last.fm reconciliation only annotates an existing native play. It does not
-- change statistics, so lastfm_uts alone must not invalidate play caches.
DROP TRIGGER IF EXISTS cache_plays_update;

CREATE TRIGGER cache_plays_update AFTER UPDATE ON plays WHEN
  OLD.play_date IS NOT NEW.play_date OR OLD.track_id IS NOT NEW.track_id OR
  OLD.source IS NOT NEW.source OR OLD.played_at IS NOT NEW.played_at OR
  OLD.hour IS NOT NEW.hour OR OLD.minute IS NOT NEW.minute OR
  OLD.title IS NOT NEW.title OR OLD.artist IS NOT NEW.artist OR
  OLD.album IS NOT NEW.album OR OLD.lark_record IS NOT NEW.lark_record OR
  OLD.dd_sort IS NOT NEW.dd_sort OR OLD.not_in_library IS NOT NEW.not_in_library
BEGIN
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays','*',1)
    ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-month',substr(OLD.play_date,1,7),1)
    ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-day',OLD.play_date,1)
    ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
  INSERT INTO cache_revisions(domain,period,revision)
    SELECT 'plays-month',substr(NEW.play_date,1,7),1
    WHERE substr(NEW.play_date,1,7) IS NOT substr(OLD.play_date,1,7)
    ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
  INSERT INTO cache_revisions(domain,period,revision)
    SELECT 'plays-day',NEW.play_date,1 WHERE NEW.play_date IS NOT OLD.play_date
    ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;

-- "Stop rating" freezes a song's ranking/listening counters at the last play
-- known when the flag is first observed. It no longer removes the song from
-- All time rankings. The cutoff stays immutable while the flag remains set.
ALTER TABLE tracks ADD COLUMN stop_rating_at TEXT;

-- Existing Stop rating rows have no historical flag timestamp. Use the
-- requested best available proxy: their current last_played value.
UPDATE tracks
SET stop_rating_at = last_played
WHERE comments LIKE '%Stop rating%' AND last_played IS NOT NULL;

-- Existing cached ranks and ratings were produced by the old rule that
-- removed Stop rating rows entirely. Force one recomputation after backfill.
INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-core','*',1)
ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-history','*',1)
ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-ratings','*',1)
ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;

CREATE TRIGGER tracks_stop_rating_insert
AFTER INSERT ON tracks
WHEN NEW.comments LIKE '%Stop rating%' AND NEW.stop_rating_at IS NULL AND NEW.last_played IS NOT NULL
BEGIN
  UPDATE tracks SET stop_rating_at = NEW.last_played WHERE id = NEW.id;
END;

CREATE TRIGGER tracks_stop_rating_comment_update
AFTER UPDATE OF comments ON tracks
BEGIN
  UPDATE tracks
  SET stop_rating_at = CASE
    WHEN NEW.comments LIKE '%Stop rating%'
      THEN COALESCE(OLD.stop_rating_at, NEW.last_played, OLD.last_played)
    ELSE NULL
  END
  WHERE id = NEW.id;
END;

CREATE TRIGGER tracks_stop_rating_first_play
AFTER UPDATE OF last_played ON tracks
WHEN NEW.comments LIKE '%Stop rating%'
  AND OLD.stop_rating_at IS NULL
  AND NEW.stop_rating_at IS NULL
  AND NEW.last_played IS NOT NULL
BEGIN
  UPDATE tracks SET stop_rating_at = NEW.last_played WHERE id = NEW.id;
END;

-- Direct cutoff corrections are ranking/rating inputs. Comment transitions
-- already bump these domains through the existing library-core triggers.
CREATE TRIGGER cache_stop_rating_cutoff_update
AFTER UPDATE OF stop_rating_at ON tracks
WHEN OLD.stop_rating_at IS NOT NEW.stop_rating_at
BEGIN
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-core','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-history','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-ratings','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;


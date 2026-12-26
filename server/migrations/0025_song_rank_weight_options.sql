-- Keep the legacy constrained column for compatibility and put the new option set
-- in an unconstrained override. This avoids rebuilding the heavily referenced tracks table.
ALTER TABLE tracks ADD COLUMN rank_weight_override REAL;

UPDATE tracks
SET rank_weight_override = 0.9,
    rank_weight_custom = NULL,
    updated_at = datetime('now')
WHERE rank_weight_custom IS NOT NULL
  AND ABS(rank_weight_custom - 0.8) < 0.000001;

CREATE TRIGGER cache_rank_weight_override_update
AFTER UPDATE OF rank_weight_override ON tracks
WHEN OLD.rank_weight_override IS NOT NEW.rank_weight_override
BEGIN
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-core','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
  INSERT INTO cache_revisions(domain,period,revision) VALUES ('library-history','*',1)
  ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;

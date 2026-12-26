ALTER TABLE tracks ADD COLUMN rank_weight_custom REAL CHECK (rank_weight_custom IN (0.7, 0.8, 0.9, 1));

-- Existing 75% flags move to the nearest new option.
UPDATE tracks SET rank_weight_custom = 0.8 WHERE rank_weight = 0.75;

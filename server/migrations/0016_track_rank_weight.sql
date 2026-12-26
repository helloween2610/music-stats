ALTER TABLE tracks ADD COLUMN rank_weight REAL NOT NULL DEFAULT 1 CHECK (rank_weight IN (0.75, 1));

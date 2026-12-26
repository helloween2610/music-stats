-- Normalized keys for matching scrobbles to library tracks (lowercased, single spaces).
ALTER TABLE tracks ADD COLUMN key_title TEXT;
ALTER TABLE tracks ADD COLUMN key_artist TEXT;
ALTER TABLE tracks ADD COLUMN key_album_artist TEXT;
ALTER TABLE tracks ADD COLUMN key_album TEXT;
CREATE INDEX tracks_key_title ON tracks(key_title);

-- 1 once the matcher has tried a play; reset to 0 when the library or aliases change.
ALTER TABLE plays ADD COLUMN match_tried INTEGER NOT NULL DEFAULT 0;
CREATE INDEX plays_unmatched ON plays(match_tried) WHERE track_id IS NULL;

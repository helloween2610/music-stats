-- The plays table allocates a new INTEGER PRIMARY KEY before BEFORE INSERT
-- triggers run, while Last.fm deduplicates on the separate
-- (source,lastfm_uts,artist,title) UNIQUE key.  An ignored duplicate therefore
-- looked like a new id to migration 0034 and incremented the materialized
-- count even though SQLite inserted no row.  Match both conflict paths while
-- preserving distinct native events, whose lastfm_uts is NULL (and therefore
-- never conflicts under SQLite UNIQUE semantics).
DROP TRIGGER IF EXISTS local_sync_manifest_plays_insert;

CREATE TRIGGER local_sync_manifest_plays_insert BEFORE INSERT ON plays
WHEN NOT EXISTS (SELECT 1 FROM plays WHERE id=NEW.id)
 AND (
   NEW.lastfm_uts IS NULL OR NOT EXISTS (
     SELECT 1 FROM plays
     WHERE source=NEW.source AND lastfm_uts=NEW.lastfm_uts
       AND artist=NEW.artist AND title=NEW.title
   )
 )
BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='plays';
END;

-- Metadata-only repair.  The canonical rows are untouched.
UPDATE local_sync_manifest_counts
SET row_count=(SELECT COUNT(*) FROM plays)
WHERE entity='plays';

-- plays.id may be reused after deletion; tombstones require stable identity.
ALTER TABLE apple_music_count_deleted RENAME TO apple_music_count_deleted_legacy;
CREATE TABLE apple_music_count_deleted(play_key TEXT PRIMARY KEY,track_id TEXT NOT NULL,at INTEGER NOT NULL);
INSERT INTO apple_music_count_deleted SELECT 'legacy:'||play_id||':'||at,track_id,at FROM apple_music_count_deleted_legacy;
DROP TABLE apple_music_count_deleted_legacy;

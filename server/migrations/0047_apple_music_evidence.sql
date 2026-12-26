-- A separate Apple Music observation retained when the user merges it into native.
ALTER TABLE plays ADD COLUMN apple_music_event_id TEXT;
CREATE UNIQUE INDEX plays_apple_music_event ON plays(apple_music_event_id) WHERE apple_music_event_id IS NOT NULL;
CREATE TABLE apple_music_deleted_events (event_id TEXT PRIMARY KEY NOT NULL, deleted_at TEXT NOT NULL DEFAULT (datetime('now')));

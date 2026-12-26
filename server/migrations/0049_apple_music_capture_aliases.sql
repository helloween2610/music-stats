-- Retain all device-local AP event IDs, including after canonical deletion.
CREATE TABLE apple_music_capture_aliases(event_id TEXT PRIMARY KEY, play_id INTEGER NOT NULL);
INSERT OR IGNORE INTO apple_music_capture_aliases SELECT native_event_id,id FROM plays WHERE native_event_id LIKE 'apple-music:%';
INSERT OR IGNORE INTO apple_music_capture_aliases SELECT apple_music_event_id,id FROM plays WHERE apple_music_event_id IS NOT NULL;
-- Atomic AP/AP guard: concurrent uploads cannot create a second canonical row.
CREATE TRIGGER apple_music_capture_dedupe BEFORE INSERT ON plays
WHEN NEW.native_event_id LIKE 'apple-music:%' AND NEW.track_id IS NOT NULL
BEGIN
 INSERT OR IGNORE INTO apple_music_capture_aliases(event_id,play_id)
 SELECT NEW.native_event_id,MIN(id) FROM plays
 WHERE source='native' AND native_event_id LIKE 'apple-music:%'
 AND track_id=NEW.track_id AND ABS(completed_at-NEW.completed_at)<=2
 HAVING COUNT(*)=1;
 SELECT RAISE(IGNORE) WHERE EXISTS(SELECT 1 FROM apple_music_capture_aliases WHERE event_id=NEW.native_event_id);
END;
CREATE TRIGGER apple_music_capture_alias AFTER INSERT ON plays
WHEN NEW.native_event_id LIKE 'apple-music:%'
BEGIN
 INSERT OR IGNORE INTO apple_music_capture_aliases VALUES(NEW.native_event_id,NEW.id);
END;

-- Counter evidence is account-wide. Observer PIDs and devices are audit only.
CREATE TABLE apple_music_count_windows (
 event_id TEXT PRIMARY KEY, track_id TEXT NOT NULL, after_at INTEGER NOT NULL,
 through_at INTEGER NOT NULL, count INTEGER NOT NULL CHECK(count>0),
 CHECK(through_at>after_at)
);
CREATE INDEX apple_count_windows_track ON apple_music_count_windows(track_id);
CREATE TABLE apple_music_count_revision(track_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, token TEXT);
CREATE TABLE apple_music_count_slots(event_id TEXT PRIMARY KEY, track_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE apple_music_count_deleted(play_id INTEGER PRIMARY KEY,track_id TEXT NOT NULL,at INTEGER NOT NULL);
CREATE TRIGGER apple_count_play_insert AFTER INSERT ON plays WHEN NEW.track_id IS NOT NULL BEGIN
 INSERT INTO apple_music_count_revision(track_id,revision) VALUES(NEW.track_id,1)
 ON CONFLICT(track_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER apple_count_play_update AFTER UPDATE ON plays WHEN NEW.track_id IS NOT NULL BEGIN
 INSERT INTO apple_music_count_revision(track_id,revision) VALUES(NEW.track_id,1)
 ON CONFLICT(track_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER apple_count_play_delete AFTER DELETE ON plays WHEN OLD.track_id IS NOT NULL BEGIN
 INSERT INTO apple_music_count_revision(track_id,revision) VALUES(OLD.track_id,1)
 ON CONFLICT(track_id) DO UPDATE SET revision=revision+1;

END;
CREATE TRIGGER apple_count_window_insert AFTER INSERT ON apple_music_count_windows BEGIN
 INSERT INTO apple_music_count_revision(track_id,revision) VALUES(NEW.track_id,1)
 ON CONFLICT(track_id) DO UPDATE SET revision=revision+1;
END;

DROP TRIGGER apple_music_capture_dedupe;
DROP TRIGGER apple_music_native_arrival;
CREATE TRIGGER apple_music_capture_dedupe BEFORE INSERT ON plays
WHEN COALESCE(NEW.native_event_id,'') NOT LIKE 'apple-music:count:%' AND NEW.native_event_id LIKE 'apple-music:%' AND NEW.track_id IS NOT NULL
BEGIN
 INSERT OR IGNORE INTO apple_music_capture_aliases(event_id,play_id)
 SELECT NEW.native_event_id,MIN(id) FROM plays
 WHERE source='native' AND COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id=NEW.track_id AND ABS(completed_at-NEW.completed_at)<=2
 HAVING COUNT(*)=1;
 UPDATE plays SET apple_music_event_id=COALESCE(apple_music_event_id,NEW.native_event_id)
 WHERE id=(SELECT play_id FROM apple_music_capture_aliases WHERE event_id=NEW.native_event_id)
 AND native_event_id NOT LIKE 'apple-music:%';
 SELECT RAISE(IGNORE) WHERE EXISTS(SELECT 1 FROM apple_music_capture_aliases WHERE event_id=NEW.native_event_id);
END;
CREATE TRIGGER apple_music_native_arrival BEFORE INSERT ON plays
WHEN NEW.source='native' AND NEW.native_event_id NOT LIKE 'apple-music:%' AND NEW.track_id IS NOT NULL
 AND (SELECT COUNT(*) FROM plays WHERE source='native' AND COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id=NEW.track_id
      AND native_event_id LIKE 'apple-music:%' AND ABS(completed_at-NEW.completed_at)<=2)=1
BEGIN
 UPDATE plays SET apple_music_event_id=native_event_id,native_event_id=NEW.native_event_id,
   native_device=NEW.native_device,native_started_at=NEW.native_started_at,completed_at=NEW.completed_at,
   played_at=NEW.played_at,play_date=NEW.play_date,hour=NEW.hour,minute=NEW.minute,
   start_reason=NEW.start_reason,start_intent_id=NEW.start_intent_id,source_position=NEW.source_position
 WHERE source='native' AND COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id=NEW.track_id AND native_event_id LIKE 'apple-music:%'
 AND ABS(completed_at-NEW.completed_at)<=2;
 SELECT RAISE(IGNORE);
END;

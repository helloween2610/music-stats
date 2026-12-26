-- INSERT OR REPLACE does not run DELETE triggers while recursive_triggers is
-- disabled (the D1/SQLite default). The original AFTER INSERT counters could
-- therefore grow when an existing row was replaced. Count only genuinely new
-- primary keys in BEFORE INSERT triggers, then repair the materialized counts.

DROP TRIGGER IF EXISTS local_sync_manifest_tracks_insert;
DROP TRIGGER IF EXISTS local_sync_manifest_plays_insert;
DROP TRIGGER IF EXISTS local_sync_manifest_aliases_insert;
DROP TRIGGER IF EXISTS local_sync_manifest_rank_snapshots_insert;
DROP TRIGGER IF EXISTS local_sync_manifest_board_periods_insert;
DROP TRIGGER IF EXISTS local_sync_manifest_board_insert;
DROP TRIGGER IF EXISTS local_sync_manifest_settings_insert;
DROP TRIGGER IF EXISTS local_sync_manifest_notifications_insert;

CREATE TRIGGER local_sync_manifest_tracks_insert BEFORE INSERT ON tracks
WHEN NOT EXISTS (SELECT 1 FROM tracks WHERE id=NEW.id) BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='tracks';
END;

CREATE TRIGGER local_sync_manifest_plays_insert BEFORE INSERT ON plays
WHEN NOT EXISTS (SELECT 1 FROM plays WHERE id=NEW.id) BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='plays';
END;

CREATE TRIGGER local_sync_manifest_aliases_insert BEFORE INSERT ON aliases
WHEN NOT EXISTS (
  SELECT 1 FROM aliases
  WHERE key_artist=NEW.key_artist AND key_title=NEW.key_title AND key_album=NEW.key_album
) BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='aliases';
END;

CREATE TRIGGER local_sync_manifest_rank_snapshots_insert BEFORE INSERT ON rank_snapshots
WHEN NOT EXISTS (
  SELECT 1 FROM rank_snapshots
  WHERE kind=NEW.kind AND period=NEW.period AND rank=NEW.rank AND source=NEW.source
) BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='rank_snapshots';
END;

CREATE TRIGGER local_sync_manifest_board_periods_insert BEFORE INSERT ON board_periods
WHEN NOT EXISTS (SELECT 1 FROM board_periods WHERE period=NEW.period) BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='board_periods';
END;

CREATE TRIGGER local_sync_manifest_board_insert BEFORE INSERT ON board
WHEN NOT EXISTS (
  SELECT 1 FROM board
  WHERE period=NEW.period AND slot=NEW.slot AND pos=NEW.pos AND entity=NEW.entity
) BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='board';
END;

CREATE TRIGGER local_sync_manifest_settings_insert BEFORE INSERT ON settings
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE key=NEW.key) BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='settings';
END;

CREATE TRIGGER local_sync_manifest_notifications_insert BEFORE INSERT ON notification_events
WHEN NOT EXISTS (SELECT 1 FROM notification_events WHERE id=NEW.id) BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='notification_events';
END;

UPDATE local_sync_manifest_counts SET row_count=(SELECT COUNT(*) FROM tracks) WHERE entity='tracks';
UPDATE local_sync_manifest_counts SET row_count=(SELECT COUNT(*) FROM plays) WHERE entity='plays';
UPDATE local_sync_manifest_counts SET row_count=(SELECT COUNT(*) FROM aliases) WHERE entity='aliases';
UPDATE local_sync_manifest_counts SET row_count=(SELECT COUNT(*) FROM rank_snapshots) WHERE entity='rank_snapshots';
UPDATE local_sync_manifest_counts SET row_count=(SELECT COUNT(*) FROM board_periods) WHERE entity='board_periods';
UPDATE local_sync_manifest_counts SET row_count=(SELECT COUNT(*) FROM board) WHERE entity='board';
UPDATE local_sync_manifest_counts SET row_count=(SELECT COUNT(*) FROM settings) WHERE entity='settings';
UPDATE local_sync_manifest_counts SET row_count=(SELECT COUNT(*) FROM notification_events) WHERE entity='notification_events';

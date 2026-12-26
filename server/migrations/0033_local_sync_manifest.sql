-- Keep the local-sync manifest O(1). COUNT(*) over the full mirror made every
-- foreground/focus check read the complete tracks + plays dataset.
CREATE TABLE local_sync_manifest_counts (
  entity     TEXT PRIMARY KEY NOT NULL,
  row_count  INTEGER NOT NULL CHECK (row_count >= 0)
);

INSERT INTO local_sync_manifest_counts(entity,row_count) VALUES
  ('tracks',(SELECT COUNT(*) FROM tracks)),
  ('plays',(SELECT COUNT(*) FROM plays)),
  ('aliases',(SELECT COUNT(*) FROM aliases)),
  ('rank_snapshots',(SELECT COUNT(*) FROM rank_snapshots)),
  ('board_periods',(SELECT COUNT(*) FROM board_periods)),
  ('board',(SELECT COUNT(*) FROM board)),
  ('settings',(SELECT COUNT(*) FROM settings)),
  ('notification_events',(SELECT COUNT(*) FROM notification_events));

CREATE TABLE local_sync_manifest_state (
  id      INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  cursor  INTEGER NOT NULL
);
INSERT INTO local_sync_manifest_state(id,cursor)
VALUES (1,(SELECT COALESCE(MAX(seq),0) FROM local_sync_changes));

CREATE TRIGGER local_sync_manifest_cursor AFTER INSERT ON local_sync_changes BEGIN
  UPDATE local_sync_manifest_state SET cursor=NEW.seq WHERE id=1;
END;

CREATE TRIGGER local_sync_manifest_tracks_insert AFTER INSERT ON tracks BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='tracks';
END;
CREATE TRIGGER local_sync_manifest_tracks_delete AFTER DELETE ON tracks BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count-1 WHERE entity='tracks';
END;
CREATE TRIGGER local_sync_manifest_plays_insert AFTER INSERT ON plays BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='plays';
END;
CREATE TRIGGER local_sync_manifest_plays_delete AFTER DELETE ON plays BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count-1 WHERE entity='plays';
END;
CREATE TRIGGER local_sync_manifest_aliases_insert AFTER INSERT ON aliases BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='aliases';
END;
CREATE TRIGGER local_sync_manifest_aliases_delete AFTER DELETE ON aliases BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count-1 WHERE entity='aliases';
END;
CREATE TRIGGER local_sync_manifest_rank_snapshots_insert AFTER INSERT ON rank_snapshots BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='rank_snapshots';
END;
CREATE TRIGGER local_sync_manifest_rank_snapshots_delete AFTER DELETE ON rank_snapshots BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count-1 WHERE entity='rank_snapshots';
END;
CREATE TRIGGER local_sync_manifest_board_periods_insert AFTER INSERT ON board_periods BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='board_periods';
END;
CREATE TRIGGER local_sync_manifest_board_periods_delete AFTER DELETE ON board_periods BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count-1 WHERE entity='board_periods';
END;
CREATE TRIGGER local_sync_manifest_board_insert AFTER INSERT ON board BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='board';
END;
CREATE TRIGGER local_sync_manifest_board_delete AFTER DELETE ON board BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count-1 WHERE entity='board';
END;
CREATE TRIGGER local_sync_manifest_settings_insert AFTER INSERT ON settings BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='settings';
END;
CREATE TRIGGER local_sync_manifest_settings_delete AFTER DELETE ON settings BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count-1 WHERE entity='settings';
END;
CREATE TRIGGER local_sync_manifest_notifications_insert AFTER INSERT ON notification_events BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='notification_events';
END;
CREATE TRIGGER local_sync_manifest_notifications_delete AFTER DELETE ON notification_events BEGIN
  UPDATE local_sync_manifest_counts SET row_count=row_count-1 WHERE entity='notification_events';
END;

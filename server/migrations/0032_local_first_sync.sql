-- Durable change feed for the native SQLite mirrors. The production tables
-- remain canonical during rollout; devices take a full snapshot once and then
-- consume this append-only feed. Derived caches and telemetry are deliberately
-- excluded.
CREATE TABLE local_sync_changes (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  entity      TEXT NOT NULL,
  entity_key  TEXT NOT NULL,
  operation   TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
  changed_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX local_sync_changes_entity ON local_sync_changes(entity, seq);

CREATE TRIGGER local_sync_tracks_insert AFTER INSERT ON tracks BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('tracks',NEW.id,'upsert');
END;
CREATE TRIGGER local_sync_tracks_update AFTER UPDATE ON tracks BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('tracks',NEW.id,'upsert');
END;
CREATE TRIGGER local_sync_tracks_delete AFTER DELETE ON tracks BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('tracks',OLD.id,'delete');
END;

CREATE TRIGGER local_sync_plays_insert AFTER INSERT ON plays BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('plays',CAST(NEW.id AS TEXT),'upsert');
END;
CREATE TRIGGER local_sync_plays_update AFTER UPDATE ON plays BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('plays',CAST(NEW.id AS TEXT),'upsert');
END;
CREATE TRIGGER local_sync_plays_delete AFTER DELETE ON plays BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('plays',CAST(OLD.id AS TEXT),'delete');
END;

CREATE TRIGGER local_sync_aliases_insert AFTER INSERT ON aliases BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('aliases',json_array(NEW.key_artist,NEW.key_title,NEW.key_album),'upsert');
END;
CREATE TRIGGER local_sync_aliases_update AFTER UPDATE ON aliases BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('aliases',json_array(OLD.key_artist,OLD.key_title,OLD.key_album),'delete');
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('aliases',json_array(NEW.key_artist,NEW.key_title,NEW.key_album),'upsert');
END;
CREATE TRIGGER local_sync_aliases_delete AFTER DELETE ON aliases BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('aliases',json_array(OLD.key_artist,OLD.key_title,OLD.key_album),'delete');
END;

CREATE TRIGGER local_sync_rank_snapshots_insert AFTER INSERT ON rank_snapshots BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('rank_snapshots',json_array(NEW.kind,NEW.period,NEW.rank,NEW.source),'upsert');
END;
CREATE TRIGGER local_sync_rank_snapshots_update AFTER UPDATE ON rank_snapshots BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('rank_snapshots',json_array(OLD.kind,OLD.period,OLD.rank,OLD.source),'delete');
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('rank_snapshots',json_array(NEW.kind,NEW.period,NEW.rank,NEW.source),'upsert');
END;
CREATE TRIGGER local_sync_rank_snapshots_delete AFTER DELETE ON rank_snapshots BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('rank_snapshots',json_array(OLD.kind,OLD.period,OLD.rank,OLD.source),'delete');
END;

CREATE TRIGGER local_sync_board_periods_insert AFTER INSERT ON board_periods BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('board_periods',NEW.period,'upsert');
END;
CREATE TRIGGER local_sync_board_periods_update AFTER UPDATE ON board_periods BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('board_periods',OLD.period,'delete');
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('board_periods',NEW.period,'upsert');
END;
CREATE TRIGGER local_sync_board_periods_delete AFTER DELETE ON board_periods BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('board_periods',OLD.period,'delete');
END;

CREATE TRIGGER local_sync_board_insert AFTER INSERT ON board BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('board',json_array(NEW.period,NEW.slot,NEW.pos,NEW.entity),'upsert');
END;
CREATE TRIGGER local_sync_board_update AFTER UPDATE ON board BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('board',json_array(OLD.period,OLD.slot,OLD.pos,OLD.entity),'delete');
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('board',json_array(NEW.period,NEW.slot,NEW.pos,NEW.entity),'upsert');
END;
CREATE TRIGGER local_sync_board_delete AFTER DELETE ON board BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation)
  VALUES ('board',json_array(OLD.period,OLD.slot,OLD.pos,OLD.entity),'delete');
END;

CREATE TRIGGER local_sync_settings_insert AFTER INSERT ON settings BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('settings',NEW.key,'upsert');
END;
CREATE TRIGGER local_sync_settings_update AFTER UPDATE ON settings WHEN OLD.value IS NOT NEW.value BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('settings',NEW.key,'upsert');
END;
CREATE TRIGGER local_sync_settings_delete AFTER DELETE ON settings BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('settings',OLD.key,'delete');
END;

CREATE TRIGGER local_sync_notifications_insert AFTER INSERT ON notification_events BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('notification_events',NEW.id,'upsert');
END;
CREATE TRIGGER local_sync_notifications_update AFTER UPDATE ON notification_events BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('notification_events',NEW.id,'upsert');
END;
CREATE TRIGGER local_sync_notifications_delete AFTER DELETE ON notification_events BEGIN
  INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES ('notification_events',OLD.id,'delete');
END;

INSERT OR REPLACE INTO settings(key,value) VALUES ('local_sync_schema_version','1');

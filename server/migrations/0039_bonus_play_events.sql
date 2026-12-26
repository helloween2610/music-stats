-- Auditable fractional bonus-play awards. Canonical plays remain raw listening
-- events; every award is deterministic, revocable and locally syncable.
-- Start evidence is snapshotted on the canonical play. It must never be
-- reconstructed from mutable track metadata: only an explicit user-selected
-- queue action can earn intentional_start.
ALTER TABLE plays ADD COLUMN start_reason TEXT
  CHECK(start_reason IS NULL OR start_reason IN ('selected_play','selected_play_from_here','queue_tail','external'));
ALTER TABLE plays ADD COLUMN start_intent_id TEXT;
ALTER TABLE plays ADD COLUMN source_position INTEGER CHECK(source_position IS NULL OR source_position>=0);
ALTER TABLE plays ADD COLUMN bonus_play_key TEXT;

CREATE TABLE bonus_rule_settings (
  rule_type TEXT PRIMARY KEY CHECK(rule_type IN ('intentional_start','consecutive_replay','daily_loyalty','discovery_streak')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  config_json TEXT NOT NULL DEFAULT '{}',
  config_version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO bonus_rule_settings(rule_type) VALUES
 ('intentional_start'),('consecutive_replay'),('daily_loyalty'),('discovery_streak');

CREATE TABLE bonus_rule_epochs (
  epoch_id TEXT PRIMARY KEY,
  rule_type TEXT NOT NULL REFERENCES bonus_rule_settings(rule_type),
  enabled_from INTEGER NOT NULL,
  disabled_at INTEGER,
  config_json TEXT NOT NULL,
  config_version INTEGER NOT NULL,
  CHECK(disabled_at IS NULL OR disabled_at>=enabled_from)
);
CREATE INDEX bonus_rule_epochs_window ON bonus_rule_epochs(rule_type,enabled_from,disabled_at);

CREATE TABLE bonus_events (
  event_id TEXT PRIMARY KEY,
  rule_type TEXT NOT NULL REFERENCES bonus_rule_settings(rule_type),
  epoch_id TEXT NOT NULL REFERENCES bonus_rule_epochs(epoch_id),
  award_key TEXT NOT NULL,
  track_id TEXT NOT NULL REFERENCES tracks(id),
  award_completed_at INTEGER NOT NULL,
  award_local_date TEXT NOT NULL,
  bonus_milli_plays INTEGER NOT NULL CHECK(bonus_milli_plays>0),
  bonus_duration_ms INTEGER NOT NULL CHECK(bonus_duration_ms>=0),
  evidence_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT,
  revoke_reason TEXT,
  UNIQUE(rule_type,epoch_id,award_key)
);
CREATE INDEX bonus_events_track_time ON bonus_events(track_id,award_completed_at);
CREATE INDEX bonus_events_rule_day ON bonus_events(rule_type,award_local_date);
CREATE INDEX bonus_events_active ON bonus_events(award_local_date,track_id) WHERE revoked_at IS NULL;

CREATE TABLE bonus_event_triggers (
  bonus_event_id TEXT NOT NULL REFERENCES bonus_events(event_id),
  trigger_role TEXT NOT NULL,
  trigger_key TEXT NOT NULL,
  play_id INTEGER REFERENCES plays(id) ON DELETE SET NULL,
  ordinal INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(bonus_event_id,trigger_role,trigger_key)
);
CREATE INDEX bonus_event_triggers_play ON bonus_event_triggers(play_id);
CREATE INDEX bonus_event_triggers_key ON bonus_event_triggers(trigger_key);

CREATE TABLE bonus_award_tombstones (
  event_id TEXT PRIMARY KEY,
  rule_type TEXT NOT NULL,
  award_key TEXT NOT NULL,
  revoked_at TEXT NOT NULL DEFAULT (datetime('now')),
  reason TEXT NOT NULL
);

CREATE TABLE bonus_commands (
  command_id TEXT PRIMARY KEY,
  command_type TEXT NOT NULL CHECK(command_type IN ('setting','revoke')),
  payload_hash TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One contribution contract for every ranking family. Raw rows are exactly
-- 1000 milli-plays; active awards are included only while their type is on.
CREATE VIEW effective_play_contributions AS
SELECT 'raw:'||p.id contribution_id,p.track_id,p.play_date,p.played_at completed_at,
       1000 raw_milli_plays,0 bonus_milli_plays,
       COALESCE(t.duration_s,0)*1000 duration_ms,'raw' contribution_type
FROM plays p JOIN tracks t ON t.id=p.track_id
UNION ALL
SELECT 'bonus:'||b.event_id,b.track_id,b.award_local_date,b.award_completed_at,
       0,b.bonus_milli_plays,b.bonus_duration_ms,b.rule_type
FROM bonus_events b JOIN bonus_rule_settings r ON r.rule_type=b.rule_type
WHERE b.revoked_at IS NULL AND r.enabled=1;

-- Row-shaped companion for ranking SQL that needs play metadata/exclusions.
-- `play_milli` is the only count unit; consumers must SUM it, never COUNT
-- these rows. Legacy Recent/history endpoints continue to read `plays`.
CREATE VIEW effective_plays AS
SELECT CAST(p.id AS TEXT) id,p.source,p.played_at,p.play_date,p.hour,p.minute,
 p.title,p.artist,p.album,p.track_id,p.lark_record,p.dd_sort,p.not_in_library,
 p.lastfm_uts,p.match_tried,p.native_event_id,p.completed_at,p.native_device,
 p.reconciliation_reviewed_at,p.native_started_at,p.start_reason,p.start_intent_id,p.source_position,
 1000 play_milli,0 audit_bonus_milli,COALESCE(t.duration_s,0)*1000 contribution_duration_ms,0 audit_bonus_duration_ms
FROM plays p LEFT JOIN tracks t ON t.id=p.track_id
UNION ALL
SELECT 'bonus:'||b.event_id,'bonus',b.award_completed_at,b.award_local_date,
 CAST(strftime('%H',b.award_completed_at,'unixepoch','+7 hours') AS INTEGER),
 CAST(strftime('%M',b.award_completed_at,'unixepoch','+7 hours') AS INTEGER),
 t.title,COALESCE(t.album_artist,t.artist),t.album,b.track_id,NULL,NULL,0,NULL,0,
 NULL,b.award_completed_at,'bonus',NULL,NULL,NULL,NULL,NULL,
 CASE WHEN r.enabled=1 THEN b.bonus_milli_plays ELSE 0 END,b.bonus_milli_plays,
 CASE WHEN r.enabled=1 THEN b.bonus_duration_ms ELSE 0 END,b.bonus_duration_ms
FROM bonus_events b
JOIN bonus_rule_settings r ON r.rule_type=b.rule_type
JOIN tracks t ON t.id=b.track_id
WHERE b.revoked_at IS NULL;

INSERT INTO cache_revisions(domain,period,revision) VALUES
 ('bonus','*',0),('bonus-rules','*',0);

CREATE TRIGGER cache_bonus_insert AFTER INSERT ON bonus_events BEGIN
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-month',substr(NEW.award_local_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-day',NEW.award_local_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_bonus_update AFTER UPDATE ON bonus_events WHEN
 OLD.revoked_at IS NOT NEW.revoked_at OR OLD.track_id IS NOT NEW.track_id OR
 OLD.award_local_date IS NOT NEW.award_local_date OR OLD.bonus_milli_plays IS NOT NEW.bonus_milli_plays OR
 OLD.bonus_duration_ms IS NOT NEW.bonus_duration_ms BEGIN
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-month',substr(OLD.award_local_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-day',OLD.award_local_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-month',substr(NEW.award_local_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-day',NEW.award_local_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_bonus_delete AFTER DELETE ON bonus_events BEGIN
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-month',substr(OLD.award_local_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-day',OLD.award_local_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_bonus_rule_update AFTER UPDATE ON bonus_rule_settings WHEN
 OLD.enabled IS NOT NEW.enabled OR OLD.config_json IS NOT NEW.config_json OR OLD.config_version IS NOT NEW.config_version BEGIN
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;

-- A deleted canonical trigger permanently revokes its awards. Reconciliation
-- must relink the Last.fm trigger to the kept native row before deleting it.
CREATE TRIGGER bonus_trigger_play_delete BEFORE DELETE ON plays BEGIN
 INSERT OR IGNORE INTO bonus_award_tombstones(event_id,rule_type,award_key,reason)
 SELECT b.event_id,b.rule_type,b.award_key,'trigger_deleted'
 FROM bonus_events b JOIN bonus_event_triggers t ON t.bonus_event_id=b.event_id
 WHERE t.play_id=OLD.id;
 UPDATE bonus_events SET revoked_at=COALESCE(revoked_at,datetime('now')),
   revoke_reason=COALESCE(revoke_reason,'trigger_deleted')
 WHERE event_id IN (SELECT bonus_event_id FROM bonus_event_triggers WHERE play_id=OLD.id);
END;

-- Schema-v2 local mirrors receive resolved awards and rule state. Evidence,
-- epochs and tombstones remain server-internal.
INSERT INTO local_sync_manifest_counts(entity,row_count) VALUES
 ('bonus_events',0),('bonus_rule_settings',4);
CREATE TRIGGER local_sync_bonus_insert AFTER INSERT ON bonus_events BEGIN
 INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES('bonus_events',NEW.event_id,'upsert');
 UPDATE local_sync_manifest_counts SET row_count=row_count+1 WHERE entity='bonus_events';
END;
CREATE TRIGGER local_sync_bonus_update AFTER UPDATE ON bonus_events BEGIN
 INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES('bonus_events',NEW.event_id,'upsert');
END;
CREATE TRIGGER local_sync_bonus_delete AFTER DELETE ON bonus_events BEGIN
 INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES('bonus_events',OLD.event_id,'delete');
 UPDATE local_sync_manifest_counts SET row_count=row_count-1 WHERE entity='bonus_events';
END;
CREATE TRIGGER local_sync_bonus_rules_update AFTER UPDATE ON bonus_rule_settings BEGIN
 INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES('bonus_rule_settings',NEW.rule_type,'upsert');
END;


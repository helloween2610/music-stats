-- Add B02 (track_rediscovery) and B03 (sustained_loyalty) rules, disabled by default
-- with no initial epoch so historical plays are untouched until explicitly enabled.
PRAGMA defer_foreign_keys = ON;
DROP VIEW effective_plays;
DROP VIEW effective_play_contributions;
CREATE TABLE bonus_rule_settings_new (
 rule_type TEXT PRIMARY KEY CHECK(rule_type IN (
   'intentional_start','consecutive_replay','daily_replay','daily_loyalty',
   'discovery_streak','era_journey','track_rediscovery','sustained_loyalty'
 )),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 config_json TEXT NOT NULL DEFAULT '{}',
 config_version INTEGER NOT NULL DEFAULT 1,
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO bonus_rule_settings_new SELECT * FROM bonus_rule_settings;
DROP TABLE bonus_rule_settings;
ALTER TABLE bonus_rule_settings_new RENAME TO bonus_rule_settings;
INSERT OR IGNORE INTO bonus_rule_settings(rule_type, enabled) VALUES('track_rediscovery', 0);
INSERT OR IGNORE INTO bonus_rule_settings(rule_type, enabled) VALUES('sustained_loyalty', 0);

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

CREATE TRIGGER cache_bonus_rule_update AFTER UPDATE ON bonus_rule_settings WHEN
 OLD.enabled IS NOT NEW.enabled OR OLD.config_json IS NOT NEW.config_json OR OLD.config_version IS NOT NEW.config_version BEGIN
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;

CREATE TRIGGER local_sync_bonus_rules_update AFTER UPDATE ON bonus_rule_settings BEGIN
 INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES('bonus_rule_settings',NEW.rule_type,'upsert');
END;

UPDATE local_sync_manifest_counts SET row_count=(SELECT COUNT(*) FROM bonus_rule_settings) WHERE entity='bonus_rule_settings';
INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES('bonus_rule_settings','track_rediscovery','upsert');
INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES('bonus_rule_settings','sustained_loyalty','upsert');
PRAGMA defer_foreign_keys = OFF;

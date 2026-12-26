-- Keep the most recent unambiguous name for each device-local Apple Music ID.
-- Retain it when a playlist temporarily disappears from a device projection.
CREATE TABLE playlist_cover_roster_names (
  device_id TEXT NOT NULL,
  local_id TEXT NOT NULL,
  name_key TEXT NOT NULL,
  playlist_name TEXT NOT NULL,
  PRIMARY KEY (device_id, local_id)
) WITHOUT ROWID;

CREATE VIEW playlist_cover_roster_input AS
SELECT p.device_id, j.value ->> '$.localId' AS local_id,
       j.value ->> '$.nameKey' AS name_key, j.value ->> '$.name' AS playlist_name,
       count(*) OVER (PARTITION BY p.device_id, j.value ->> '$.nameKey') AS name_count
FROM playlist_rank_device_projections p, json_each(p.payload_json) j;

INSERT INTO playlist_cover_roster_names
SELECT device_id, local_id, CASE WHEN name_count=1 THEN name_key ELSE '' END, playlist_name
FROM playlist_cover_roster_input;

CREATE TRIGGER playlist_cover_follow_rename AFTER UPDATE ON playlist_cover_roster_names
WHEN OLD.name_key <> NEW.name_key AND OLD.name_key <> '' AND NEW.name_key <> ''
BEGIN
  UPDATE playlist_custom_covers
  SET playlist_key=NEW.name_key, playlist_name=NEW.playlist_name,
      updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE playlist_key=OLD.name_key
    AND NOT EXISTS (SELECT 1 FROM playlist_custom_covers WHERE playlist_key=NEW.name_key)
    AND NOT EXISTS (SELECT 1 FROM playlist_cover_roster_input
                    WHERE device_id=NEW.device_id AND name_key=OLD.name_key);
END;

CREATE TRIGGER playlist_cover_seed_device AFTER INSERT ON playlist_rank_device_projections
BEGIN
  INSERT INTO playlist_cover_roster_names
  SELECT device_id, local_id, CASE WHEN name_count=1 THEN name_key ELSE '' END, playlist_name
  FROM playlist_cover_roster_input WHERE device_id=NEW.device_id
  ON CONFLICT(device_id,local_id) DO NOTHING;
END;

CREATE TRIGGER playlist_cover_refresh_device AFTER UPDATE OF payload_json ON playlist_rank_device_projections
WHEN OLD.payload_json <> NEW.payload_json
BEGIN
  INSERT INTO playlist_cover_roster_names
  SELECT device_id, local_id, CASE WHEN name_count=1 THEN name_key ELSE '' END, playlist_name
  FROM playlist_cover_roster_input WHERE device_id=NEW.device_id
  ON CONFLICT(device_id,local_id) DO UPDATE SET name_key=excluded.name_key, playlist_name=excluded.playlist_name
    WHERE name_key<>excluded.name_key OR playlist_name<>excluded.playlist_name;
END;

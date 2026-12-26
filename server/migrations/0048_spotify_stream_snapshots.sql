-- Community streams are independent of personal plays and bonus ledgers.
CREATE TABLE IF NOT EXISTS spotify_stream_snapshots (
 identity TEXT PRIMARY KEY,
 artist TEXT NOT NULL,
 album TEXT NOT NULL,
 title TEXT NOT NULL,
 track_id TEXT,
 apple_catalog_id TEXT,
 musicbrainz_recording_id TEXT NOT NULL,
 isrc TEXT NOT NULL,
 spotify_track_id TEXT NOT NULL,
 streams INTEGER NOT NULL CHECK(streams >= 0),
 updated_at TEXT NOT NULL,
 body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS spotify_stream_album ON spotify_stream_snapshots(artist,album);

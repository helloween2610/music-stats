-- Composite covering indexes to eliminate full-table scans on streak, library, and native-play twin lookups.
CREATE INDEX IF NOT EXISTS plays_track_date ON plays(track_id, play_date) WHERE track_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS plays_source_completed ON plays(source, completed_at) WHERE completed_at IS NOT NULL;

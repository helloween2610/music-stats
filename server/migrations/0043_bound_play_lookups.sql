CREATE INDEX IF NOT EXISTS plays_recent_identity_time
  ON plays(source, lower(trim(artist)), lower(trim(title)), played_at);

CREATE INDEX IF NOT EXISTS plays_recent_lastfm_identity_time
  ON plays(lower(trim(artist)), lower(trim(title)), COALESCE(lastfm_uts, played_at))
  WHERE source = 'lastfm';

CREATE INDEX IF NOT EXISTS plays_bonus_completion_order
  ON plays(COALESCE(completed_at, played_at), id)
  WHERE track_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS plays_bonus_track_completion_order
  ON plays(track_id, COALESCE(completed_at, played_at), id)
  WHERE track_id IS NOT NULL;

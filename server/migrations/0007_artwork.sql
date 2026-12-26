-- Cover art and artist pictures (see src/artwork.ts). url '' = looked up, nothing found
-- (tried again after 30 days).
CREATE TABLE artwork (
  kind       TEXT NOT NULL CHECK (kind IN ('album', 'artist')),
  key        TEXT NOT NULL,                  -- album: album artist || char(31) || album; artist: name
  url        TEXT NOT NULL,
  source     TEXT,                           -- lastfm | deezer
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (kind, key)
);

-- Library: one row per track (replaces Lark "Song data" + "Song data+").
CREATE TABLE tracks (
  id              TEXT PRIMARY KEY,          -- Track ID, e.g. TR02447 (kept from Lark)
  apple_pid       TEXT UNIQUE,               -- Apple Music persistentID (filled by the iOS app)
  title           TEXT NOT NULL,
  artist          TEXT,
  album_artist    TEXT,
  album           TEXT,
  genre           TEXT,
  duration_s      INTEGER,
  year            INTEGER,
  date_added      TEXT,                      -- ISO local time (Asia/Ho_Chi_Minh)
  comments        TEXT,                      -- "Archive", "Stop rating", "Min"… drive exclusions
  apple_plays     INTEGER,
  apple_skips     INTEGER,
  my_rating       REAL,                      -- Apple rating 0–100 as exported
  last_played     TEXT,
  plays_to_12_2024 INTEGER NOT NULL DEFAULT 0, -- baseline play count frozen at Dec 2024
  artist_id       TEXT,                      -- ATxxxxx
  album_id        TEXT,                      -- ABxxxxx
  genre_id        TEXT,                      -- GExxxxx
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX tracks_album_artist ON tracks(album_artist);

-- One row per play (replaces "Song PC MM data+" / "Song PC WW data+").
CREATE TABLE plays (
  id          INTEGER PRIMARY KEY,
  source      TEXT NOT NULL CHECK (source IN ('lark', 'lastfm')),
  played_at   INTEGER,                       -- unix seconds; Lark rows: date + hh:mm, null if unknown
  play_date   TEXT NOT NULL,                 -- YYYY-MM-DD in Vietnam time
  hour        INTEGER,
  minute      INTEGER,
  title       TEXT NOT NULL,                 -- as scrobbled
  artist      TEXT NOT NULL,
  album       TEXT,
  track_id    TEXT REFERENCES tracks(id),
  lark_record INTEGER,                       -- Lark "Record ID" (needed for tie-break parity)
  dd_sort     INTEGER,                       -- Lark running number
  not_in_library INTEGER NOT NULL DEFAULT 0,
  lastfm_uts  INTEGER,
  UNIQUE (source, lastfm_uts, artist, title)
);
CREATE INDEX plays_date ON plays(play_date);
CREATE INDEX plays_track ON plays(track_id);

-- Manual and learned matches: scrobble name → library track.
CREATE TABLE aliases (
  key_artist TEXT NOT NULL,
  key_title  TEXT NOT NULL,
  key_album  TEXT NOT NULL DEFAULT '',
  track_id   TEXT NOT NULL REFERENCES tracks(id),
  origin     TEXT NOT NULL DEFAULT 'manual',  -- 'lark' (imported) | 'manual' | 'auto'
  PRIMARY KEY (key_artist, key_title, key_album)
);

-- Frozen historical rankings (Lark "R AT Song data+", Sync-files tables, Artists/Album Rank old).
CREATE TABLE rank_snapshots (
  kind      TEXT NOT NULL CHECK (kind IN ('song', 'artist', 'album', 'genre')),
  period    TEXT NOT NULL,                   -- e.g. T05/24
  rank      INTEGER NOT NULL,
  entity_id TEXT,                            -- track/artist/album id when known
  label     TEXT,                            -- title or name as stored in Lark
  source    TEXT NOT NULL,
  PRIMARY KEY (kind, period, rank, source)
);

CREATE TABLE sync_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Calculation rules and bug-parity switches (JSON values).
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

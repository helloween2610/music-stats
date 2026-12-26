CREATE TABLE notification_events (
  id          TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  type        TEXT NOT NULL,
  entity_kind TEXT,
  entity_id   TEXT,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  priority    TEXT NOT NULL CHECK (priority IN ('high', 'normal', 'digest')),
  route       TEXT,
  payload     TEXT NOT NULL DEFAULT '{}',
  event_at    TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  read_at     TEXT
);
CREATE INDEX notification_events_created ON notification_events(created_at DESC, id DESC);
CREATE INDEX notification_events_unread ON notification_events(read_at) WHERE read_at IS NULL;

CREATE TABLE notification_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);


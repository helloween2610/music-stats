CREATE TABLE discovery_cache (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX discovery_cache_expires ON discovery_cache(expires);

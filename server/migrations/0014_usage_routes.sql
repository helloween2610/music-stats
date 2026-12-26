-- Per-route D1 usage telemetry for the Free-tier optimization plan.
-- route_key is normalized in src/usage.ts and deliberately excludes search text,
-- artist/title names, tokens, and exact historical dates.
CREATE TABLE usage_route_daily (
  day          TEXT NOT NULL,
  route_key    TEXT NOT NULL,
  cache_state  TEXT NOT NULL CHECK (cache_state IN ('hit', 'miss', 'bypass', 'error')),
  requests     INTEGER NOT NULL DEFAULT 0,
  rows_read    INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  max_rows_read INTEGER NOT NULL DEFAULT 0,
  errors       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, route_key, cache_state)
);

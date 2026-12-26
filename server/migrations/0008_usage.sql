-- D1 usage counted by the Worker itself (src/usage.ts), per UTC day like Cloudflare's free limits.
CREATE TABLE usage_daily (
  day          TEXT PRIMARY KEY,               -- UTC date
  rows_read    INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  requests     INTEGER NOT NULL DEFAULT 0,
  cron_runs    INTEGER NOT NULL DEFAULT 0
);

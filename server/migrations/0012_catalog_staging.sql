CREATE TABLE IF NOT EXISTS apple_catalog_staging (
  job_id TEXT NOT NULL,
  match_key TEXT NOT NULL,
  catalog_id TEXT,
  PRIMARY KEY(job_id,match_key)
);

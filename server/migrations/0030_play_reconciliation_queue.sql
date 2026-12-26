-- Start the manual reconciliation queue at deployment time. Historical plays
-- remain in statistics and /recent but do not flood the new review workflow.
INSERT OR IGNORE INTO sync_state(key, value, updated_at)
VALUES (
  'play_reconciliation_started_at',
  CAST(strftime('%s', 'now') AS TEXT),
  datetime('now')
);

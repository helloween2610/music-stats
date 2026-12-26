-- Mirror the one-time reconciliation queue boundary through the existing
-- settings snapshot/delta channel. Native clients need this value to produce
-- exactly the same pending queue without querying the server on navigation.
INSERT OR REPLACE INTO settings(key,value)
SELECT 'local_play_reconciliation_started_at', value
FROM sync_state WHERE key='play_reconciliation_started_at';

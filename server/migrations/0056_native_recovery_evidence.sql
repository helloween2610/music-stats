-- Keep rejected legacy recovery evidence without manufacturing a play.
CREATE TABLE native_recovery_evidence (
 event_id TEXT PRIMARY KEY NOT NULL,
 payload_json TEXT NOT NULL,
 reason TEXT NOT NULL,
 received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

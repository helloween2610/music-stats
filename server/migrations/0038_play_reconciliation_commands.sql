-- A reconciliation mutation can commit after the client has lost its HTTP
-- response.  Persist the acknowledgement with the mutation inputs so a retry
-- can return the same canonical result instead of reporting play_not_found.
CREATE TABLE play_reconciliation_commands (
  command_id TEXT PRIMARY KEY,
  action TEXT NOT NULL CHECK(action IN ('merge','delete','confirm')),
  play_ids_json TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX play_reconciliation_commands_created
  ON play_reconciliation_commands(created_at);

CREATE UNIQUE INDEX play_reconciliation_commands_inputs
  ON play_reconciliation_commands(action,play_ids_json);

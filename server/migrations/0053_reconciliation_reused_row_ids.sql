-- Numeric play IDs can be reused after deletion. Distinct commands on a new
-- row must not collide with an old action on that numeric ID. Command IDs
-- remain unique; lookup by inputs remains available for missing-row retries.
DROP INDEX play_reconciliation_commands_inputs;
CREATE INDEX play_reconciliation_commands_inputs ON play_reconciliation_commands(action,play_ids_json);

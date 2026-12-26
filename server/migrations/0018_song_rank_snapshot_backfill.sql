-- Insanity's Crescendo had listening activity before its first imported rank row.
-- These ranks are recomputed at the respective month ends from the preserved play log.
INSERT OR REPLACE INTO rank_snapshots (kind, period, rank, entity_id, label, source)
VALUES
  ('song', 'T07/25', 73, 'TR02785', 'Insanity''s Crescendo', 'manual_backfill'),
  ('song', 'T08/25', 46, 'TR02785', 'Insanity''s Crescendo', 'manual_backfill');

DELETE FROM api_cache;

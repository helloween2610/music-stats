-- Manual review is bookkeeping only. It must not change play statistics or
-- invalidate play-dependent caches.
ALTER TABLE plays ADD COLUMN reconciliation_reviewed_at TEXT;

CREATE INDEX plays_reconciliation_review
  ON plays(reconciliation_reviewed_at, played_at DESC)
  WHERE source IN ('native', 'lastfm');

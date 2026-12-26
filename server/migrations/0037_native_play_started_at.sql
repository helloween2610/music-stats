-- Preserve the native player's observed start separately from the canonical
-- completion timestamp used by Stats history. Last.fm timestamps represent
-- the play start, so reconciliation must compare against this value instead
-- of losing songs whose duration exceeds the 180-second match window.
ALTER TABLE plays ADD COLUMN native_started_at INTEGER;

CREATE INDEX plays_native_started_reconcile
  ON plays(source, native_started_at, lastfm_uts);

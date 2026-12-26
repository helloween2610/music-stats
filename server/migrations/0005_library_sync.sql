-- Library sync from the Apple Music export (iCloud Drive "Songdata.txt", pushed by sync/library_sync.py).
-- 0 when the track is no longer in the export. Stats still count it (Lark parity); only the library
-- screen uses this flag.
ALTER TABLE tracks ADD COLUMN in_library INTEGER NOT NULL DEFAULT 1;

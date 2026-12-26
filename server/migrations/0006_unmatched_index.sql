-- Unmatched Last.fm plays (Thư viện): count and group without scanning every play.
CREATE INDEX plays_unlinked ON plays (source, artist, title) WHERE track_id IS NULL;

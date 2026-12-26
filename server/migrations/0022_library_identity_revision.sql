-- Native player ID matching is independent of play counters and ratings.
INSERT OR IGNORE INTO cache_revisions(domain,period,revision) VALUES ('library-identity','*',1);
CREATE TRIGGER cache_library_identity_insert AFTER INSERT ON tracks BEGIN
  UPDATE cache_revisions SET revision=revision+1 WHERE domain='library-identity' AND period='*';
END;
CREATE TRIGGER cache_library_identity_delete AFTER DELETE ON tracks BEGIN
  UPDATE cache_revisions SET revision=revision+1 WHERE domain='library-identity' AND period='*';
END;
CREATE TRIGGER cache_library_identity_update AFTER UPDATE ON tracks WHEN
  OLD.id IS NOT NEW.id OR OLD.apple_pid IS NOT NEW.apple_pid OR
  OLD.title IS NOT NEW.title OR OLD.artist IS NOT NEW.artist OR OLD.album IS NOT NEW.album
BEGIN
  UPDATE cache_revisions SET revision=revision+1 WHERE domain='library-identity' AND period='*';
END;

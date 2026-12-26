-- Per-play sleep evidence uses the existing settings snapshot/delta transport.
-- No historical rows are labelled or reduced by this migration.
CREATE TRIGGER cache_sleep_insert AFTER INSERT ON settings WHEN NEW.key LIKE 'sleep-play:v1:%' BEGIN
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-rules','*',1)
 ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_sleep_update AFTER UPDATE ON settings
WHEN (NEW.key LIKE 'sleep-play:v1:%' OR OLD.key LIKE 'sleep-play:v1:%') AND OLD.value IS NOT NEW.value BEGIN
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-rules','*',1)
 ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_sleep_delete AFTER DELETE ON settings WHEN OLD.key LIKE 'sleep-play:v1:%' BEGIN
 INSERT INTO cache_revisions(domain,period,revision) VALUES('bonus-rules','*',1)
 ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
-- Prevent reused integer play IDs from inheriting an old sleep adjustment.
CREATE TRIGGER sleep_play_delete AFTER DELETE ON plays BEGIN
 DELETE FROM settings WHERE key='sleep-play:v1:'||OLD.id;
END;

-- Dependency generations only: no play totals or ranking aggregate data.
-- Triggers cover SQL imports, corrections, deletes and matching, including old/new dates.
CREATE TABLE cache_revisions (
  domain TEXT NOT NULL,
  period TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(domain, period)
);
CREATE TABLE dependency_cache (
  key TEXT PRIMARY KEY,
  revision TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER cache_plays_insert AFTER INSERT ON plays BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-month',substr(NEW.play_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-day',NEW.play_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_plays_delete AFTER DELETE ON plays BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-month',substr(OLD.play_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-day',OLD.play_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_plays_update AFTER UPDATE ON plays WHEN OLD.play_date IS NOT NEW.play_date OR OLD.track_id IS NOT NEW.track_id OR OLD.source IS NOT NEW.source OR OLD.played_at IS NOT NEW.played_at OR OLD.hour IS NOT NEW.hour OR OLD.minute IS NOT NEW.minute OR OLD.title IS NOT NEW.title OR OLD.artist IS NOT NEW.artist OR OLD.album IS NOT NEW.album OR OLD.lark_record IS NOT NEW.lark_record OR OLD.dd_sort IS NOT NEW.dd_sort OR OLD.not_in_library IS NOT NEW.not_in_library OR OLD.lastfm_uts IS NOT NEW.lastfm_uts BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-month',substr(OLD.play_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-day',OLD.play_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-month',substr(NEW.play_date,1,7),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('plays-day',NEW.play_date,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_rank_snapshots_insert AFTER INSERT ON rank_snapshots BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('snapshots','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_rank_snapshots_update AFTER UPDATE ON rank_snapshots BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('snapshots','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_rank_snapshots_delete AFTER DELETE ON rank_snapshots BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('snapshots','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_rules_insert AFTER INSERT ON settings WHEN NEW.key IN ('rules','r_all_artists') BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_rules_update AFTER UPDATE ON settings WHEN (OLD.key IN ('rules','r_all_artists') OR NEW.key IN ('rules','r_all_artists')) AND (OLD.key IS NOT NEW.key OR OLD.value IS NOT NEW.value) BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_rules_delete AFTER DELETE ON settings WHEN OLD.key IN ('rules','r_all_artists') BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_board_insert AFTER INSERT ON board BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board',COALESCE('*','unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-month',COALESCE(substr((SELECT to_date FROM board_periods WHERE period=NEW.period),1,7),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-day',COALESCE((SELECT to_date FROM board_periods WHERE period=NEW.period),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_board_update AFTER UPDATE ON board BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board',COALESCE('*','unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-month',COALESCE(substr((SELECT to_date FROM board_periods WHERE period=OLD.period),1,7),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-day',COALESCE((SELECT to_date FROM board_periods WHERE period=OLD.period),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-month',COALESCE(substr((SELECT to_date FROM board_periods WHERE period=NEW.period),1,7),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-day',COALESCE((SELECT to_date FROM board_periods WHERE period=NEW.period),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_board_delete AFTER DELETE ON board BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board',COALESCE('*','unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-month',COALESCE(substr((SELECT to_date FROM board_periods WHERE period=OLD.period),1,7),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-day',COALESCE((SELECT to_date FROM board_periods WHERE period=OLD.period),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_board_periods_insert AFTER INSERT ON board_periods BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board',COALESCE('*','unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-month',COALESCE(substr(NEW.to_date,1,7),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-day',COALESCE(NEW.to_date,'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_board_periods_update AFTER UPDATE ON board_periods BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board',COALESCE('*','unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-month',COALESCE(substr(OLD.to_date,1,7),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-day',COALESCE(OLD.to_date,'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-month',COALESCE(substr(NEW.to_date,1,7),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-day',COALESCE(NEW.to_date,'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER cache_board_periods_delete AFTER DELETE ON board_periods BEGIN
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board',COALESCE('*','unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-month',COALESCE(substr(OLD.to_date,1,7),'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
INSERT INTO cache_revisions(domain,period,revision) VALUES ('board-day',COALESCE(OLD.to_date,'unknown'),1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1;
END;

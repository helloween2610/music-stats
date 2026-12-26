-- Artwork responses are independent of new listening events.
INSERT OR IGNORE INTO settings (key,value) VALUES ('artwork_generation','1');
CREATE TRIGGER artwork_generation_insert AFTER INSERT ON artwork BEGIN
  UPDATE settings SET value=CAST(CAST(value AS INTEGER)+1 AS TEXT) WHERE key='artwork_generation';
END;
CREATE TRIGGER artwork_generation_update AFTER UPDATE ON artwork BEGIN
  UPDATE settings SET value=CAST(CAST(value AS INTEGER)+1 AS TEXT) WHERE key='artwork_generation';
END;
CREATE TRIGGER artwork_generation_delete AFTER DELETE ON artwork BEGIN
  UPDATE settings SET value=CAST(CAST(value AS INTEGER)+1 AS TEXT) WHERE key='artwork_generation';
END;

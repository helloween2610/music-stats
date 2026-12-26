CREATE TABLE library_generation (id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL);
INSERT INTO library_generation VALUES (1,1);
CREATE TRIGGER library_generation_insert AFTER INSERT ON tracks BEGIN UPDATE library_generation SET generation=generation+1 WHERE id=1; END;
CREATE TRIGGER library_generation_update AFTER UPDATE ON tracks BEGIN UPDATE library_generation SET generation=generation+1 WHERE id=1; END;
CREATE TRIGGER library_generation_delete AFTER DELETE ON tracks BEGIN UPDATE library_generation SET generation=generation+1 WHERE id=1; END;

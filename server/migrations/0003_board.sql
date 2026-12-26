-- Top 1–3 board per week / month / year (Lark "R ALL data+ (Hàng tuần)").
-- Periods up to Lark's last one are imported from Lark; later ones are computed by the server.
CREATE TABLE board_periods (
  period    TEXT PRIMARY KEY,                -- Lark label: "WW 22 25-31/5/26", "T05/26", "2025"
  kind      TEXT NOT NULL CHECK (kind IN ('ww', 'mm', 'yy')),
  from_date TEXT NOT NULL,
  to_date   TEXT NOT NULL,
  source    TEXT NOT NULL                    -- lark | computed
);

CREATE TABLE board (
  period TEXT NOT NULL REFERENCES board_periods (period),
  slot   TEXT NOT NULL CHECK (slot IN ('artist', 'song', 'album', 'pc50')),
  pos    INTEGER NOT NULL,                   -- 1..3 (pc50: 0)
  entity TEXT NOT NULL,                      -- artist name | track id | album artist || char(31) || album
  PRIMARY KEY (period, slot, pos, entity)
);
CREATE INDEX board_entity ON board (slot, entity);

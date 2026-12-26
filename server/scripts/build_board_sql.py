#!/usr/bin/env python3
"""Turn Lark's Top 1–3 board (R ALL data+, scripts/out/lark/v_r_all.ndjson) into scripts/out/board.sql.

Lark writes each cell as the names run together ("KalmahMONO") and later tests membership with
CONTAINTEXT, so a cell is resolved the same way here: every library artist / album whose name is
contained in the cell, and every track ID found in it.

Usage: python3 scripts/build_board_sql.py
"""
import datetime as dt
import json
import os
import re

from build_import_sql import OUT, inserts, rows, text

SEP = "\x1f"  # album entity = album artist + SEP + album, as in src/board.ts


def lark_lower(value):
    """Lark "Album (lower)": first letter upper case, the rest lower case."""
    return value[:1].upper() + value[1:].lower() if value else ""


def period_range(label):
    if m := re.fullmatch(r"T(\d\d)/(\d\d)", label):
        y, mo = 2000 + int(m[2]), int(m[1])
        end = (dt.date(y + mo // 12, mo % 12 + 1, 1) - dt.timedelta(days=1))
        return "mm", dt.date(y, mo, 1), end
    if re.fullmatch(r"20\d\d", label):
        return "yy", dt.date(int(label), 1, 1), dt.date(int(label), 12, 31)
    if m := re.fullmatch(r"WW \d\d \d+-(\d+)/(\d+)/(\d\d)", label):
        end = dt.date(2000 + int(m[3]), int(m[2]), int(m[1]))
        return "ww", end - dt.timedelta(days=6), end
    return None


def build():
    artists, albums = set(), {}
    for r in rows("song_data"):
        aa, album = text(r.get("Album Artist")), text(r.get("Album"))
        if aa:
            artists.add(aa)
        if aa and album:
            albums.setdefault(lark_lower(album), set()).add(aa + SEP + album)

    periods, entries = [], set()
    for r in rows("v_r_all"):
        label = text(r.get("MM_")) or ""
        rng = period_range(label)
        if not rng:
            continue
        kind, start, end = rng
        found = set()
        for pos in (1, 2, 3):
            cell = text(r.get(f"Artist: Top {pos}")) or ""
            found |= {("artist", pos, a) for a in artists if a in cell}
            cell = text(r.get(f"Song: Top {pos} (Track ID)")) or ""
            found |= {("song", pos, t) for t in re.findall(r"TR\d{5}", cell)}
            cell = text(r.get(f"Album: Top {pos}")) or ""
            found |= {("album", pos, e) for low, keys in albums.items() if low in cell for e in keys}
        cell = text(r.get("Artist: PC MM >50")) or ""
        found |= {("pc50", 0, a) for a in artists if a in cell}
        if not found:
            continue  # 2020–2023 and "20T" have no play log behind them
        periods.append([label, kind, start.isoformat(), end.isoformat(), "lark"])
        entries |= {(label, *e) for e in found}

    sql = ["DELETE FROM board WHERE period IN (SELECT period FROM board_periods WHERE source = 'lark');",
           "DELETE FROM board_periods WHERE source = 'lark';"]
    sql += inserts("board_periods", ["period", "kind", "from_date", "to_date", "source"], periods)
    sql += inserts("board", ["period", "slot", "pos", "entity"], sorted(entries))
    # The artists Lark scores against each other (R ALL Artist data, picked by hand).
    picked = [a for a in (text(r.get("Album Artist")) for r in rows("v_r_all_artist")) if a]
    sql += inserts("settings", ["key", "value"], [["r_all_artists", json.dumps(picked, ensure_ascii=False)]],
                   "INSERT OR REPLACE")
    path = os.path.join(OUT, "board.sql")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(sql) + "\n")
    print(f"{path}: {len(periods)} periods, {len(entries)} entries")


if __name__ == "__main__":
    build()

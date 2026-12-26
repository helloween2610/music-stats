#!/usr/bin/env python3
"""Turn the Lark export (scripts/out/lark/*.ndjson) into SQL for D1.

Writes two files to scripts/out/:
  import_local.sql   every Lark play (used to validate the engine against Lark)
  import_remote.sql  Lark plays before LASTFM_FROM only; later plays come from Last.fm

Usage: python3 scripts/build_import_sql.py
"""
import collections
import datetime as dt
import json
import os
import re
import unicodedata

HERE = os.path.dirname(__file__)
SRC = os.path.join(HERE, "out", "lark")
OUT = os.path.join(HERE, "out")
LASTFM_FROM = "2024-12-02"
VN = dt.timedelta(hours=7)
EPOCH = dt.datetime(1899, 12, 30)


def rows(name):
    with open(os.path.join(SRC, f"{name}.ndjson"), encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def serial_to_vn(value):
    """Lark date serials are UTC days since 1899-12-30; return Vietnam local datetime."""
    if value in (None, "", "0"):
        return None
    try:
        return EPOCH + dt.timedelta(days=float(value)) + VN
    except (TypeError, ValueError):
        return None


def iso_to_vn(value):
    if not value:
        return None
    return dt.datetime.fromisoformat(value).astimezone(dt.timezone(VN)).replace(tzinfo=None)


def num(value, cast=int):
    if value in (None, ""):
        return None
    try:
        return cast(float(value))
    except (TypeError, ValueError):
        return None


def text(value):
    if value is None:
        return None
    if isinstance(value, list):
        value = ", ".join(str(v) for v in value)
    value = str(value).strip()
    return value or None


def key(value):
    """Matching key: NFC, lowercase, single spaces. Must equal matchKey() in src/match.ts."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", value or "").strip().lower())


def sql(value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return repr(value)
    return "'" + str(value).replace("'", "''") + "'"


def inserts(table, columns, values, verb="INSERT"):
    out = []
    for i in range(0, len(values), 50):
        chunk = ",\n".join("(" + ", ".join(sql(v) for v in row) + ")" for row in values[i:i + 50])
        out.append(f"{verb} INTO {table} ({', '.join(columns)}) VALUES\n{chunk};")
    return out


def build():
    # Library -------------------------------------------------------------
    plus_by_no = {num(r.get("No.")): r for r in rows("song_data_plus")}
    tracks, track_ids = [], set()
    for r in rows("song_data"):
        tid = text(r.get("Track ID"))
        title = text(r.get("Title"))
        if not tid or not title:
            continue
        plus = plus_by_no.get(num(r.get("Track ID__")), {})
        # Date Added* fails when Song data+ has the same song twice; fall back to the day-only field.
        added = serial_to_vn(r.get("Date Added*")) or serial_to_vn(r.get("Date Added (day)"))
        last = serial_to_vn(r.get("Last Played*"))
        track_ids.add(tid)
        tracks.append([
            tid, title, text(r.get("Artist_")) or text(plus.get("Artist")), text(r.get("Album Artist")),
            text(r.get("Album")) or text(plus.get("Album")), text(r.get("Genre")), num(r.get("Duration (s)")),
            num(r.get("Year")), added.isoformat(timespec="minutes") if added else None, text(r.get("Comments")),
            num(r.get("Plays")), num(r.get("Skips")),
            # Song data "My Rating" is Apple's 0–100 already divided by 20; store the 0–100 value
            (num(r.get("My Rating"), float) * 20) if num(r.get("My Rating"), float) is not None else num(plus.get("My Rating"), float),
            last.isoformat(timespec="minutes") if last else None, num(r.get("Plays to 12/2024")) or 0,
            text(r.get("Artist ID")), text(r.get("Album ID")), text(r.get("Genre ID")),
        ])
        t = tracks[-1]
        t += [key(t[1]), key(t[2]), key(t[3]), key(t[4])]
    track_cols = ["id", "title", "artist", "album_artist", "album", "genre", "duration_s", "year", "date_added",
                  "comments", "apple_plays", "apple_skips", "my_rating", "last_played", "plays_to_12_2024",
                  "artist_id", "album_id", "genre_id",
                  "key_title", "key_artist", "key_album_artist", "key_album"]

    # Plays ----------------------------------------------------------------
    plays_all, plays_remote, aliases = [], [], {}
    for r in rows("plays_mm"):
        when = iso_to_vn(r.get("Date create_")) or serial_to_vn(r.get("Date create*"))
        if not when:
            continue
        day = when.date().isoformat()
        hour, minute = num(r.get("Time played (hour)")), num(r.get("Time Played (m)"))
        played_at = None
        if hour is not None:
            local = dt.datetime.combine(when.date(), dt.time(hour % 24, (minute or 0) % 60))
            played_at = int((local - VN).replace(tzinfo=dt.timezone.utc).timestamp())
        tid = text(r.get("Track ID"))
        tid = tid if tid in track_ids else None
        title, artist, album = text(r.get("Title")) or "", text(r.get("Artist")) or "", text(r.get("Album"))
        row = ["lark", played_at, day, hour, minute, title, artist, album, tid,
               num(r.get("Record ID")), num(r.get("DD Sort")), bool(r.get("Not In Library")), 1]
        plays_all.append(row)
        if day < LASTFM_FROM:
            plays_remote.append(row)
        if tid:
            aliases.setdefault((key(artist), key(title), key(album)), tid)
    play_cols = ["source", "played_at", "play_date", "hour", "minute", "title", "artist", "album", "track_id",
                 "lark_record", "dd_sort", "not_in_library", "match_tried"]

    # Historical rankings ----------------------------------------------------
    snaps = {}

    def snap(kind, period, rank, entity, label, source):
        if rank is None or not period:
            return
        snaps[(kind, period, rank, source)] = [kind, period, rank, entity, label, source]

    for r in rows("r_at_song"):
        snap("song", text(r.get("MM")), num(r.get("R AT")), text(r.get("Track ID")), text(r.get("Title")), "r_at_song")
    for m in ("05", "06", "07", "08", "09", "10", "11"):
        for r in rows(f"song_r_t{m}_2024"):
            ids = text(r.get("Track ID"))
            # Ranking is text like "T06/24:001"
            rank = num(str(r.get("Ranking") or "").split(":")[-1])
            snap("song", f"T{m}/24", rank, ids.split(",")[0].strip() if ids else None,
                 text(r.get("Title")), "sync_song_r")
    for name, kind, label_key in (("artists_rank_old", "artist", "Album Artist"), ("album_rank_old", "album", "Album")):
        for r in rows(name):
            for col, value in r.items():
                m = re.fullmatch(r"R (AT|MM) T(\d\d)/(\d{4})", col)
                if m and value not in (None, ""):
                    snap(kind, f"T{m.group(2)}/{m.group(3)[2:]}", num(value), None, text(r.get(label_key)),
                         f"{name}_{m.group(1).lower()}")
    snap_cols = ["kind", "period", "rank", "entity_id", "label", "source"]

    # Recover the user's manual title fixes in Lark: pair each Last.fm scrobble with the Lark
    # play logged at the same date/hour/minute, and map the scrobble's own name to Lark's track.
    time_aliases = {}
    scrobbles_path = os.path.join(OUT, "lastfm_scrobbles.json")
    if os.path.exists(scrobbles_path):
        lark_by_minute = {}
        for r in rows("plays_mm"):
            hour = num(r.get("Time played (hour)"))
            when = iso_to_vn(r.get("Date create_"))
            if hour is None or not when:
                continue
            slot = (when.date().isoformat(), hour, num(r.get("Time Played (m)")) or 0)
            lark_by_minute.setdefault(slot, []).append(text(r.get("Track ID")))
        votes = {}
        by_minute = {}
        for uts, artist, title, album in json.load(open(scrobbles_path, encoding="utf-8")):
            when = dt.datetime.fromtimestamp(uts, dt.timezone.utc).replace(tzinfo=None) + VN
            by_minute.setdefault((when.date().isoformat(), when.hour, when.minute), []).append((artist, title, album))
        for slot, scrobbles in by_minute.items():
            lark_ids = lark_by_minute.get(slot, [])
            if len(scrobbles) == 1 and len(lark_ids) == 1 and lark_ids[0] in track_ids:
                a, t, al = scrobbles[0]
                votes.setdefault((key(a), key(t), key(al)), collections.Counter())[lark_ids[0]] += 1
        time_aliases = {k: c.most_common(1)[0][0] for k, c in votes.items()}

    alias_rows = ([[a, t, al, tid, "lark-time"] for (a, t, al), tid in time_aliases.items()]
                  + [[a, t, al, tid, "lark"] for (a, t, al), tid in aliases.items()])
    alias_cols = ["key_artist", "key_title", "key_album", "track_id", "origin"]

    common = (inserts("tracks", track_cols, tracks)
              + inserts("aliases", alias_cols, alias_rows, "INSERT OR IGNORE")
              + inserts("rank_snapshots", snap_cols, list(snaps.values()), "INSERT OR REPLACE"))
    # Targeted fix for data already loaded remotely (Apple rating).
    with open(os.path.join(OUT, "fix_my_rating.sql"), "w", encoding="utf-8") as f:
        for t in tracks:
            if t[12] is not None:
                f.write(f"UPDATE tracks SET my_rating = {sql(t[12])} WHERE id = {sql(t[0])} AND my_rating IS NOT {sql(t[12])};\n")
    # Targeted fix for data already loaded remotely (date_added fallback).
    with open(os.path.join(OUT, "fix_date_added.sql"), "w", encoding="utf-8") as f:
        for t in tracks:
            if t[8]:
                f.write(f"UPDATE tracks SET date_added = {sql(t[8])} WHERE id = {sql(t[0])} AND date_added IS NULL;\n")
    for name, plays in (("import_local.sql", plays_all), ("import_remote.sql", plays_remote)):
        with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
            f.write("\n".join(common + inserts("plays", play_cols, plays)) + "\n")
    print(f"tracks {len(tracks)} · plays {len(plays_all)} (remote {len(plays_remote)}) · "
          f"aliases {len(alias_rows)} (from timestamps {len(time_aliases)}) · snapshots {len(snaps)}")


if __name__ == "__main__":
    build()

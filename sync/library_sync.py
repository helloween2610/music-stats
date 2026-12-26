#!/usr/bin/env python3
"""Push the Apple Music Library.xml export from iCloud Drive to the stats server.

Run by launchd every 3 minutes with --poll (see install.sh): it asks the server whether the app's
"Đồng bộ thư viện" button was pressed (GET /library/sync-request) and only then syncs. Steps:
  1. read Library.xml, excluding Playlist Only entries (legacy tab-separated exports also supported),
  2. download the server's tracks (GET /library/tracks),
  3. match by saved Persistent ID, then existing title/date/artist/album keys,
  4. send only new tracks and changed fields (POST /library/import, 200 rows per request).

Rules (Lark parity):
  - date_added and plays_to_12_2024 of existing tracks are never changed (Lark baseline, including
    the dates Lark lost).
  - tracks missing from the export are flagged in_library = 0, never deleted.
  - new tracks get the next TR/AT/AB/GE ids and a baseline of 0 plays.

Usage: library_sync.py [--poll] [--dry-run] [--force] [--verbose] [--file PATH | --link ICLOUD_SHARE_URL]
  --poll  do nothing unless the app asked for a sync; then sync even if the file has not changed
  --link reads the public iCloud Drive share link instead of the local file (no Mac needed, but no
  instant trigger either: run it on a schedule).
Config: ~/Library/Application Support/music-stats/config.json {"url": ..., "token": ...}
"""
import argparse
import collections
import datetime as dt
import hashlib
import json
import os
import plistlib
import re
import ssl
import subprocess
import sys
import time
import unicodedata
import urllib.request
from zoneinfo import ZoneInfo

HOME = os.path.expanduser("~")
DEFAULT_FILE = os.path.join(HOME, "Library/Mobile Documents/com~apple~CloudDocs/05 MUSIC iC/Library.xml")
APP_DIR = os.environ.get("MUSIC_STATS_DIR") or os.path.join(HOME, "Library/Application Support/music-stats")
CONFIG = os.path.join(APP_DIR, "config.json")
STATE = os.path.join(APP_DIR, "library_state.json")
CHUNK = 200
# python.org builds don't use the macOS keychain; the system bundle works for both kinds of Python.
SSL = ssl.create_default_context(cafile="/etc/ssl/cert.pem" if os.path.exists("/etc/ssl/cert.pem") else None)


def log(*args):
    print(dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"), *args, flush=True)


def download_share(link, dest):
    """Public iCloud Drive share link (https://www.icloud.com/iclouddrive/<id>#Name) → local file.
    Uses the same CloudKit call as the icloud.com page; undocumented, so it may break."""
    guid = re.search(r"/iclouddrive/([^/#?]+)", link).group(1)
    req = urllib.request.Request(
        "https://ckdatabasews.icloud.com/database/1/com.apple.cloudkit/production/public/records/resolve",
        data=json.dumps({"shortGUIDs": [{"value": guid}]}).encode(), method="POST",
        headers={"content-type": "text/plain", "origin": "https://www.icloud.com"})
    with urllib.request.urlopen(req, timeout=30, context=SSL) as res:
        url = json.load(res)["results"][0]["rootRecord"]["fields"]["fileContent"]["value"]["downloadURL"]
    with urllib.request.urlopen(url.replace("${f}", "Library.xml"), timeout=120, context=SSL) as res, open(dest, "wb") as f:
        f.write(res.read())


# --- Export ------------------------------------------------------------------

def readable(path):
    """False while iCloud keeps only a placeholder: reading a "dataless" file from a launchd agent
    fails with EDEADLK ("Resource deadlock avoided") instead of downloading it."""
    try:
        with open(path, "rb") as f:
            f.read(1)
        return True
    except OSError:
        return False


def wait_for_file(path):
    """iCloud may hold only a placeholder or still be writing: download it and wait until it is stable."""
    folder, name = os.path.split(path)
    for attempt in range(60):
        if not os.path.exists(path) or not readable(path):
            if attempt % 6 == 0:  # ask iCloud again every 30 s
                subprocess.run(["brctl", "download", path], check=False, capture_output=True)
            time.sleep(5)
            continue
        before = os.stat(path)
        time.sleep(5)
        after = os.stat(path)
        if (before.st_size, before.st_mtime) == (after.st_size, after.st_mtime) and after.st_size > 0 and readable(path):
            return
    raise SystemExit(f"{path} not available (iCloud chưa tải file về máy)")


def parse_date(value):
    """'22/11/20, 7:00 AM' (macOS short date, Vietnam time) → '2020-11-22T07:00'."""
    value = re.sub(r"[  ]", " ", (value or "").strip())
    if not value:
        return None
    return dt.datetime.strptime(value, "%d/%m/%y, %I:%M %p").strftime("%Y-%m-%dT%H:%M")


def to_int(value):
    value = (value or "").strip()
    return int(value) if value.lstrip("-").isdigit() else None


def xml_date(value, calendar=False):
    if not isinstance(value, dt.datetime):
        return None
    if calendar:
        return value.date().isoformat()
    return value.replace(tzinfo=dt.timezone.utc).astimezone(ZoneInfo("Asia/Ho_Chi_Minh")).isoformat(timespec="minutes")[:16]


def read_xml(raw):
    library = plistlib.loads(raw)
    if not isinstance(library.get("Tracks"), dict):
        raise ValueError("Library.xml thiếu danh sách Tracks")
    rows = []
    for r in library["Tracks"].values():
        if r.get("Playlist Only") or not (r.get("Name") or "").strip():
            continue
        rows.append({
            "title": r["Name"].strip(), "artist": (r.get("Artist") or "").strip() or None,
            "album": (r.get("Album") or "").strip() or None, "album_artist": (r.get("Album Artist") or "").strip() or None,
            "genre": (r.get("Genre") or "").strip() or None, "duration_s": int(r["Total Time"] / 1000) if r.get("Total Time") else None,
            "year": r.get("Year"), "date_added": xml_date(r.get("Date Added")),
            "comments": (r.get("Comments") or "").strip() or None, "apple_plays": r.get("Play Count", 0),
            "apple_skips": r.get("Skip Count", 0), "my_rating": r.get("Rating"),
            "last_played": xml_date(r.get("Play Date UTC")), "persistent_id": r.get("Persistent ID"),
            "extra": {"persistentId": r.get("Persistent ID"), "releaseDate": xml_date(r.get("Release Date"), True),
                      "updated": xml_date(r.get("Date Modified")), "disc": r.get("Disc Number", 1),
                      "trackCount": r.get("Track Count"), "trackNumber": r.get("Track Number"),
                      "loved": bool(r.get("Loved") or r.get("Favorited")), "disliked": bool(r.get("Disliked")),
                      "albumRating": r.get("Album Rating"), "bpm": r.get("BPM"),
                      "composer": r.get("Composer"), "artworkCount": r.get("Artwork Count", 0)},
        })
    return rows


def read_export(path):
    with open(path, "rb") as f:
        raw = f.read()
    if raw.lstrip().startswith(b"<?xml") or raw.startswith(b"bplist"):
        rows = read_xml(raw)
    else:
        rows = read_text_export(raw)
    # The library holds some songs twice; keep the copy with the most plays.
    best = {}
    for r in rows:
        k = (key(r["title"]), key(r["artist"]), key(r["album"]))
        if k not in best or r["apple_plays"] > best[k]["apple_plays"]:
            best[k] = r
    return list(best.values()), len(rows)


def read_text_export(raw):
    text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8-sig")
    lines = re.split(r"\r\n|\r|\n", text)
    header = lines[0].split("\t")
    need = {"Name", "Artist", "Album", "Genre", "Time", "Year", "Date Added", "Comments", "Plays", "Skips",
            "Last Played", "My Rating"}
    if not need <= set(header):
        raise SystemExit(f"export is missing columns: {sorted(need - set(header))}")
    rows = []
    for line in lines[1:]:
        if not line.strip():
            continue
        r = dict(zip(header, line.split("\t")))
        if not (r.get("Name") or "").strip():
            continue
        rows.append({
            "title": r["Name"].strip(), "artist": r["Artist"].strip() or None, "album": r["Album"].strip() or None,
            "genre": r["Genre"].strip() or None, "duration_s": to_int(r["Time"]), "year": to_int(r["Year"]),
            "date_added": parse_date(r["Date Added"]), "comments": r["Comments"].strip() or None,
            "apple_plays": to_int(r["Plays"]) or 0, "apple_skips": to_int(r["Skips"]) or 0,
            "my_rating": to_int(r["My Rating"]), "last_played": parse_date(r["Last Played"]),
        })
    return rows


def metadata_export(export, source):
    return {"source": os.path.basename(source),
            "exportedAt": dt.datetime.fromtimestamp(os.stat(source).st_mtime).isoformat(timespec="minutes"),
            "items": {"\x1f".join(key(r[c]) for c in ("artist", "album", "title")): r["extra"]
                      for r in export if r.get("extra")}}


def write_json(path, value):
    temp = path + ".tmp"
    with open(temp, "w") as f:
        json.dump(value, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    os.replace(temp, path)


# --- Matching ----------------------------------------------------------------

def key(value):
    """Must equal matchKey() in server/src/match.ts (NFC: the export writes accents as separate marks)."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", value or "").strip().lower())


def loose(value):
    """Letters and digits only: 'A.A. Williams' = 'A.A.Williams', '132' ~ '0132' is not caught."""
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFC", value or "").lower())


PASSES = [
    ("tên + ngày thêm", lambda x: (key(x["title"]), x["date_added"])),
    ("tên + nghệ sĩ + album", lambda x: (key(x["title"]), key(x["artist"]), key(x["album"]))),
    ("tên + nghệ sĩ + album (bỏ dấu câu)", lambda x: (loose(x["title"]), loose(x["artist"]), loose(x["album"]))),
    ("tên + nghệ sĩ + thời lượng", lambda x: (loose(x["title"]), loose(x["artist"]), x["duration_s"])),
    ("tên + nghệ sĩ", lambda x: (loose(x["title"]), loose(x["artist"]))),
    ("tên + album + thời lượng", lambda x: (loose(x["title"]), loose(x["album"]), x["duration_s"])),
]


def match(export, tracks, persistent_ids=None):
    """export index → track id. A key must be unique in the export; among several server tracks
    (duplicates on the server) the one with the most logged plays wins."""
    done, used, stats = {}, set(), []
    available = {t["id"] for t in tracks}
    for i, r in enumerate(export):
        tid = (persistent_ids or {}).get(r.get("persistent_id"))
        if tid in available and tid not in used:
            done[i] = tid
            used.add(tid)
    stats.append(("Persistent ID", len(done)))
    for name, fn in PASSES:
        ex, sv = collections.defaultdict(list), collections.defaultdict(list)
        for i, r in enumerate(export):
            if i not in done:
                k = fn(r)
                if all(v not in (None, "") for v in k):
                    ex[k].append(i)
        for t in tracks:
            if t["id"] not in used:
                k = fn(t)
                if all(v not in (None, "") for v in k):
                    sv[k].append(t)
        n = 0
        for k, idx in ex.items():
            if len(idx) == 1 and sv.get(k):
                t = max(sv[k], key=lambda t: (t["logged"], -int(t["id"][2:])))
                done[idx[0]] = t["id"]
                used.add(t["id"])
                sv[k].remove(t)
                n += 1
        stats.append((name, n))
    return done, stats


# --- Diff --------------------------------------------------------------------

def comment_set(value):
    # Lark stored empty comments as "0" and repeated lookups as "Old,Old".
    return {p.strip() for p in (value or "").split(",") if p.strip() and p.strip() != "0"}


def changes(e, t):
    out = {}
    for c in ("title", "artist", "album", "genre", "duration_s", "year", "apple_plays", "apple_skips", "last_played"):
        if e[c] is not None and e[c] != t[c]:
            out[c] = e[c]
    if comment_set(e["comments"]) != comment_set(t["comments"]):
        out["comments"] = e["comments"]
    if (e["my_rating"] or 0) != (t["my_rating"] or 0):
        out["my_rating"] = e["my_rating"]
    # The export has no Album Artist; follow an artist rename when album artist was the same name.
    if "artist" in out and t["album_artist"] and loose(t["album_artist"]) == loose(t["artist"]):
        out["album_artist"] = e["artist"]
    if e.get("album_artist") and e["album_artist"] != t["album_artist"]:
        out["album_artist"] = e["album_artist"]
    if t["in_library"] != 1:
        out["in_library"] = 1
    return out


class Ids:
    """Next free TR/AT/AB/GE ids, reusing existing artist/album/genre ids by name."""

    def __init__(self, tracks):
        self.next = {}
        for p in ("TR", "AT", "AB", "GE"):
            col = {"TR": "id", "AT": "artist_id", "AB": "album_id", "GE": "genre_id"}[p]
            nums = [int(t[col][2:]) for t in tracks if (t[col] or "").startswith(p) and t[col][2:].isdigit()]
            self.next[p] = max(nums, default=0) + 1
        self.artist, self.album, self.genre, self.album_artist = {}, {}, {}, {}
        for t in tracks:
            if t["artist_id"]:
                self.artist.setdefault(loose(t["album_artist"] or t["artist"]), t["artist_id"])
            if t["album_id"]:
                self.album.setdefault(loose(t["album"]), t["album_id"])
                self.album_artist.setdefault(loose(t["album"]), t["album_artist"])
            if t["genre_id"]:
                self.genre.setdefault(key(t["genre"]), t["genre_id"])

    def new(self, prefix):
        n = self.next[prefix]
        self.next[prefix] += 1
        return f"{prefix}{n:05d}"

    def lookup(self, table, k, prefix):
        if not k:
            return None
        if k not in table:
            table[k] = self.new(prefix)
        return table[k]

    def track(self, e):
        album_artist = e.get("album_artist") or self.album_artist.get(loose(e["album"])) or e["artist"]
        return {
            "id": self.new("TR"), **{c: e[c] for c in ("title", "artist", "album", "genre", "duration_s", "year",
                                                      "date_added", "comments", "apple_plays", "apple_skips",
                                                      "my_rating", "last_played")},
            "album_artist": album_artist, "plays_to_12_2024": 0, "in_library": 1,
            "artist_id": self.lookup(self.artist, loose(album_artist), "AT"),
            "album_id": self.lookup(self.album, loose(e["album"]), "AB"),
            "genre_id": self.lookup(self.genre, key(e["genre"]), "GE"),
        }


# --- Server ------------------------------------------------------------------

def api(cfg, path, body=None):
    req = urllib.request.Request(cfg["url"].rstrip("/") + path, method="POST" if body is not None else "GET",
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"authorization": f"Bearer {cfg['token']}", "content-type": "application/json",
                                          "user-agent": "music-stats-library-sync"})
    with urllib.request.urlopen(req, timeout=60, context=SSL) as res:
        return json.load(res)


def fetch_tracks(cfg):
    tracks, offset = [], 0
    while True:
        rows = api(cfg, f"/library/tracks?offset={offset}&limit=1000")["rows"]
        tracks += rows
        if len(rows) < 1000:
            return tracks
        offset += 1000


# --- Main --------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file")
    ap.add_argument("--link", help="public iCloud Drive share link to read instead of --file")
    ap.add_argument("--dry-run", action="store_true", help="show what would change, send nothing")
    ap.add_argument("--force", action="store_true", help="run even if the file has not changed")
    ap.add_argument("--verbose", action="store_true", help="list every new / missing / renamed track")
    ap.add_argument("--poll", action="store_true", help="sync only when the app asked for it")
    args = ap.parse_args()

    cfg = json.load(open(CONFIG))
    args.file = args.file or cfg.get("library_file") or DEFAULT_FILE
    state = json.load(open(STATE)) if os.path.exists(STATE) else {}
    requested = False
    if args.poll:
        req = api(cfg, "/library/sync-request")
        if req.get("mode") == "cloud" or req.get("status") != "pending":
            return  # nothing asked: stay quiet (runs every few minutes)
        log("app yêu cầu đồng bộ thư viện")
        requested = args.force = True
    if args.link:
        os.makedirs(APP_DIR, exist_ok=True)
        args.file = os.path.join(APP_DIR, "Library.download.xml")
        download_share(args.link, args.file)
    else:
        wait_for_file(args.file)
    digest = hashlib.sha256(open(args.file, "rb").read()).hexdigest()
    if digest == state.get("sha256") and not (args.force or args.dry_run):
        log(os.path.basename(args.file), "không đổi, bỏ qua")
        return

    export, total = read_export(args.file)
    if not export:
        raise ValueError("Thư viện rỗng; dừng đồng bộ để tránh đánh dấu toàn bộ bài là đã xoá")
    tracks = fetch_tracks(cfg)
    by_id = {t["id"]: t for t in tracks}
    done, stats = match(export, tracks, state.get("persistent_ids"))
    log(f"file {total} dòng → {len(export)} bài (bỏ {total - len(export)} bài trùng) · server {len(tracks)} bài")
    log("ghép: " + ", ".join(f"{n} {c}" for n, c in stats))

    ids = Ids(tracks)
    upserts, renamed, reset = [], [], False
    for i, e in enumerate(export):
        if i in done:
            t = by_id[done[i]]
            diff = changes(e, t)
            if diff:
                upserts.append({"id": t["id"], **diff})
                if {"title", "artist", "album"} & diff.keys():
                    renamed.append((t["id"], f"{t['title']} – {t['artist']}", f"{e['title']} – {e['artist']}"))
                    reset = True
        else:
            new = ids.track(e)
            upserts.append(new)
            done[i] = new["id"]
            reset = True
    added = [u for u in upserts if u["id"] not in by_id]
    missing = [t for t in tracks if t["id"] not in done.values() and t["in_library"] == 1]
    upserts += [{"id": t["id"], "in_library": 0} for t in missing]

    fields = collections.Counter(c for u in upserts if u["id"] in by_id for c in u if c != "id")
    log(f"bài mới {len(added)} · không còn trong thư viện {len(missing)} · bài có thay đổi "
        f"{len(upserts) - len(added) - len(missing)} ({', '.join(f'{c} {n}' for c, n in fields.most_common())})")
    added_old = [u for u in added if (u["date_added"] or "") < "2024-12-02"]
    if added_old:
        log(f"chú ý: {len(added_old)} bài mới có ngày thêm trước 2/12/2024, lượt nghe gốc (Plays to 12/2024) để 0")
    if args.verbose or args.dry_run:
        for u in added:
            log(f"  + {u['id']} {u['title']} – {u['artist']} | {u['album']} | {u['date_added']}")
        for t in missing:
            log(f"  - {t['id']} {t['title']} – {t['artist']} | {t['album']} | {t['logged']} lượt đã ghi")
        for tid, old, new in renamed:
            log(f"  ~ {tid} {old} → {new}")

    if args.dry_run:
        log("chạy thử, không gửi gì")
        return
    summary = {"file_modified": dt.datetime.fromtimestamp(os.stat(args.file).st_mtime).isoformat(timespec="minutes"),
               "tracks": len(export), "added": len(added), "missing": len(missing),
               "changed": len(upserts) - len(added) - len(missing)}
    if upserts:
        for k in range(0, len(upserts), CHUNK):
            api(cfg, "/library/import", {"upserts": upserts[k:k + CHUNK]})
        out = api(cfg, "/library/import", {"finish": {"reset_match": reset, "summary": summary, "changed": True}})
        log(f"đã gửi {len(upserts)} dòng · ghép lại lượt nghe: {out.get('match')}")
    else:
        log("server đã khớp với file, không gửi gì")
        if requested:  # close the app's request so it shows "xong"
            api(cfg, "/library/import", {"finish": {"summary": summary, "changed": False}})
    os.makedirs(APP_DIR, exist_ok=True)
    persistent_ids = dict(state.get("persistent_ids") or {})
    persistent_ids.update({e["persistent_id"]: done[i] for i, e in enumerate(export) if e.get("persistent_id")})
    state.update(sha256=digest, synced_at=dt.datetime.now().isoformat(timespec="seconds"), summary=summary,
                 source=args.file, persistent_ids=persistent_ids)
    write_json(STATE, state)
    if any(e.get("extra") for e in export):
        metadata = metadata_export(export, args.file)
        write_json(os.path.join(APP_DIR, "export-metadata.json"), metadata)
        target = cfg.get("metadata_output")
        if target and os.path.isdir(os.path.dirname(target)):
            write_json(target, metadata)


if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as e:
        log(f"server lỗi {e.code}: {e.read().decode(errors='replace')[:300]}")
        sys.exit(1)
    except urllib.error.URLError as e:
        log(f"không kết nối được server: {e.reason}")
        sys.exit(1)

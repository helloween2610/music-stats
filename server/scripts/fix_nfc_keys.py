#!/usr/bin/env python3
"""Rewrite match keys that aren't NFC (the Apple export writes "é" as "e" + U+0301; Last.fm sends "é").

Reads the keys through wrangler and writes scripts/out/fix_nfc_keys.sql with an UPDATE for each key
that changes. Usage:
  python3 scripts/fix_nfc_keys.py --local [--persist-to .wrangler/remote-sim]
  python3 scripts/fix_nfc_keys.py --remote
then run the SQL with `npx wrangler d1 execute music-stats <same flags> --file scripts/out/fix_nfc_keys.sql`.
"""
import json
import os
import subprocess
import sys

from build_import_sql import OUT, key, sql

HERE = os.path.dirname(__file__)
FLAGS = sys.argv[1:] or ["--local"]


def d1(query):
    cmd = ["npx", "wrangler", "d1", "execute", "music-stats", *FLAGS, "--json", "--command", query]
    out = subprocess.run(cmd, capture_output=True, text=True, cwd=os.path.join(HERE, "..")).stdout
    return json.loads(out)[0]["results"]


stmts = []
cols = ["key_title", "key_artist", "key_album_artist", "key_album"]
for t in d1("SELECT id, title, artist, album_artist, album, key_title, key_artist, key_album_artist, key_album FROM tracks"):
    new = dict(zip(cols, (key(t["title"]), key(t["artist"]), key(t["album_artist"]), key(t["album"]))))
    changed = {c: v for c, v in new.items() if v != t[c]}
    if changed:
        stmts.append(f"UPDATE tracks SET {', '.join(f'{c} = {sql(v)}' for c, v in changed.items())} WHERE id = {sql(t['id'])};")
for a in d1("SELECT key_artist, key_title, key_album FROM aliases"):
    new = (key(a["key_artist"]), key(a["key_title"]), key(a["key_album"]))
    if new != (a["key_artist"], a["key_title"], a["key_album"]):
        stmts.append(
            f"UPDATE OR REPLACE aliases SET key_artist = {sql(new[0])}, key_title = {sql(new[1])}, key_album = {sql(new[2])} "
            f"WHERE key_artist = {sql(a['key_artist'])} AND key_title = {sql(a['key_title'])} AND key_album = {sql(a['key_album'])};")

path = os.path.join(OUT, "fix_nfc_keys.sql")
with open(path, "w", encoding="utf-8") as f:
    f.write("\n".join(stmts) + "\n")
print(f"{path}: {len(stmts)} updates")

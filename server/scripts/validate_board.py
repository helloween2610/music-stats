#!/usr/bin/env python3
"""Compare the server's computed Top 1–3 board with Lark's for every Lark period.

Needs `npx wrangler dev` on localhost:8787 (D1_PERSIST picks the local database) and the board
imported (scripts/out/board.sql). Usage: python3 scripts/validate_board.py
"""
import collections
import json
import os
import subprocess
import urllib.request

HERE = os.path.dirname(__file__)
TOKEN = next(l.split("=", 1)[1].strip() for l in open(os.path.join(HERE, "..", ".dev.vars")) if l.startswith("APP_TOKEN"))
PERSIST = os.environ.get("D1_PERSIST")


def get(path):
    req = urllib.request.Request("http://localhost:8787" + path, headers={"authorization": "Bearer " + TOKEN})
    return json.load(urllib.request.urlopen(req))


def d1(sql):
    cmd = ["npx", "wrangler", "d1", "execute", "music-stats", "--local", "--json", "--command", sql]
    if PERSIST:
        cmd += ["--persist-to", PERSIST]
    return json.loads(subprocess.run(cmd, capture_output=True, text=True, cwd=os.path.join(HERE, "..")).stdout)[0]["results"]


periods = d1("SELECT period, kind, from_date, to_date FROM board_periods WHERE source = 'lark' ORDER BY to_date")
lark = collections.defaultdict(set)
for r in d1("SELECT b.period, slot, pos, entity FROM board b JOIN board_periods bp USING (period) WHERE source = 'lark'"):
    lark[r["period"]].add((r["slot"], r["pos"], r["entity"]))

score = collections.Counter()
for p in periods:
    got = get(f"/board/compute?kind={p['kind']}&from={p['from_date']}&to={p['to_date']}")
    mine = {(e["slot"], e["pos"], e["entity"]) for e in got["entries"]}
    theirs = lark[p["period"]]
    # Lark resolves cells by substring, so it may list extra names; compare the positions it filled.
    for slot in ("artist", "song", "album", "pc50"):
        for pos in (0, 1, 2, 3):
            t = {e for s, q, e in theirs if s == slot and q == pos}
            if not t:
                continue
            m = {e for s, q, e in mine if s == slot and q == pos}
            hit = bool(m & t)
            score[(p["kind"], slot, hit)] += 1
            if not hit and score[(p["kind"], slot, "shown")] < 4:
                score[(p["kind"], slot, "shown")] += 1
                print(f"{p['period']} {slot} {pos}: lark {sorted(t)[:3]} server {sorted(m)[:3]}")

for kind in ("ww", "mm", "yy"):
    for slot in ("artist", "song", "album", "pc50"):
        ok, bad = score[(kind, slot, True)], score[(kind, slot, False)]
        if ok + bad:
            print(f"{kind} {slot}: {ok}/{ok + bad}")

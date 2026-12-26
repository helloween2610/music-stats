#!/usr/bin/env python3
"""Compare all-time song ranks from the local server (full Lark log) with Lark's exported
"R AT" of 1.1 SONG AT and 1.2 SONG AT (fT4-24). Needs `npm run dev` on port 8787.
Usage: python3 scripts/validate_alltime.py [asOf=2026-10-01]
"""
import json
import os
import sys
import urllib.request

HERE = os.path.dirname(__file__)
AS_OF = sys.argv[1] if len(sys.argv) > 1 else "2026-10-01"
TOKEN = next(l.split("=", 1)[1].strip() for l in open(os.path.join(HERE, "..", ".dev.vars")) if l.startswith("APP_TOKEN"))


def ours(window):
    req = urllib.request.Request(f"http://localhost:8787/charts/songs?window={window}&asOf={AS_OF}&limit=5000",
                                 headers={"authorization": f"Bearer {TOKEN}"})
    return {r["track_id"]: r["rank"] for r in json.load(urllib.request.urlopen(req))["rows"]}


def lark(name):
    out = {}
    for line in open(os.path.join(HERE, "out", "lark", f"{name}.ndjson"), encoding="utf-8"):
        r = json.loads(line)
        if r.get("Track ID") and r.get("R AT") not in (None, ""):
            out[r["Track ID"]] = int(float(r["R AT"]))
    return out


for window, name, unranked in (("at", "v_1_1_song_at", None), ("ft0424", "v_1_2_song_at_ft0424", 1232)):
    o, l = ours(window), lark(name)
    keys = [t for t in l if l[t] != unranked]
    same = sum(1 for t in keys if o.get(t) == l[t])
    top = [t for t in keys if l[t] <= 100]
    print(f"{window}: {same}/{len(keys)} khớp · top 100: {sum(1 for t in top if o.get(t) == l[t])}/{len(top)}")
    for t in sorted((t for t in keys if o.get(t) != l[t]), key=lambda t: l[t])[:5]:
        print("   ", t, "Lark", l[t], "mới", o.get(t))

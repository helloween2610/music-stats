#!/usr/bin/env python3
"""Compare artist ranks from the local server (full Lark log) with Lark's "2. ARTIST" values
(latest row per artist). Needs `npm run dev` on port 8787.
Usage: python3 scripts/validate_artists.py [asOf=2026-10-01]
"""
import json
import os
import sys
import urllib.request

HERE = os.path.dirname(__file__)
AS_OF = sys.argv[1] if len(sys.argv) > 1 else "2026-10-01"
TOKEN = next(l.split("=", 1)[1].strip() for l in open(os.path.join(HERE, "..", ".dev.vars")) if l.startswith("APP_TOKEN"))
FIELDS = {"at": "R AT (No.)", "ft0424": "R fT04.25 (No)", "7d": "R 7D (No)", "1m": "R 1M (No)", "100d": "R 100D (No)"}

latest = [r for r in (json.loads(l) for l in open(os.path.join(HERE, "out", "lark", "v_2_artist.ndjson"), encoding="utf-8"))
          if str(r.get("Record ID_MM")) in ("0", "0.0") and r.get("Album Artist")]

for window, field in FIELDS.items():
    req = urllib.request.Request(f"http://localhost:8787/charts/artists?window={window}&asOf={AS_OF}&limit=5000",
                                 headers={"authorization": f"Bearer {TOKEN}"})
    ours = {r["artist"]: r["rank"] for r in json.load(urllib.request.urlopen(req))["rows"]}
    lark = {}
    for r in latest:
        v = r.get(field)
        if v not in (None, "", "0", 0) and str(r.get("Artist ID")) != "AT02563":
            lark[str(r["Album Artist"])] = int(float(v))
    same = [a for a in lark if ours.get(a) == lark[a]]
    top = [a for a in lark if lark[a] <= 25]
    print(f"{window}: {len(same)}/{len(lark)} khớp · top 25: {sum(1 for a in top if ours.get(a) == lark[a])}/{len(top)}")
    for a in sorted((a for a in lark if ours.get(a) != lark[a]), key=lambda a: lark[a])[:4]:
        print("   ", a, "Lark", lark[a], "mới", ours.get(a))

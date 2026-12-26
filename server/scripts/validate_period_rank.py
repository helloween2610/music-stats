#!/usr/bin/env python3
"""Compare weekly / monthly song ranks computed in D1 (local, full Lark log) with Lark's
own values ("Song R WW*" in Song PC WW data+, "Song R MM*" in Song PC MM data+).

Runs the same logic as src/periodRank.ts, partitioned by period, in one query.
Usage: python3 scripts/validate_period_rank.py
"""
import collections
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
SRC = os.path.join(HERE, "..", "src", "periodRank.ts")
LARK = os.path.join(HERE, "out", "lark")
LAST_GOOD_MONTH = "2026-05"  # Lark's month labels stop after T05/26

ts = open(SRC, encoding="utf-8").read()
EXCLUDED = re.search(r"EXCLUDED_PLAY_SQL = `(.*?)`;", ts, re.S).group(1)
SEQ = re.search(r'PLAY_SEQ_SQL = "(.*?)";', ts).group(1)
BODY = re.search(r"export function periodRankSql.*?return `(.*?)`;", ts, re.S).group(1)

PERIOD = {
    "week": "date(p.play_date, '-' || ((CAST(strftime('%w', p.play_date) AS INTEGER) + 6) % 7) || ' days')",
    "month": "substr(p.play_date, 1, 7)",
}


def query(kind):
    sql = (BODY.replace("${EXCLUDED_PLAY_SQL}", EXCLUDED).replace("${PLAY_SEQ_SQL}", SEQ)
           .replace("${per}", PERIOD[kind]).replace("${where}", "")
           .replace("${countWhere}", "WHERE excl = 0" if kind == "week" else ""))
    out = subprocess.run(["npx", "wrangler", "d1", "execute", "music-stats", "--local", "--persist-to", os.environ.get("D1_PERSIST", ".wrangler/state"), "--json", "--command", sql],
                         capture_output=True, text=True, cwd=os.path.join(HERE, ".."))
    return {(r["per"], r["track_id"]): r["rank"] for r in json.loads(out.stdout)[0]["results"]}


def lark_reps(table, rep_field, rank_field, period_of):
    seen = {}
    for line in open(os.path.join(LARK, f"{table}.ndjson"), encoding="utf-8"):
        r = json.loads(line)
        if str(r.get(rep_field)) not in ("0", "0.0") or r.get(rank_field) in (None, "") or not r.get("Track ID"):
            continue
        seen[(period_of(r["Date create_"][:10]), r["Track ID"])] = int(float(r[rank_field]))
    return seen


def monday(day):
    import datetime as dt
    d = dt.date.fromisoformat(day)
    return (d - dt.timedelta(days=d.weekday())).isoformat()


def report(name, ours, lark, keep=lambda per: True):
    keys = [k for k in lark if keep(k[0])]
    bad = [(k, lark[k], ours.get(k)) for k in keys if ours.get(k) != lark[k]]
    by_period = collections.Counter(k[0] for k, _, _ in bad)
    print(f"{name}: {len(keys) - len(bad)}/{len(keys)} khớp; kỳ có lệch: {dict(by_period.most_common(5))}")
    for b in bad[:5]:
        print("   ", b)


if __name__ == "__main__":
    report("Hạng tháng", query("month"),
           lark_reps("plays_mm", "Record ID_Song MM", "Song R MM*", lambda d: d[:7]),
           keep=lambda per: per <= LAST_GOOD_MONTH)
    report("Hạng tuần", query("week"),
           lark_reps("plays_ww", "Record ID_Song WW", "Song R WW*", monday))

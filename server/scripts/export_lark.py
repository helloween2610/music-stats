#!/usr/bin/env python3
"""Export the Lark Base tables needed by the new system to NDJSON files.

Inputs (one-time import): Song data, Song data+, Song PC MM data+, R AT Song data+,
historical ranking tables (Sync files). Validation snapshots: the computed tables
(1.1, 1.2, 1.3, 1.4, 2. ARTIST, 3. ALBUM, 4. GERNE, R ALL data+, R ALL Artist data),
whose formula values are the reference answers for the new ranking engine.

Usage: python3 scripts/export_lark.py [table-name ...]
Requires lark-cli logged in as a user with access to the Base.
"""
import json
import os
import subprocess
import sys
import time

BASE = "CGoZbEkKHa48z7sTOCtlVuO3grf"
OUT = os.path.join(os.path.dirname(__file__), "out", "lark")

TABLES = {
    # inputs
    "song_data": "tblv0stfFMJPCNzs",
    "song_data_plus": "tblbTCmwxOnuLGNc",
    "plays_mm": "tblWGltv7aCTeEmU",
    "plays_ww": "tblbPaCy9aoyiMA3",
    "r_at_song": "tblZB1ZBRbw3om0u",
    "song_r_t05_2024": "tblcSKG6rwhoIcBw",
    "song_r_t06_2024": "tbljyZAmBiXLE3Ui",
    "song_r_t07_2024": "tblSnT0xyfuGj2jp",
    "song_r_t08_2024": "tblRBYdYPiFfIXqp",
    "song_r_t09_2024": "tbleQGnWH4cHfmGY",
    "song_r_t10_2024": "tblK1OevnRH6GiNI",
    "song_r_t11_2024": "tbl7uQ5jgZFQatOH",
    "artists_rank_old": "tblUgGnkVjPturwA",
    "album_rank_old": "tbl5LRHezAtBVvn3",
    "date_data": "tblMxIJvMQKIcC21",
    # validation snapshots
    "v_1_1_song_at": "tblpTUqAhusirvc5",
    "v_1_2_song_at_ft0424": "tblR9C91ud0gouBI",
    "v_1_3_song_mm": "tblunDrjKzM5C379",
    "v_1_4_song_r_at_mm": "tbl9DCDBfZtGIYHa",
    "v_2_artist": "tblzOpzAGDCIhv5G",
    "v_3_album": "tblR2wzeH4sygnIe",
    "v_4_genre": "tblaEcNtMQ86O6CP",
    "v_r_all": "tbltUYVBJSdyuFwn",
    "v_r_all_artist": "tbl6yFX6kyPBIEiQ",
}


def run(args):
    for attempt in range(5):
        r = subprocess.run(["lark-cli", "base", *args, "--as", "user"], capture_output=True, text=True)
        try:
            data = json.loads(r.stdout)
        except json.JSONDecodeError:
            data = {"error": r.stdout[:300] + r.stderr[:300]}
        if "error" not in data or attempt == 4:
            return data
        time.sleep(2 * (attempt + 1))
    return data


def export(name, table_id):
    path = os.path.join(OUT, f"{name}.ndjson")
    part = os.path.join(OUT, f"{name}.page.ndjson")  # lark-cli requires a .ndjson suffix
    offset, total = 0, 0
    with open(path, "w", encoding="utf-8") as out:
        while True:
            meta = run(["+record-list", "--base-token", BASE, "--table-id", table_id,
                        "--offset", str(offset), "--format", "ndjson", "--output", part, "--overwrite"])
            if "records_count" not in meta:
                raise SystemExit(f"{name}: export failed at offset {offset}: {meta.get('error')}")
            with open(part, encoding="utf-8") as f:
                for line in f:
                    out.write(line)
            total += meta["records_count"]
            if not meta.get("has_more"):
                break
            offset = meta.get("next_offset", offset + meta["records_count"])
    for leftover in (part, part.replace(".page.ndjson", ".page.manifest.json")):
        if os.path.exists(leftover):
            os.remove(leftover)
    return total


def main():
    os.makedirs(OUT, exist_ok=True)
    names = sys.argv[1:] or list(TABLES)
    for name in names:
        started = time.time()
        n = export(name, TABLES[name])
        print(f"{name}: {n} rows ({time.time() - started:.0f}s)", flush=True)


if __name__ == "__main__":
    main()

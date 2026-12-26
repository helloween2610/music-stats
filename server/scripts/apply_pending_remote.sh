#!/bin/sh
# Production steps that need D1 quota (run after 07:00 VN, when the free daily limits reset).
# 1. migrations 0003 board, 0004 cache, 0005 in_library   2. Lark Top 1–3 board + scored artist list
# 3. Apple "My Rating" fix   4. NFC match keys   5. title replacement rules   6. fill computed periods
set -e
cd "$(dirname "$0")/.."
TOKEN=$(grep '^APP_TOKEN=' .dev.vars | cut -d= -f2-)
API=https://stats.helloween2610.workers.dev

npx wrangler d1 migrations apply music-stats --remote
npx wrangler d1 execute music-stats --remote --yes --file scripts/out/board.sql
npx wrangler d1 execute music-stats --remote --yes --file scripts/out/fix_my_rating.sql
python3 scripts/fix_nfc_keys.py --remote
[ -s scripts/out/fix_nfc_keys.sql ] && npx wrangler d1 execute music-stats --remote --yes --file scripts/out/fix_nfc_keys.sql
curl -sf -X POST -H "authorization: Bearer $TOKEN" -H "content-type: application/json" \
  --data @scripts/title_rules.json "$API/library/title-rules" | python3 -c "
import json, sys
r = json.load(sys.stdin)['results']
print('title rules:', sum(x['status'] == 'ok' for x in r), '/', len(r), 'ok')"
for i in 1 2 3 4 5; do curl -sf -X POST -H "authorization: Bearer $TOKEN" "$API/snapshots"; echo; done
curl -sf -X POST -H "authorization: Bearer $TOKEN" "$API/sync"; echo
echo "done"

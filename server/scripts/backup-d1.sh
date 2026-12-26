#!/usr/bin/env bash
set -euo pipefail

# Independent local backup for Cloudflare D1 `music-stats`.
# Retention:
#   - weekly/  : keep only 1 latest snapshot (always the newest full backup)
#   - monthly/ : keep latest 12 quarterly snapshots (1 file every 3 months: Q1–Q4)
#   - yearly/  : kept indefinitely (written on first run of each year)
#
# Override destination with D1_BACKUP_DIR=/path/to/dir bash server/scripts/backup-d1.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKUP_ROOT="${D1_BACKUP_DIR:-$HOME/Library/Mobile Documents/com~apple~CloudDocs/05 MUSIC iC/MUSIC REPLAY/Music Stats APP HISTORY BACKUP}"
DB_NAME="${D1_DB_NAME:-music-stats}"

TODAY="$(TZ=Asia/Ho_Chi_Minh date +%Y-%m-%d)"
MONTH_NUM="$(TZ=Asia/Ho_Chi_Minh date +%-m)"
QUARTER="$(( (MONTH_NUM - 1) / 3 + 1 ))"
YEAR="$(TZ=Asia/Ho_Chi_Minh date +%Y)"
QUARTER_TAG="${YEAR}-Q${QUARTER}"
STAMP="$(TZ=Asia/Ho_Chi_Minh date +%Y-%m-%d_%H%M%S)"

mkdir -p "$BACKUP_ROOT/weekly" "$BACKUP_ROOT/monthly" "$BACKUP_ROOT/yearly"

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/music-stats-d1.XXXXXX")"
TMP_SQL="$TMP_DIR/export.sql"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Exporting remote D1 '$DB_NAME'..."
(cd "$SERVER_DIR" && CI=true npx wrangler d1 export "$DB_NAME" --remote --output "$TMP_SQL")

if [[ ! -s "$TMP_SQL" ]]; then
  echo "ERROR: D1 export produced an empty file." >&2
  exit 1
fi

OUT_WEEKLY="$BACKUP_ROOT/weekly/${DB_NAME}_${STAMP}.sql.gz"
gzip -c "$TMP_SQL" > "$OUT_WEEKLY"
gzip -t "$OUT_WEEKLY"
echo "Saved weekly backup: $OUT_WEEKLY ($(du -h "$OUT_WEEKLY" | awk '{print $1}'))"

OUT_QUARTERLY="$BACKUP_ROOT/monthly/${DB_NAME}_${QUARTER_TAG}.sql.gz"
if [[ ! -f "$OUT_QUARTERLY" ]]; then
  cp "$OUT_WEEKLY" "$OUT_QUARTERLY"
  echo "Saved quarterly backup: $OUT_QUARTERLY"
fi

OUT_YEARLY="$BACKUP_ROOT/yearly/${DB_NAME}_${YEAR}.sql.gz"
if [[ ! -f "$OUT_YEARLY" ]]; then
  cp "$OUT_WEEKLY" "$OUT_YEARLY"
  echo "Saved yearly backup: $OUT_YEARLY"
fi

# Prune old weekly (keep 1 latest) and quarterly/monthly (keep 12); never prune yearly.
ls -1t "$BACKUP_ROOT/weekly/${DB_NAME}_"*.sql.gz 2>/dev/null | tail -n +2 | xargs -r rm -f
ls -1t "$BACKUP_ROOT/monthly/${DB_NAME}_"*.sql.gz 2>/dev/null | tail -n +13 | xargs -r rm -f

echo "Backup complete. Root: $BACKUP_ROOT (date=$TODAY)"

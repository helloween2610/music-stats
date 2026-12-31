#!/usr/bin/env bash
set -euo pipefail

# Sync local Wrangler D1 from the Mac native app's SQLite mirror with ZERO Cloudflare D1 reads.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SERVER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
MAC_DB="${MAC_SQLITE_DB:-$HOME/Library/Application Support/Stats/cloud-plays-v1.sqlite3}"

cd "$SERVER_DIR"
echo "1) Applying local D1 migrations..."
./node_modules/.bin/wrangler d1 migrations apply music-stats --local >/dev/null

LOCAL_D1=$(find "$SERVER_DIR/.wrangler/state/v3/d1/miniflare-D1DatabaseObject" -maxdepth 1 -name "*.sqlite" ! -name "*-shm" ! -name "*-wal" 2>/dev/null | head -n 1)
if [[ -z "$LOCAL_D1" || ! -f "$LOCAL_D1" ]]; then
  echo "ERROR: Local D1 sqlite file not found under .wrangler/state/v3/d1/miniflare-D1DatabaseObject" >&2
  exit 1
fi

if [[ ! -f "$MAC_DB" ]]; then
  echo "Local D1 schema ready at $LOCAL_D1 (Mac mirror not found at $MAC_DB; skipping data seed)."
  exit 0
fi

echo "2) Seeding local D1 from Mac SQLite mirror (0 remote Cloudflare reads)..."
node - "$LOCAL_D1" "$MAC_DB" <<'NODE'
import { DatabaseSync } from 'node:sqlite';

const [localPath, macPath] = process.argv.slice(2);
const db = new DatabaseSync(localPath);
db.exec('PRAGMA foreign_keys = OFF;');
db.prepare('ATTACH DATABASE ? AS src').run(macPath);

const tables = [
  'tracks',
  'plays',
  'aliases',
  'rank_snapshots',
  'board_periods',
  'board',
  'settings',
  'notification_events',
  'bonus_rule_settings',
  'bonus_events',
];

const infoOf = (schema, table) =>
  new Map(db.prepare(`PRAGMA ${schema}.table_info(${table})`).all().map((r) => [r.name, r]));

db.exec('BEGIN;');
const summary = [];
for (const table of tables) {
  const dstInfo = infoOf('main', table);
  const srcInfo = infoOf('src', table);
  const cols = [];
  const exprs = [];
  for (const [c, info] of dstInfo.entries()) {
    const fallback = (table === 'plays' && c === 'source')
      ? "'native'"
      : info.dflt_value != null
        ? info.dflt_value
        : /INT|REAL|NUM/i.test(String(info.type || '')) ? '0' : "''";
    if (table === 'plays' && c === 'id' && srcInfo.has('server_id')) {
      cols.push(`"id"`);
      exprs.push(`"server_id"`);
    } else if (srcInfo.has(c)) {
      cols.push(`"${c}"`);
      exprs.push(info.notnull && !info.pk ? `COALESCE("${c}", ${fallback})` : `"${c}"`);
    } else if (info.notnull && !info.pk && info.dflt_value == null) {
      cols.push(`"${c}"`);
      exprs.push(fallback);
    }
  }
  if (!cols.length) continue;
  db.exec(`DELETE FROM main."${table}";`);
  const whereClause = (table === 'plays' && srcInfo.has('deleted_at')) ? ' WHERE deleted_at IS NULL' : '';
  db.exec(`INSERT OR REPLACE INTO main."${table}" (${cols.join(', ')}) SELECT ${exprs.join(', ')} FROM src."${table}"${whereClause};`);
  const n = db.prepare(`SELECT COUNT(*) AS n FROM main."${table}"`).get().n;
  summary.push(`${table}=${n}`);
}
// Hydrate observation-backed columns on plays (source, lastfm_uts, native_event_id, native_device, start_reason, source_position)
if (infoOf('main', 'plays').has('start_reason') && infoOf('src', 'play_observations').size > 0) {
  db.exec(`
    UPDATE main.plays
    SET source = COALESCE(
          (SELECT CASE
                    WHEN MAX(CASE WHEN o.source='native' THEN 1 ELSE 0 END) = 1 THEN 'native'
                    WHEN MAX(CASE WHEN o.source='lastfm' THEN 1 ELSE 0 END) = 1 THEN 'lastfm'
                    ELSE MAX(o.source)
                  END
             FROM src.play_observations o
             JOIN src.plays sp ON sp.play_id = o.play_id
            WHERE o.deleted_at IS NULL AND sp.server_id = main.plays.id),
          source
        ),
        lastfm_uts = COALESCE(
          (SELECT MAX(o.lastfm_uts)
             FROM src.play_observations o
             JOIN src.plays sp ON sp.play_id = o.play_id
            WHERE o.deleted_at IS NULL AND sp.server_id = main.plays.id AND o.lastfm_uts IS NOT NULL),
          lastfm_uts
        ),
        native_event_id = COALESCE(
          (SELECT MAX(o.source_event_id)
             FROM src.play_observations o
             JOIN src.plays sp ON sp.play_id = o.play_id
            WHERE o.deleted_at IS NULL AND o.source = 'native' AND sp.server_id = main.plays.id),
          native_event_id
        ),
        native_device = COALESCE(
          (SELECT MAX(o.device)
             FROM src.play_observations o
             JOIN src.plays sp ON sp.play_id = o.play_id
            WHERE o.deleted_at IS NULL AND o.source = 'native' AND sp.server_id = main.plays.id),
          native_device
        ),
        start_reason = COALESCE(
          (SELECT MAX(json_extract(o.raw_json, '$.start_reason'))
             FROM src.play_observations o
             JOIN src.plays sp ON sp.play_id = o.play_id
            WHERE o.deleted_at IS NULL AND sp.server_id = main.plays.id
              AND json_extract(o.raw_json, '$.start_reason') IS NOT NULL),
          (SELECT MAX(pe.start_reason)
             FROM src.play_events pe
             JOIN src.plays sp ON sp.play_id = pe.event_id
            WHERE sp.server_id = main.plays.id AND pe.start_reason IS NOT NULL),
          start_reason
        ),
        source_position = COALESCE(
          (SELECT MAX(json_extract(o.raw_json, '$.source_position'))
             FROM src.play_observations o
             JOIN src.plays sp ON sp.play_id = o.play_id
            WHERE o.deleted_at IS NULL AND sp.server_id = main.plays.id
              AND json_extract(o.raw_json, '$.source_position') IS NOT NULL),
          (SELECT MAX(pe.source_position)
             FROM src.play_events pe
             JOIN src.plays sp ON sp.play_id = pe.event_id
            WHERE sp.server_id = main.plays.id AND pe.source_position IS NOT NULL),
          source_position
        );
  `);
  const withSr = db.prepare('SELECT COUNT(*) AS n FROM main.plays WHERE start_reason IS NOT NULL').get().n;
  const withDev = db.prepare("SELECT COUNT(*) AS n FROM main.plays WHERE native_device IS NOT NULL AND native_device <> ''").get().n;
  summary.push(`plays_with_intent=${withSr}`, `plays_with_device=${withDev}`);
}
// Seed playlist_snapshot into sync_state from Mac local_playlist_roster (465+ playlists including _Best album)
if (infoOf('src', 'local_playlist_roster').size > 0 && infoOf('main', 'sync_state').size > 0) {
  const roster = db.prepare('SELECT payload, playlist_count FROM src.local_playlist_roster LIMIT 1').get();
  if (roster && roster.payload) {
    try {
      const parsed = JSON.parse(String(roster.payload));
      const snap = parsed && parsed.snapshot ? parsed.snapshot : parsed;
      if (snap && Array.isArray(snap.playlists)) {
        db.prepare(`INSERT OR REPLACE INTO main.sync_state (key, value) VALUES ('playlist_snapshot', ?)`)
          .run(JSON.stringify(snap));
        summary.push(`playlists=${snap.playlists.length}`);
      }
    } catch {}
  }
}
if (infoOf('main', 'dependency_cache').size > 0) {
  db.exec('DELETE FROM main.dependency_cache;');
}
if (infoOf('main', 'usage_daily').size > 0) {
  db.exec('DELETE FROM main.usage_daily;');
}
if (infoOf('main', 'usage_route_daily').size > 0) {
  db.exec('DELETE FROM main.usage_route_daily;');
}
db.exec('COMMIT;');
db.exec('DETACH DATABASE src;');
db.close();
console.log('Seeded local D1:', summary.join(', '));
NODE

echo "Done! Start local backend with: cd server && npm run dev:local"

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/today.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { recentPlays } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('Recent keeps exact and fuzzy merge semantics while using bounded index lookups', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    for (const name of fs.readdirSync('migrations').filter(name => name.endsWith('.sql')).sort()) {
      db.exec(fs.readFileSync('migrations/' + name, 'utf8'));
    }
    const insert = db.prepare(`INSERT INTO plays(id,source,played_at,play_date,title,artist,lastfm_uts)
      VALUES(?,?,?,'2026-12-03',?,'Artist',?)`);
    insert.run(1, 'lastfm', 1000, 'Old title', 1000);
    insert.run(2, 'native', 5000, 'New title', 1000);
    insert.run(3, 'lastfm', 2180, '  SONG ', null);
    insert.run(4, 'native', 2000, 'Song', null);
    insert.run(5, 'lastfm', 2181, 'song', null);
    insert.run(6, 'lark', 2500, 'Legacy', null);
    let plan;
    const env = { DB: { prepare(sql) { return { bind(...args) { return {
      async all() {
        plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...args).map(row => row.detail);
        return { results: db.prepare(sql).all(...args) };
      },
    }; } }; } } };
    const rows = await recentPlays(env, 4);
    assert.deepEqual(rows.map(row => [row.id, row.reconciliation_status]), [[2, 'M'], [6, 'N'], [5, 'L'], [4, 'M']]);
    assert.ok(plan.some(line => line.includes('lastfm_uts=?')), plan.join('\n'));
    assert.ok(plan.some(line => line.includes('plays_recent_identity_time') && line.includes('played_at>?')), plan.join('\n'));
    assert.ok(plan.some(line => line.includes('plays_recent_lastfm_identity_time') && line.includes('<expr>>?')), plan.join('\n'));
  } finally {
    db.close();
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

async function loadBundle() {
  const built = await build({
    stdin: {
      contents: `
        export * from './src/cacheDependencies';
        export { localSyncDelta } from './src/localSync';
        export { bumpPlaylistProjectionRevision } from './src/playlistRankProjection';
      `,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const code = built.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

function wrapSqlite(db) {
  const prep = (sql) => {
    let args = [];
    const stmt = {
      bind(...values) { args = values; return stmt; },
      async all() { return { results: db.prepare(sql).all(...args), meta: { rows_read: 0, rows_written: 0 } }; },
      async first(col) {
        const row = db.prepare(sql).get(...args);
        if (!row) return null;
        return col ? row[col] : row;
      },
      async run() { db.prepare(sql).run(...args); return { success: true, meta: { rows_read: 0, rows_written: 0 } }; },
    };
    return stmt;
  };
  return {
    prepare: prep,
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

function makeCacheDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE library_generation (id INTEGER PRIMARY KEY, generation INTEGER);
    INSERT INTO library_generation VALUES (1, 1);
    CREATE TABLE cache_revisions (domain TEXT NOT NULL, period TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(domain, period));
    CREATE TABLE dependency_cache (key TEXT PRIMARY KEY, revision TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
  `);
  const env = { DB: wrapSqlite(db), LASTFM_FROM: '2024-12-02' };
  const bump = (domain, period = '*') => db.prepare(
    "INSERT INTO cache_revisions(domain,period,revision) VALUES(?,?,1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1"
  ).run(domain, period);
  return { db, env, bump };
}

test('requestDependencies covers playlist projection, bonus, eras-input, and insights routes', async () => {
  const api = await loadBundle();
  const today = '2026-12-26';

  const proj = api.requestDependencies(new URL('https://test/settings/playlist-ranking/projection'), today);
  assert.ok(proj);
  assert.equal(proj.dependencies.playlistProjection, true);
  assert.equal(proj.dependencies.plays, 'all');
  assert.equal(proj.dependencies.softTtlMinutes, 30);

  const bonus = api.requestDependencies(new URL('https://test/bonus/dashboard?from=2026-11-27&to=2026-12-26'), today);
  assert.ok(bonus);
  assert.equal(bonus.dependencies.bonusSettings, true);
  assert.equal(bonus.dependencies.softTtlMinutes, 120);

  const bonusPast = api.requestDependencies(new URL('https://test/bonus/dashboard?from=2026-10-01&to=2026-10-31'), today);
  assert.ok(bonusPast);
  assert.equal(bonusPast.dependencies.softTtlMinutes, undefined);

  const eras = api.requestDependencies(new URL('https://test/history/eras-input'), today);
  assert.ok(eras);
  assert.equal(eras.dependencies.albumGroups, true);
  assert.equal(eras.dependencies.softTtlMinutes, 120);

  const calPast = api.requestDependencies(new URL('https://test/insights/calendar?from=2026-10-01&to=2026-10-31'), today);
  assert.ok(calPast);
  assert.deepEqual(calPast.dependencies.plays, { from: '2026-10-01', to: '2026-10-31' });
  assert.equal(calPast.dependencies.softTtlMinutes, undefined);

  const worldMap = api.requestDependencies(new URL('https://test/insights/world-map'), today);
  assert.ok(worldMap);
  assert.equal(worldMap.dependencies.artistCountries, true);
  assert.equal(worldMap.dependencies.softTtlMinutes, 120);
});

test('softTtlMinutes reuses cache on play-only changes but invalidates immediately on structural changes', async () => {
  const api = await loadBundle();
  const { db, env, bump } = makeCacheDb();
  try {
    const plan = api.requestDependencies(new URL('https://test/bonus/dashboard?from=2026-11-27&to=2026-12-26'), '2026-12-26');
    let runs = 0;
    const get = () => api.cachedByDependencies(env, plan.key, plan.dependencies, async () => Response.json({ runs: ++runs }));

    // 1. Cold miss
    let res = await get();
    assert.equal(res.headers.get('x-cache'), 'miss');
    assert.equal(runs, 1);

    // 2. Exact hit
    res = await get();
    assert.equal(res.headers.get('x-cache'), 'hit');
    assert.equal(res.headers.get('x-cache-policy'), 'dependencies');
    assert.equal(runs, 1);

    // 3. Play-only change within 120m -> soft hit (no recompute!)
    bump('plays-day', '2026-12-26');
    res = await get();
    assert.equal(res.headers.get('x-cache'), 'hit');
    assert.equal(res.headers.get('x-cache-policy'), 'dependencies-soft');
    assert.equal(runs, 1);

    // 4. Structural change (bonus-rules toggled) -> instant miss even within 120m!
    bump('bonus-rules', '*');
    res = await get();
    assert.equal(res.headers.get('x-cache'), 'miss');
    assert.equal(runs, 2);

    // 5. Play-only change after softTtl expires -> miss
    bump('plays-day', '2026-12-26');
    db.exec("UPDATE dependency_cache SET created_at = datetime('now', '-180 minutes')");
    res = await get();
    assert.equal(res.headers.get('x-cache'), 'miss');
    assert.equal(runs, 3);
  } finally {
    db.close();
  }
});

test('playlist projection revision bump immediately invalidates cached projection', async () => {
  const api = await loadBundle();
  const { db, env, bump } = makeCacheDb();
  try {
    const plan = api.requestDependencies(new URL('https://test/settings/playlist-ranking/projection'), '2026-12-26');
    let runs = 0;
    const get = () => api.cachedByDependencies(env, plan.key, plan.dependencies, async () => Response.json({ runs: ++runs }));

    assert.equal((await get()).headers.get('x-cache'), 'miss');
    bump('plays', '*');
    // Play-only change within 30m -> soft hit
    assert.equal((await get()).headers.get('x-cache'), 'hit');
    assert.equal(runs, 1);

    // Playlist projection write -> instant miss
    await api.bumpPlaylistProjectionRevision(env.DB);
    assert.equal((await get()).headers.get('x-cache'), 'miss');
    assert.equal(runs, 2);
  } finally {
    db.close();
  }
});

test('localSyncDelta uses composite row-value lookup for rank_snapshots, aliases, and board', async () => {
  const api = await loadBundle();
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE local_sync_changes (seq INTEGER PRIMARY KEY, entity TEXT, entity_key TEXT, operation TEXT);
      CREATE TABLE rank_snapshots (kind TEXT, period TEXT, rank INTEGER, entity_id TEXT, label TEXT, source TEXT, PRIMARY KEY(kind, period, rank, source));
      CREATE TABLE aliases (key_artist TEXT, key_title TEXT, key_album TEXT, track_id TEXT, PRIMARY KEY(key_artist, key_title, key_album));
      CREATE TABLE board (period TEXT, slot TEXT, pos INTEGER, entity TEXT, PRIMARY KEY(period, slot, pos, entity));
      INSERT INTO rank_snapshots VALUES ('song', 'T11/26', 1, 'TR1', 'Song 1', 'computed');
      INSERT INTO aliases VALUES ('artist1', 'title1', 'album1', 'TR1');
      INSERT INTO board VALUES ('2026-11', 'song', 1, 'TR1');
      INSERT INTO local_sync_changes VALUES (1, 'rank_snapshots', '["song","T11/26",1,"computed"]', 'upsert');
      INSERT INTO local_sync_changes VALUES (2, 'aliases', '["artist1","title1","album1"]', 'upsert');
      INSERT INTO local_sync_changes VALUES (3, 'board', '["2026-11","song",1,"TR1"]', 'upsert');
      INSERT INTO local_sync_changes VALUES (4, 'rank_snapshots', '["song","T11/26",99,"computed"]', 'upsert');
    `);
    const env = { DB: wrapSqlite(db) };
    const delta = await api.localSyncDelta(env, new URL('https://test/local-sync/delta?after=0&limit=100&schema=2'));
    assert.equal(delta.changes.length, 4);
    assert.equal(delta.changes[0].operation, 'upsert');
    assert.equal(delta.changes[0].row.entity_id, 'TR1');
    assert.equal(delta.changes[1].operation, 'upsert');
    assert.equal(delta.changes[1].row.track_id, 'TR1');
    assert.equal(delta.changes[2].operation, 'upsert');
    assert.equal(delta.changes[2].row.entity, 'TR1');
    assert.equal(delta.changes[3].operation, 'delete');
    assert.equal(delta.changes[3].row, null);
  } finally {
    db.close();
  }
});

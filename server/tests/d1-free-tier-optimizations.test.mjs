import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

async function loadBundle() {
  const built = await build({
    stdin: {
      contents: `
        export * from './src/cacheDependencies';
        export * from './src/usage';
        export { localSyncDelta } from './src/localSync';
        export { bumpPlaylistProjectionRevision } from './src/playlistRankProjection';
        export { hasPendingReleaseScan, startReleaseScanCycle } from './src/releaseSchedule';
        export { artistDetail } from './src/artists';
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
  assert.equal(proj.dependencies.softTtlMinutes, 60);

  const bonus = api.requestDependencies(new URL('https://test/bonus/dashboard?from=2026-11-27&to=2026-12-26'), today);
  assert.ok(bonus);
  assert.equal(bonus.dependencies.bonusSettings, true);
  assert.equal(bonus.dependencies.softTtlMinutes, 360);

  const bonusPast = api.requestDependencies(new URL('https://test/bonus/dashboard?from=2026-10-01&to=2026-10-31'), today);
  assert.ok(bonusPast);
  assert.equal(bonusPast.dependencies.softTtlMinutes, undefined);

  const eras = api.requestDependencies(new URL('https://test/history/eras-input'), today);
  assert.ok(eras);
  assert.equal(eras.dependencies.albumGroups, true);
  assert.equal(eras.dependencies.softTtlMinutes, 360);

  const excess = api.requestDependencies(new URL('https://test/settings/excess-plays'), today);
  assert.ok(excess);
  assert.equal(excess.dependencies.excessPlays, true);
  assert.equal(excess.dependencies.softTtlMinutes, 120);

  const lib = api.requestDependencies(new URL('https://test/library'), today);
  assert.ok(lib);
  assert.equal(lib.dependencies.softTtlMinutes, 60);

  const notif = api.requestDependencies(new URL('https://test/notifications?limit=100'), today);
  assert.ok(notif);
  assert.equal(notif.dependencies.notifications, true);
  assert.equal(notif.dependencies.softTtlMinutes, 60);

  const calPast = api.requestDependencies(new URL('https://test/insights/calendar?from=2026-10-01&to=2026-10-31'), today);
  assert.ok(calPast);
  assert.deepEqual(calPast.dependencies.plays, { from: '2026-10-01', to: '2026-10-31' });
  assert.equal(calPast.dependencies.softTtlMinutes, undefined);

    const worldMap = api.requestDependencies(new URL('https://test/insights/world-map'), today);
  assert.ok(worldMap);
  assert.equal(worldMap.dependencies.artistCountries, true);
  assert.equal(worldMap.dependencies.softTtlMinutes, 360);

  const vnToday = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const discMemo = api.memoDependencies(`discovery-tracks:v2:${vnToday}`);
  assert.ok(discMemo);
  assert.equal(discMemo.softTtlMinutes, 360);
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
    db.exec("UPDATE dependency_cache SET created_at = datetime('now', '-400 minutes')");
    res = await get();
    assert.equal(res.headers.get('x-cache'), 'miss');
    assert.equal(runs, 3);
  } finally {
    db.close();
  }
});

test('D1 Budget Guard: conserve extends soft TTL to 24h and shed blocks cold heavy misses while serving hits', async () => {
  const api = await loadBundle();
  const { db, env, bump } = makeCacheDb();
  try {
    const plan = api.requestDependencies(new URL('https://test/settings/excess-plays'), '2026-12-27');
    let runs = 0;
    const get = (budget = 'normal') => api.cachedByDependencies(env, plan.key, plan.dependencies, async () => Response.json({ runs: ++runs }), budget);

    // Warm cache
    assert.equal((await get('normal')).headers.get('x-cache'), 'miss');
    assert.equal(runs, 1);

    // Passive library-activity bump within 120m -> soft hit
    bump('library-activity', '*');
    assert.equal((await get('normal')).headers.get('x-cache'), 'hit');
    assert.equal(runs, 1);

    // Expired past 120m, but in conserve mode -> still serves 24h soft hit!
    db.exec("UPDATE dependency_cache SET created_at = datetime('now', '-300 minutes')");
    const conserved = await get('conserve');
    assert.equal(conserved.headers.get('x-cache'), 'hit');
    assert.equal(conserved.headers.get('x-cache-policy'), 'dependencies-conserve');
    assert.equal(runs, 1);

    // In shed mode, cached entry still hits!
    const shedHit = await get('shed');
    assert.equal(shedHit.status, 200);
    assert.equal(shedHit.headers.get('x-cache'), 'hit');
    assert.equal(runs, 1);

    // Structural change -> in shed mode, serves newest cached body (budget-stale 200) instead of erroring!
    bump('excess-plays', '*');
    const shedStale = await get('shed');
    assert.equal(shedStale.status, 200);
    assert.equal(shedStale.headers.get('x-cache-policy'), 'budget-stale');
    assert.equal(runs, 1);

    // Brand-new route with NO cached entry at all -> 503 d1_budget_guard (protects 5M cap!)
    const brandNew = api.requestDependencies(new URL('https://test/history/eras-input'), '2026-12-27');
    const shedMiss = await api.cachedByDependencies(env, brandNew.key, brandNew.dependencies, async () => Response.json({ ok: true }), 'shed');
    assert.equal(shedMiss.status, 503);
    assert.equal((await shedMiss.json()).error, 'd1_budget_guard');

    // Realtime sessions route is NEVER blocked by shed mode!
    const sessionsPlan = api.requestDependencies(new URL('https://test/insights/sessions?from=2026-12-20&to=2026-12-27'), '2026-12-27');
    const sessRes = await api.cachedByDependencies(env, sessionsPlan.key, sessionsPlan.dependencies, async () => Response.json({ ok: true }), 'shed');
    assert.equal(sessRes.status, 200);

    // Cold heavy asOf=past historical route IS blocked in shed mode to prevent 5M overflow!
    const pastPlan = api.requestDependencies(new URL('https://test/ratings?asOf=2026-10-31'), '2026-12-27');
    const pastRes = await api.cachedByDependencies(env, pastPlan.key, pastPlan.dependencies, async () => Response.json({ ok: true }), 'shed');
    assert.equal(pastRes.status, 503);
  } finally {
    db.close();
  }
});

test('all new settings, affinity, integrity, and day routes have exact dependency plans and instant invalidation', async () => {
  const api = await loadBundle();
  const { db, env, bump } = makeCacheDb();
  try {
    const today = '2026-12-29';
    for (const [path, expectSoft] of [
      ['/insights/affinity-alltime', 360],
      ['/insights/affinity-history', 360],
      ['/integrity/report', 360],
      ['/overview?scope=2026-12', 60],
      ['/overview?scope=2026', 60],
      ['/history/day?date=2026-12-28', undefined],
      ['/settings/random-playback', undefined],
      ['/settings/album-favorites', undefined],
      ['/settings/song-merges', undefined],
      ['/library/title-rules', undefined],
    ]) {
      const plan = api.requestDependencies(new URL('https://test' + path), today);
      assert.ok(plan, `missing plan for ${path}`);
      assert.equal(plan.dependencies.softTtlMinutes, expectSoft, `softTtl mismatch for ${path}`);
    }

    // Settings routes invalidate in 0s on their exact revision bump and are NOT blocked by shed mode
    const rp = api.requestDependencies(new URL('https://test/settings/random-playback'), today);
    let runs = 0;
    const getRp = (budget = 'normal') => api.cachedByDependencies(env, rp.key, rp.dependencies, async () => Response.json({ runs: ++runs }), budget);
    assert.equal((await getRp('shed')).status, 200);
    assert.equal((await getRp('shed')).headers.get('x-cache'), 'hit');
    bump('random-playback', '*');
    assert.equal((await getRp('shed')).headers.get('x-cache'), 'miss');
    assert.equal(runs, 2);
  } finally {
    db.close();
  }
});

test('budgetMode enforces both 3.5M/4.2M read limits and 80K write limit', async () => {
  const api = await loadBundle();
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE usage_daily (day TEXT PRIMARY KEY, rows_read INTEGER, rows_written INTEGER, requests INTEGER, cron_runs INTEGER);');
    const today = new Date().toISOString().slice(0, 10);

    api.resetDailyUsageCache();
    db.prepare('INSERT INTO usage_daily VALUES (?, 100000, 85000, 50, 1)').run(today);
    assert.equal(await api.budgetMode(wrapSqlite(db)), 'shed');

    api.resetDailyUsageCache();
    db.prepare('UPDATE usage_daily SET rows_read = 3600000, rows_written = 10000 WHERE day = ?').run(today);
    assert.equal(await api.budgetMode(wrapSqlite(db)), 'conserve');

    api.resetDailyUsageCache();
    db.prepare('UPDATE usage_daily SET rows_read = 1200000, rows_written = 10000 WHERE day = ?').run(today);
    assert.equal(await api.budgetMode(wrapSqlite(db)), 'normal');
  } finally {
    db.close();
  }
});

test('hasPendingReleaseScan returns false when idle/done and true when cursor is active (Queue-free Cron)', async () => {
  const api = await loadBundle();
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE discovery_cache (key TEXT PRIMARY KEY, body TEXT, expires INTEGER);');
    const env = { DB: wrapSqlite(db) };
    // Empty -> not pending
    assert.equal(await api.hasPendingReleaseScan(env), false);

    // Active cursor -> pending
    const active = { cursor: '9~0', failed: [], checked: 9, total: 143, cycleStartedAt: '2026-12-29T00:30:00Z', updatedAt: '2026-12-29T00:30:05Z' };
    db.prepare('INSERT OR REPLACE INTO discovery_cache VALUES (?, ?, ?)').run('release-scan-state:v1', JSON.stringify(active), Date.now() + 3_600_000);
    assert.equal(await api.hasPendingReleaseScan(env), true);

    // Completed -> not pending (Cron exits in 1 row read!)
    const done = { cursor: null, failed: [], checked: 143, total: 143, cycleStartedAt: '2026-12-29T00:30:00Z', updatedAt: '2026-12-29T02:10:00Z', completedAt: '2026-12-29T02:10:00Z' };
    db.prepare('INSERT OR REPLACE INTO discovery_cache VALUES (?, ?, ?)').run('release-scan-state:v1', JSON.stringify(done), Date.now() + 3_600_000);
    assert.equal(await api.hasPendingReleaseScan(env), false);
  } finally {
    db.close();
  }
});

test('artistDetail exits immediately with null for non-library artist without running heavy rank queries', async () => {
  const api = await loadBundle();
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE tracks (id TEXT PRIMARY KEY, artist TEXT, album_artist TEXT);');
    db.exec("INSERT INTO tracks VALUES ('TR1', 'In Flames', 'In Flames');");
    // Deliberately omit plays/bonus/rank tables: if artistDetail tries to run artistRanks/songsAt, it will throw!
    const env = { DB: wrapSqlite(db), LASTFM_FROM: '2024-12-02' };
    const result = await api.artistDetail(env, 'Flowerleaf', '2026-12-30');
    assert.equal(result, null);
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

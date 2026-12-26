import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const built = await build({
  stdin: {
    contents: `export { localSyncDelta, localSyncManifest, localSyncSnapshot, localSyncTables } from './src/localSync';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const app = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

function fixture(options = {}) {
  const db = new DatabaseSync(':memory:');
  for (const file of fs.readdirSync('migrations').filter(file => file.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync('migrations/' + file, 'utf8'));
  }
  const prepare = sql => {
    const execute = values => {
      const statement = db.prepare(sql);
      return {
        async all() { return { results: statement.all(...values) }; },
        async first() { return statement.get(...values) ?? null; },
        async run() {
          const result = statement.run(...values);
          return { success: true, meta: { changes: result.changes } };
        },
      };
    };
    return {
      ...execute([]),
      bind(...values) {
        if (options.maxBindings && values.length > options.maxBindings) {
          throw new Error(`too many bound parameters: ${values.length}`);
        }
        return execute(values);
      },
    };
  };
  return { db, env: { DB: { prepare }, LASTFM_FROM: '2024-12-02' } };
}

const url = (path, query = '') => new URL(`https://example.test${path}${query}`);

test('manifest covers the complete canonical local mirror with a durable checksum', async () => {
  const { db, env } = fixture();
  try {
    db.exec(`INSERT INTO tracks(id,title,artist,plays_to_12_2024) VALUES ('T1','One','Artist',9);
      INSERT INTO plays(source,played_at,play_date,title,artist,track_id) VALUES ('lastfm',100,'2026-11-25','One','Artist','T1');`);
    const manifest = await app.localSyncManifest(env);
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.lastfmFrom, '2024-12-02');
    assert.deepEqual(manifest.tables.map(row => row.entity), app.localSyncTables);
    assert.equal(manifest.tables.find(row => row.entity === 'tracks').rows, 1);
    assert.equal(manifest.tables.find(row => row.entity === 'plays').rows, 1);
    assert.match(manifest.checksum, /^[a-f0-9]{64}$/);
    assert.ok(manifest.cursor >= 2);
  } finally { db.close(); }
});

test('snapshot pages resume by transport cursor without leaking rowid', async () => {
  const { db, env } = fixture();
  try {
    db.exec(`INSERT INTO tracks(id,title,artist,plays_to_12_2024) VALUES
      ('T1','One','Artist',9),('T2','Two','Artist',8),('T3','Three','Artist',7);`);
    const first = await app.localSyncSnapshot(env, url('/local-sync/snapshot', '?table=tracks&limit=2'));
    assert.equal(first.table, 'tracks');
    assert.equal(first.rows.length, 2);
    assert.equal(first.hasMore, true);
    assert.equal('__sync_cursor' in first.rows[0], false);
    assert.match(first.checksum, /^[a-f0-9]{64}$/);

    const second = await app.localSyncSnapshot(env, url('/local-sync/snapshot', `?table=tracks&limit=2&after=${first.next}`));
    assert.deepEqual(second.rows.map(row => row.id), ['T3']);
    assert.equal(second.hasMore, false);
    assert.ok(second.next > first.next);
  } finally { db.close(); }
});

test('delta collapses repeated changes and emits deletes for rows no longer present', async () => {
  const { db, env } = fixture();
  try {
    const base = db.prepare('SELECT COALESCE(MAX(seq),0) cursor FROM local_sync_changes').get().cursor;
    db.exec(`INSERT INTO tracks(id,title,artist) VALUES ('gone','Gone','Artist');
      UPDATE tracks SET title='Gone 2' WHERE id='gone';
      DELETE FROM tracks WHERE id='gone';
      INSERT INTO tracks(id,title,artist,plays_to_12_2024) VALUES ('keep','Keep','Artist',12);
      UPDATE tracks SET title='Kept' WHERE id='keep';`);

    const delta = await app.localSyncDelta(env, url('/local-sync/delta', `?after=${base}&limit=100`));
    const gone = delta.changes.find(change => change.entity === 'tracks' && change.key === 'gone');
    const keep = delta.changes.find(change => change.entity === 'tracks' && change.key === 'keep');
    assert.deepEqual({ operation: gone.operation, row: gone.row }, { operation: 'delete', row: null });
    assert.equal(keep.operation, 'upsert');
    assert.equal(keep.row.title, 'Kept');
    assert.equal(keep.row.plays_to_12_2024, 12);
    assert.ok(delta.next > base);
    assert.equal(delta.hasMore, false);
    assert.match(delta.checksum, /^[a-f0-9]{64}$/);
  } finally { db.close(); }
});

test('delta chunks row lookups at the D1 100-bound-parameter limit', async () => {
  const { db, env } = fixture({ maxBindings: 100 });
  try {
    const base = db.prepare('SELECT cursor FROM local_sync_manifest_state WHERE id=1').get().cursor;
    const insert = db.prepare('INSERT INTO tracks(id,title,artist) VALUES (?,?,?)');
    for (let index = 0; index < 150; index += 1) insert.run(`T${index}`, `Song ${index}`, 'Artist');
    const delta = await app.localSyncDelta(env, url('/local-sync/delta', `?after=${base}&limit=200`));
    assert.equal(delta.changes.length, 150);
    assert.equal(delta.changes.every(change => change.operation === 'upsert'), true);
  } finally { db.close(); }
});

test('manifest row counts and cursor follow inserts and deletes without table scans', async () => {
  const { db, env } = fixture();
  try {
    db.exec("INSERT INTO tracks(id,title,artist) VALUES ('T1','One','Artist'),('T2','Two','Artist')");
    const inserted = await app.localSyncManifest(env);
    assert.equal(inserted.tables.find(row => row.entity === 'tracks').rows, 2);
    const insertedCursor = inserted.cursor;
    db.exec("DELETE FROM tracks WHERE id='T1'");
    const deleted = await app.localSyncManifest(env);
    assert.equal(deleted.tables.find(row => row.entity === 'tracks').rows, 1);
    assert.ok(deleted.cursor > insertedCursor);
    const source = fs.readFileSync('src/localSync.ts', 'utf8');
    const manifestSource = source.slice(source.indexOf('export async function localSyncManifest'), source.indexOf('/**', source.indexOf('export async function localSyncManifest')));
    assert.doesNotMatch(manifestSource, /COUNT\s*\(\s*\*\s*\)/i);
  } finally { db.close(); }
});

test('manifest row counts stay exact when an existing row is INSERT OR REPLACE-ed', async () => {
  const { db, env } = fixture();
  try {
    const before = db.prepare('SELECT COUNT(*) count FROM settings').get().count;
    db.exec("INSERT INTO settings(key,value) VALUES ('presentation','one')");
    db.exec("INSERT OR REPLACE INTO settings(key,value) VALUES ('presentation','two')");
    const manifest = await app.localSyncManifest(env);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM settings').get().count, before + 1);
    assert.equal(manifest.tables.find(row => row.entity === 'settings').rows, before + 1);

    db.exec("INSERT OR REPLACE INTO settings(key,value) VALUES ('ranking','three')");
    const inserted = await app.localSyncManifest(env);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM settings').get().count, before + 2);
    assert.equal(inserted.tables.find(row => row.entity === 'settings').rows, before + 2);
  } finally { db.close(); }
});

test('manifest play count ignores duplicate Last.fm inserts and still counts distinct native events', async () => {
  const { db, env } = fixture();
  try {
    db.exec(`INSERT INTO plays(source,played_at,play_date,title,artist,lastfm_uts)
      VALUES ('lastfm',100,'2026-11-25','One','Artist',100);`);
    const first = await app.localSyncManifest(env);
    const firstCount = first.tables.find(row => row.entity === 'plays').rows;
    const firstCursor = first.cursor;

    db.exec(`INSERT OR IGNORE INTO plays(source,played_at,play_date,title,artist,lastfm_uts)
      VALUES ('lastfm',100,'2026-11-25','One','Artist',100);`);
    const ignored = await app.localSyncManifest(env);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM plays').get().count, 1);
    assert.equal(ignored.tables.find(row => row.entity === 'plays').rows, firstCount);
    assert.equal(ignored.cursor, firstCursor, 'an ignored row must not emit a delta');

    db.exec(`INSERT OR IGNORE INTO plays(source,played_at,play_date,title,artist,native_event_id)
      VALUES ('native',200,'2026-11-25','Same title','Artist','native-1');
      INSERT OR IGNORE INTO plays(source,played_at,play_date,title,artist,native_event_id)
      VALUES ('native',201,'2026-11-25','Same title','Artist','native-2');`);
    const native = await app.localSyncManifest(env);
    assert.equal(db.prepare('SELECT COUNT(*) count FROM plays').get().count, 3);
    assert.equal(native.tables.find(row => row.entity === 'plays').rows, firstCount + 2);
  } finally { db.close(); }
});

test('local snapshot routes are not available to the shared read-only preview token', () => {
  const source = fs.readFileSync('src/index.ts', 'utf8');
  const auth = source.slice(source.indexOf('const USER_ONLY_GETS'), source.indexOf('function authorized'));
  for (const path of ['/local-sync/manifest', '/local-sync/snapshot', '/local-sync/delta']) {
    assert.match(auth, new RegExp(path.replaceAll('/', '\\/')));
  }
});

test('invalid snapshot table is rejected before interpolating SQL', async () => {
  const { db, env } = fixture();
  try {
    assert.deepEqual(
      await app.localSyncSnapshot(env, url('/local-sync/snapshot', '?table=tracks%3BDROP%20TABLE%20tracks')),
      { error: 'invalid_table' },
    );
    assert.equal(db.prepare("SELECT COUNT(*) count FROM tracks").get().count, 0);
  } finally { db.close(); }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/today.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { dailyThisWeek, pendingReconciliationPlays, recentPlays } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const positional = (sql, values) => {
  const args = [];
  const query = sql.replace(/\?(\d+)/g, (_, number) => {
    args.push(values[Number(number) - 1]);
    return '?';
  });
  return { query, args };
};

test('weekday average excludes historical dates with fewer than three linked plays', async () => {
  const db = new DatabaseSync(':memory:');
  for (const file of fs.readdirSync('migrations').filter(file => file.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync('migrations/' + file, 'utf8'));
  }
  db.prepare(`INSERT INTO tracks
    (id,title,artist,album_artist,album,genre,date_added,plays_to_12_2024,artist_id,album_id,genre_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run('TR1', 'Song', 'Artist', 'Artist', 'Album', 'Rock', '2024-01-01', 0, 'AT1', 'AB1', 'GE1');
  const insert = db.prepare(`INSERT INTO plays (source,play_date,title,artist,track_id) VALUES ('lastfm',?,?,?,?)`);
  let id = 0;
  const add = (date, count) => {
    for (let i = 0; i < count; i++) insert.run(date, `Song ${id++}`, 'Artist', 'TR1');
  };
  add('2026-09-28', 8);
  add('2026-10-05', 10);
  add('2026-10-12', 2);
  add('2026-10-19', 8);
  add('2026-09-29', 6);
  add('2026-10-06', 4);
  add('2026-10-13', 1);
  add('2026-10-20', 6);

  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              async all() {
                const { query, args } = positional(sql, values);
                return { results: db.prepare(query).all(...args) };
              },
            };
          },
        };
      },
    },
  };

  try {
    const result = await dailyThisWeek(env, '2026-10-20');
    assert.equal(result[0].average, 9);
    assert.equal(result[1].average, 5);
    assert.equal(result[0].plays, 8);
    assert.equal(result[1].plays, 6);
    assert.equal(result[0].rawPlays, 8);
    assert.equal(result[0].bonusPlays, 0);
    assert.equal(result[0].effectivePlays, 8);
  } finally {
    db.close();
  }
});

test('recent plays merge native and Last.fm rows and expose N/M/L/OK reconciliation status', async () => {
  const db = new DatabaseSync(':memory:');
  for (const file of fs.readdirSync('migrations').filter(file => file.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync('migrations/' + file, 'utf8'));
  }
  db.exec(`
    INSERT INTO tracks(id,title,artist,album_artist,album,plays_to_12_2024) VALUES
      ('TR1','Matched','Artist','Artist','Album',0),
      ('TR2','Native only','Artist','Artist','Album',0),
      ('TR3','Last.fm only','Artist','Artist','Album',0),
      ('TR4','Reviewed','Artist','Artist','Album',0);
    INSERT INTO plays(source,played_at,play_date,hour,minute,title,artist,album,track_id,lastfm_uts,native_event_id,completed_at,native_device) VALUES
      ('lastfm',1000,'2026-11-25',7,0,'Matched','Artist','Album','TR1',1000,NULL,NULL,NULL),
      ('native',1000,'2026-11-25',7,0,'Matched','Artist','Album','TR1',1000,'native-matched-01',1240,'ios'),
      ('native',900,'2026-11-25',6,58,'Native only','Artist','Album','TR2',NULL,'native-only-0001',1140,'mac'),
      ('lastfm',800,'2026-11-25',6,56,'Last.fm only','Artist','Album','TR3',800,NULL,NULL,NULL);
    INSERT INTO plays(source,played_at,play_date,hour,minute,title,artist,album,track_id,native_event_id,native_device,reconciliation_reviewed_at) VALUES
      ('native',700,'2026-11-25',6,54,'Reviewed','Artist','Album','TR4','native-reviewed-01','ios',datetime('now'));
  `);
  const env = { DB: { prepare(sql) { return { bind(...values) { return { async all() {
    const { query, args } = positional(sql, values);
    return { results: db.prepare(query).all(...args) };
  } }; } }; } } };
  try {
    const rows = await recentPlays(env, 10);
    assert.deepEqual(rows.map(row => [row.title, row.reconciliation_status]), [
      ['Matched', 'M'], ['Native only', 'N'], ['Last.fm only', 'L'], ['Reviewed', 'O'],
    ]);
    assert.equal(rows.find(row => row.title === 'Native only')?.native_device, 'mac');
    db.prepare("UPDATE sync_state SET value='0' WHERE key='play_reconciliation_started_at'").run();
    const pending = await pendingReconciliationPlays(env);
    assert.deepEqual(pending.map(row => [row.title, row.reconciliation_status]), [
      ['Native only', 'N'], ['Last.fm only', 'L'],
    ]);
    const onePending = await pendingReconciliationPlays(env, 1);
    assert.equal(onePending.length, 1);
    assert.equal(onePending[0].title, 'Native only');
  } finally {
    db.close();
  }
});

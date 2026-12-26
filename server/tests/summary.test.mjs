import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/summary.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { summary } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const positional = (sql, values) => {
  const args = [];
  const query = sql.replace(/\?(\d+)/g, (_, number) => {
    args.push(values[Number(number) - 1]);
    return '?';
  });
  return { query, args };
};

test('summary compares week and month progress with the same point in the previous period', async () => {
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
  add('2026-09-01', 1);
  add('2024-05-06', 8);
  add('2024-05-07', 7);
  add('2024-05-08', 6);
  add('2026-09-10', 3);
  add('2026-09-25', 6);
  add('2026-10-01', 4);
  add('2026-10-12', 1);
  add('2026-10-13', 1);
  add('2026-10-14', 3);
  add('2026-10-19', 2);
  add('2026-10-20', 2);

  const env = {
    LASTFM_FROM: '2025-01-01',
    DB: {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              async first() {
                const { query, args } = positional(sql, values);
                return db.prepare(query).get(...args);
              },
            };
          },
        };
      },
    },
  };

  try {
    const result = await summary(env, '2026-10-20');
    assert.equal(result.week.plays, 4);
    assert.equal(result.week.previousPlays, 5);
    assert.equal(result.week.change, -20);
    assert.equal(result.week.progressPreviousPlays, 2);
    assert.equal(result.week.progressChange, 100);
    assert.equal(result.month.plays, 13);
    assert.equal(result.month.previousPlays, 10);
    assert.equal(result.month.change, 30);
    assert.equal(result.month.progressPreviousPlays, 4);
    assert.equal(result.month.progressChange, 225);
    assert.equal(result.week.rawPlays, 4);
    assert.equal(result.week.bonusPlays, 0);
    assert.equal(result.week.effectivePlays, 4);
    assert.equal(result.total.rawPlays, result.total.plays);
    assert.equal(result.total.effectivePlays, result.total.plays);
    assert.equal(result.week.peakProgressPlays, 15);
    assert.equal(result.month.peakProgressPlays, 21);
  } finally {
    db.close();
  }
});


import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['src/library.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { addTitleRules } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

function fakeDb() {
  const tracks = [
    { id: 'TR1', title: 'Same Title', key_artist: 'artist one', key_album_artist: 'artist one', artist: 'Artist One' },
    { id: 'TR2', title: 'Same Title', key_artist: 'artist two', key_album_artist: 'artist two', artist: 'Artist Two' },
  ];
  const aliases = [];
  const plays = [{ source: 'lastfm', title: 'Old Scrobble', artist: 'Artist Two', track_id: 'TR1', match_tried: 0 }];

  const prepare = sql => {
    const statement = {
      args: [],
      bind(...args) { this.args = args; return this; },
      async all() {
        if (sql.includes('FROM tracks WHERE id = ?1')) {
          return { results: tracks.filter(track => track.id === this.args[0]) };
        }
        throw new Error(`Unexpected all(): ${sql}`);
      },
      async run() {
        if (sql.includes('INSERT OR REPLACE INTO aliases')) {
          aliases.push({ artist: this.args[0], title: this.args[1], track_id: this.args[2] });
          return { meta: { changes: 1 } };
        }
        if (sql.includes('UPDATE plays SET track_id')) {
          let changes = 0;
          for (const play of plays) {
            if (play.source === 'lastfm' && play.title.toLowerCase() === this.args[1]
              && [this.args[2], this.args[3]].includes(play.artist.toLowerCase()) && play.track_id !== this.args[0]) {
              play.track_id = this.args[0];
              play.match_tried = 1;
              changes++;
            }
          }
          return { meta: { changes } };
        }
        throw new Error(`Unexpected run(): ${sql}`);
      },
    };
    return statement;
  };

  return {
    db: { prepare, batch: statements => Promise.all(statements.map(statement => statement.run())) },
    aliases,
    plays,
  };
}

test('title rule track_id selects the exact duplicate-title track and relinks old plays', async () => {
  const state = fakeDb();
  const results = await addTitleRules({ DB: state.db }, [{ from: 'Old Scrobble', track_id: 'TR2' }]);

  assert.deepEqual(results, [{
    from: 'Old Scrobble', to: 'Same Title', status: 'ok', track_id: 'TR2', artist: 'Artist Two', relinked: 1,
  }]);
  assert.deepEqual(state.aliases, [{ artist: 'artist two', title: 'old scrobble', track_id: 'TR2' }]);
  assert.equal(state.plays[0].track_id, 'TR2');
  assert.equal(state.plays[0].match_tried, 1);
});

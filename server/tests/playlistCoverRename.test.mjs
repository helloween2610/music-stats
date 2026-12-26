import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

test('existing and newly saved covers follow device-local playlist IDs across roster syncs', () => {
  const db = new DatabaseSync(':memory:');
  function migrate(name) {
    db.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  }
  migrate('0041_playlist_rank_device_projections.sql');
  migrate('0042_playlist_custom_covers.sql');
  function sync(device, rows) {
    const payload = rows.map(([localId, name]) => ({localId, name, nameKey:name.toLowerCase()}));
    db.prepare(`INSERT INTO playlist_rank_device_projections(device_id,platform,revision,payload_json,submitted_at)
      VALUES(?, 'mac', 'r', ?, 1) ON CONFLICT(device_id) DO UPDATE SET payload_json=excluded.payload_json`)
      .run(device, JSON.stringify(payload));
  }
  const save = (key, art) => db.prepare('INSERT INTO playlist_custom_covers VALUES(?,?,?,?,?,?,?,?,?)')
    .run(key,key,art,'image/jpeg','prompt','model','model',null,'initial');
  const art = key => db.prepare('SELECT image_base64 FROM playlist_custom_covers WHERE playlist_key=?').get(key)?.image_base64;
  sync('mac', [['A','Female']]);
  save('female','original');
  migrate('0044_playlist_cover_renames.sql');
  sync('phone', [['B','Female']]);
  sync('mac', []);
  sync('mac', [['A','Sirens']]);
  assert.equal(art('sirens'),'original');
  assert.equal(art('female'),undefined);
  sync('phone', [['B','Sirens']]);
  sync('phone', [['B','Voices'],['X','Other']]);
  assert.equal(art('voices'),'original');
  save('other','separate');
  sync('phone', [['B','Other']]);
  assert.equal(art('other'),'separate');
  assert.equal(art('voices'),'original');
  sync('tablet', [['1','Twins'],['2','Twins']]);
  save('twins','ambiguous');
  sync('tablet', [['1','First'],['2','Second']]);
  assert.equal(art('twins'),'ambiguous');
  assert.equal(art('first'),undefined);
  db.close();
});

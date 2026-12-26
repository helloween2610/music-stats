import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const built = await build({
  entryPoints:['src/baselineSync.ts'],
  bundle:true,
  write:false,
  platform:'node',
  format:'esm',
});
const app = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
const workerSource = fs.readFileSync('src/index.ts','utf8');

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync('migrations/0001_init.sql','utf8'));
  db.exec(fs.readFileSync('migrations/0002_match_keys.sql','utf8'));
  db.exec(fs.readFileSync('migrations/0005_library_sync.sql','utf8'));
  const wrap = query => ({
    bind(...values) {
      const args=[];
      const sql=query.replace(/\?(\d+)/g,(_,n)=>{args.push(values[Number(n)-1]);return '?';});
      return {
        async all(){return {results:db.prepare(sql).all(...args)};},
        async first(){return db.prepare(sql).get(...args) ?? null;},
        async run(){return {meta:db.prepare(sql).run(...args)};},
      };
    },
  });
  return {db,env:{LASTFM_FROM:'2024-12-02',DB:{prepare:wrap}}};
}

function seed(db) {
  db.exec(`INSERT INTO tracks
    (id,title,artist,album_artist,album,apple_plays,plays_to_12_2024,key_title,key_artist,key_album_artist,key_album,in_library)
    VALUES
    ('OK','Normal Song','Artist','Artist','Album',10,2,'normal song','artist','artist','album',1),
    ('ARCH_TITLE','Song Archive','Artist','Artist','Album',10,0,'song archive','artist','artist','album',1),
    ('ARCH_ALBUM','Song','Artist','Artist','Archive Collection',10,0,'song','artist','artist','archive collection',1),
    ('SOURCE','Lord Hypnos','In Flames','In Flames','The Jester Race',20,0,'lord hypnos','in flames','in flames','the jester race',1),
    ('TARGET','Lord Hypnos 1.1','In Flames','In Flames','The Jester Race',8,2,'lord hypnos 11','in flames','in flames','the jester race',1),
    ('EVEN','Already Even','Artist','Artist','Album',5,3,'already even','artist','artist','album',1),
    ('GONE','Gone Song','Artist','Artist','Album',20,0,'gone song','artist','artist','album',0);
    INSERT INTO aliases(key_artist,key_title,key_album,track_id,origin)
      VALUES ('in flames','lord hypnos','', 'TARGET','rule');
    INSERT INTO plays(source,played_at,play_date,title,artist,track_id) VALUES
      ('lastfm',1,'2024-12-01','Normal Song','Artist','OK'),
      ('lastfm',2,'2024-12-02','Normal Song','Artist','OK'),
      ('lastfm',3,'2025-01-02','Normal Song','Artist','OK'),
      ('lastfm',4,'2025-01-03','Normal Song','Artist','OK'),
      ('lastfm',5,'2025-01-03','Lord Hypnos 1.1','In Flames','TARGET'),
      ('lastfm',6,'2025-01-03','Already Even','Artist','EVEN'),
      ('lastfm',7,'2025-01-04','Already Even','Artist','EVEN');`);
}

test('baseline sync applies only positive eligible Apple minus baseline and Last.fm differences',async()=>{
  const {db,env}=fixture();
  try {
    seed(db);
    const preview=await app.previewBaselineSync(env);
    assert.deepEqual(preview.items.map(item=>[item.track_id,item.increment,item.baseline_before,item.baseline_after]),[
      ['OK',5,2,7],
      ['TARGET',5,2,7],
    ]);
    assert.equal(preview.tracks,2);
    assert.equal(preview.plays,10);

    const applied=await app.applyBaselineSync(env);
    assert.deepEqual(applied,preview);
    assert.equal(db.prepare("SELECT plays_to_12_2024 FROM tracks WHERE id='OK'").get().plays_to_12_2024,7);
    assert.equal(db.prepare("SELECT plays_to_12_2024 FROM tracks WHERE id='TARGET'").get().plays_to_12_2024,7);
    assert.equal(db.prepare("SELECT plays_to_12_2024 FROM tracks WHERE id='SOURCE'").get().plays_to_12_2024,0);
    assert.equal(db.prepare("SELECT plays_to_12_2024 FROM tracks WHERE id='ARCH_TITLE'").get().plays_to_12_2024,0);
    assert.equal(db.prepare("SELECT plays_to_12_2024 FROM tracks WHERE id='ARCH_ALBUM'").get().plays_to_12_2024,0);
    assert.equal(db.prepare("SELECT plays_to_12_2024 FROM tracks WHERE id='GONE'").get().plays_to_12_2024,0);

    assert.deepEqual(await app.applyBaselineSync(env),{items:[],tracks:0,plays:0});
  } finally {db.close();}
});

test('production route keeps baseline preview read-only and retires automatic writes',()=>{
  assert.match(workerSource, /error: "baseline_sync_retired"/);
  assert.doesNotMatch(workerSource, /applyBaselineSync\(env\)/);
  assert.doesNotMatch(workerSource, /USER_POSTS[^\n]+\/library\/baseline-sync/);
});

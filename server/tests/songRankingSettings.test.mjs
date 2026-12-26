import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const built = await build({
  stdin:{contents:`export { allTimeChart } from './src/alltime'; export { periodSongRank } from './src/periodRank'; export { getSongRankingWeight, saveSongNoRating, saveSongRankingWeight, saveSongStopRating } from './src/songRankingSettings';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,platform:'node',format:'esm',
});
const app = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

function fixture() {
  const db = new DatabaseSync(':memory:');
  for(const file of fs.readdirSync('migrations').filter(file=>file.endsWith('.sql')).sort())db.exec(fs.readFileSync('migrations/'+file,'utf8'));
  const wrap = sql => ({
    bind(...values) {
      const args=[];
      const query=sql.replace(/\?(\d+)/g,(_,n)=>{args.push(values[Number(n)-1]);return '?';});
      return {
        async all(){return {results:db.prepare(query).all(...args)};},
        async first(){return db.prepare(query).get(...args) ?? null;},
        async run(){const result=db.prepare(query).run(...args);return {success:true,meta:{changes:result.changes}};},
      };
    },
  });
  return {db,env:{LASTFM_FROM:'2024-12-02',DB:{prepare:wrap}}};
}

test('All time starts at three raw plays for short, long and weighted songs',async()=>{
  const {db,env}=fixture();
  try {
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,plays_to_12_2024,rank_weight_override) VALUES
      ('zero','Zero','Artist',200,0,1),('one','One','Artist',200,1,1),
      ('two','Two long','Artist',1200,2,1),('three','Three','Artist',200,3,1),
      ('long','Three long','Artist',1200,3,1),('weighted','Weighted','Artist',200,3,.75),
      ('arch','Song ARCHIVE','Artist',200,100,1),('archAlbum','Song','Artist',200,100,1),
      ('mono','MONO exception','MONO',600,3,1);
      UPDATE tracks SET album='Old Archive_' WHERE id='archAlbum';
      UPDATE tracks SET album_artist='MONO' WHERE id='mono';`);
    const rows=await app.allTimeChart(env,'at','2026-10-24',100);
    assert.deepEqual(rows.map(r=>r.track_id).sort(),['long','mono','three','weighted']);
    assert.equal(rows.find(r=>r.track_id==='weighted').plays,3);
  } finally {db.close();}
});

test('Stop rating can be toggled while preserving other comments and its last-play cutoff',async()=>{
  const {db,env}=fixture();
  try {
    db.exec(`INSERT INTO tracks(id,title,artist,comments,last_played) VALUES ('TR1','Song','Artist','Instru. - Ballad','2026-09-24T16:25')`);
    const enabled=await app.saveSongStopRating(env,'TR1',true);
    assert.equal(enabled.stop_rating,1);
    assert.equal(enabled.stop_rating_at,'2026-09-24T16:25');
    assert.equal(db.prepare("SELECT comments FROM tracks WHERE id='TR1'").get().comments,'Stop rating - Instru. - Ballad');
    db.exec("UPDATE tracks SET last_played='2026-10-01T10:00' WHERE id='TR1'");
    assert.equal((await app.getSongRankingWeight(env,'TR1')).stop_rating_at,'2026-09-24T16:25');
    const disabled=await app.saveSongStopRating(env,'TR1',false);
    assert.equal(disabled.stop_rating,0);
    assert.equal(disabled.stop_rating_at,null);
    assert.equal(db.prepare("SELECT comments FROM tracks WHERE id='TR1'").get().comments,'Instru. - Ballad');
  } finally {db.close();}
});

test('three-play boundary uses baseline plus logged plays and respects the asOf date',async()=>{
  const {db,env}=fixture();
  try {
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,plays_to_12_2024) VALUES ('a','Song','Artist',300,2);
      INSERT INTO plays(source,played_at,play_date,title,artist,track_id) VALUES
      ('lastfm',1,'2026-10-24','Song','Artist','a');`);
    assert.equal((await app.allTimeChart(env,'at','2026-10-23',100)).length,0);
    assert.equal((await app.allTimeChart(env,'at','2026-10-24',100))[0].plays,3);
    assert.equal((await app.allTimeChart(env,'ft0424','2026-10-24',100)).length,0);
  } finally {db.close();}
});

test('contextual songs keep raw totals but rank with the selected percentage', async () => {
  const {db,env}=fixture();
  try {
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,plays_to_12_2024,rank_weight,rank_weight_custom)
      VALUES ('TR1','Regular','Artist',200,100,1,1),('TR2','Contextual','Artist',200,120,1,.8);`);
    const rows=await app.allTimeChart(env,'at','2026-10-16',10);
    assert.deepEqual(rows.map(r=>[r.track_id,r.rank,r.plays,r.level,r.rank_weight]),[
      ['TR1',1,100,12,1],['TR2',2,120,10,.8],
    ]);
  } finally {db.close();}
});

test('contextual weight applies to period rank and can be toggled', async () => {
  const {db,env}=fixture();
  try {
    db.exec(`INSERT INTO tracks(id,title,artist,album_artist,album,duration_s,plays_to_12_2024,rank_weight)
      VALUES ('TR1','Regular','Artist','Artist','Album',200,0,1),('TR2','Contextual','Artist','Artist','Album',200,0,1);
      INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id) VALUES
      ('lastfm',1,'2026-10-01','Regular','Artist','Album','TR1'),
      ('lastfm',2,'2026-10-01','Regular','Artist','Album','TR1'),
      ('lastfm',3,'2026-10-01','Regular','Artist','Album','TR1'),
      ('lastfm',4,'2026-10-01','Regular','Artist','Album','TR1'),
      ('lastfm',5,'2026-10-01','Contextual','Artist','Album','TR2'),
      ('lastfm',6,'2026-10-01','Contextual','Artist','Album','TR2'),
      ('lastfm',7,'2026-10-01','Contextual','Artist','Album','TR2'),
      ('lastfm',8,'2026-10-01','Contextual','Artist','Album','TR2'),
      ('lastfm',9,'2026-10-01','Contextual','Artist','Album','TR2');`);
    assert.equal((await app.saveSongRankingWeight(env,'TR2',.75)).weight,.75);
    assert.equal((await app.getSongRankingWeight(env,'TR2')).weight,.75);
    const rows=await app.periodSongRank(env,'month','2026-10-01','2026-10-31',10);
    assert.deepEqual(rows.map(r=>[r.track_id,r.rank,r.plays]),[['TR1',1,4],['TR2',2,5]]);
    assert.equal((await app.saveSongRankingWeight(env,'TR2',.25)).weight,.25);
    assert.equal((await app.saveSongRankingWeight(env,'TR2',.5)).weight,.5);
    assert.equal(await app.saveSongRankingWeight(env,'TR2',.9),null);
    assert.equal(await app.saveSongRankingWeight(env,'TR2',.8),null);
    assert.equal((await app.saveSongRankingWeight(env,'TR2',1)).weight,1);
  } finally {db.close();}
});

test('No rating excludes a song independently from its weight and Stop cutoff', async () => {
  const {db,env}=fixture();
  try {
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,plays_to_12_2024,rank_weight_override,comments)
      VALUES ('TR1','Song','Artist',200,100,.5,'Stop rating')`);
    const hidden=await app.saveSongNoRating(env,'TR1',true);
    assert.equal(hidden.no_rating,1);
    assert.equal(hidden.weight,.5);
    assert.equal(hidden.stop_rating,1);
    assert.equal((await app.allTimeChart(env,'at','2026-10-24',100)).length,0);
    const restored=await app.saveSongNoRating(env,'TR1',false);
    assert.equal(restored.no_rating,0);
    assert.equal(restored.weight,.5);
  } finally {db.close();}
});

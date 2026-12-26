import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/history.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {completeSongRankHistory,scopedSongHistory,songHistory}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

function historyDb() {
 const db = new DatabaseSync(':memory:');
 for (const name of fs.readdirSync('migrations').filter(file => file.endsWith('.sql')).sort()) {
  db.exec(fs.readFileSync('migrations/' + name, 'utf8'));
 }
 return db;
}

test('song detail replays every listened closed month missing a saved rank',async()=>{
 const cached=new Map();
 const env={LASTFM_FROM:'2024-12-02',DB:{prepare(sql){return {bind(...values){return {
  async first(){return sql.includes('SELECT body FROM api_cache')&&cached.has(values[0])?{body:cached.get(values[0])}:null;},
  async run(){if(sql.includes('INSERT OR REPLACE INTO api_cache'))cached.set(values[0],values[2]);return {meta:{changes:1}};},
  async all(){
   const asOf=values[0];
   if(sql.includes('ORDER BY rank'))return {results:[{track_id:'TR1',rank:asOf==='2025-07-31'?73:asOf==='2025-08-31'?46:30}]};
   return {results:[]};
  },
 };}};}}};
 const history=await completeSongRankHistory(env,'TR1','2025-10-18',[
  {month:'2025-07',plays:4},{month:'2025-08',plays:15},{month:'2025-09',plays:2},{month:'2025-10',plays:1},
 ],[{period:'T09/25',rank:37}]);
 assert.deepEqual(history,[{period:'T07/25',rank:73},{period:'T08/25',rank:46},{period:'T09/25',rank:37}]);
});
test('song history reports latest play time before asOf, including dated plays without timestamps',async()=>{
 const db=historyDb();
 db.exec(`INSERT INTO tracks(id,title,artist,duration_s,plays_to_12_2024) VALUES ('TR1','Song','Artist',200,40),('TR2','Other','Artist',200,30),('TR3','Unplayed','Artist',200,10);
 INSERT INTO plays(source,played_at,play_date,hour,minute,title,artist,track_id) VALUES
 ('lark',NULL,'2026-10-03',23,12,'Song','Artist','TR1'),
 ('lastfm',1791043200,'2026-10-03',NULL,NULL,'Other','Artist','TR2'),
 ('lastfm',1893456000,'2030-01-01',NULL,NULL,'Song','Artist','TR1');`);
 const env={LASTFM_FROM:'2024-12-02',DB:{prepare(sql){return {bind(...values){return {async all(){const args=[];const q=sql.replace(/\?(\d+)/g,(_,n)=>{args.push(values[Number(n)-1]);return '?';});return {results:db.prepare(q).all(...args)};}};}};}}};
 const result=await songHistory(env,'2026-10-04',100,36);const byId=new Map(result.rows.map(r=>[r.track_id,r]));
 assert.equal(byId.get('TR1').lastPlayedAt,Date.parse('2026-10-03T23:12:00+07:00')/1000);
 assert.equal(byId.get('TR2').lastPlayedAt,1791043200);
 assert.equal(byId.get('TR3').lastPlayedAt,null);
 db.close();
});

test('scoped song history includes manual gaps and reports the best recorded rank',async()=>{
 const db=historyDb();
 db.exec(`DELETE FROM rank_snapshots;
 INSERT INTO tracks(id,title,artist,last_played) VALUES ('TR1','Song','Artist','2026-10-28T12:34'),('TR2','Other','Artist',NULL);
 INSERT INTO rank_snapshots(kind,period,rank,entity_id,label,source) VALUES
 ('song','T07/25',73,'TR1','Song','manual_backfill'),
 ('song','T08/25',46,'TR1','Song','manual_backfill'),
 ('song','T09/25',37,'TR1','Song','r_at_song'),
 ('song','T09/25',18,'TR2','Other','r_at_song');
 INSERT INTO plays(source,played_at,play_date,title,artist,track_id) VALUES
 ('lastfm',1793089800,'2026-10-27','Other','Artist','TR2');`);
 const env={DB:{prepare(sql){return {bind(...values){return {async all(){const args=[];const q=sql.replace(/\?(\d+)/g,(_,n)=>{args.push(values[Number(n)-1]);return '?';});return {results:db.prepare(q).all(...args)};}};}};}}};
 const result=await scopedSongHistory(env,['TR1','TR1','TR2'],60,'2026-10-28');
 assert.deepEqual(result.periods,['T07/25','T08/25','T09/25']);
 assert.deepEqual(result.rows[0],{track_id:'TR1',lastPlayedAt:Date.parse('2026-10-28T12:34:00+07:00')/1000,best:{rank:37,period:'T09/25'},history:[{period:'T07/25',rank:73},{period:'T08/25',rank:46},{period:'T09/25',rank:37}]});
 assert.equal(result.rows[1].track_id,'TR2');
 assert.equal(result.rows[1].lastPlayedAt,1793089800);
 db.close();
});

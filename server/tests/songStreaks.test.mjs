import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/songStreaks.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {SONG_STREAKS_SQL}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const swift=readFileSync('../zalo-miniapp/music-stats/ios/App/App/CloudPlayStore.swift','utf8');
const nativeSQL=swift.split('func localSongStreaks(')[1].split('queryRows("""')[1].split('"""')[0];
for(const [label,sql] of [['server',SONG_STREAKS_SQL],['native',nativeSQL]]){
 test(label+': five-day boundary, gaps, duplicates, invalid/future and tombstoned days',()=>{
  const db=new DatabaseSync(':memory:');try{
   db.exec('CREATE TABLE tracks(id TEXT PRIMARY KEY,title TEXT,artist TEXT,duration_s INTEGER,rank_weight_override REAL,rank_weight_custom REAL,rank_weight REAL); CREATE TABLE plays(track_id TEXT,play_date TEXT,deleted_at INTEGER)');
   for(const [id,n] of [['four',4],['five',5],['six',6],['gap',6],['deleted',5]]){
    db.prepare('INSERT INTO tracks(id,title,artist,duration_s) VALUES(?,?,?,100)').run(id,id,'Artist');
    for(let d=1;d<=n;d++){if(id==='gap'&&d===3)continue;db.prepare('INSERT INTO plays VALUES(?,?,?)').run(id,`2025-01-0${d}`,id==='deleted'&&d===3?1:null);}
   }
   for(const date of ['2025-01-01','2025-01-01','2025-02-30','2027-01-01',null])db.prepare('INSERT INTO plays VALUES(?,?,NULL)').run('four',date);
   const rows=db.prepare(sql.replaceAll('?1','?')).all('2026-12-19');
   assert.equal(rows[0].track_id,'six');assert.equal(rows[0].rank,1);
   assert.ok(rows.some(r=>r.track_id==='five'&&r.streakDays===5));assert.ok(!rows.some(r=>['four','gap'].includes(r.track_id)));
   if(label==='native')assert.ok(!rows.some(r=>r.track_id==='deleted'));
  }finally{db.close();}
 });
 test(label+': accompaniment excluded before rank and limit; explicit normal override wins',()=>{
  const db=new DatabaseSync(':memory:');try{
   db.exec('CREATE TABLE tracks(id TEXT PRIMARY KEY,title TEXT,artist TEXT,duration_s INTEGER,rank_weight_override REAL,rank_weight_custom REAL,rank_weight REAL); CREATE TABLE plays(track_id TEXT,play_date TEXT,deleted_at INTEGER)');
   const cases=[['quarter',0.25,null,1],['half',0.5,null,1],['threequarters',0.75,null,1],['custom',null,0.5,1],['legacy',null,null,0.75],['normal',null,null,null],['restored',1,0.5,0.5]];
   for(const [id,override,custom,weight] of cases){
    db.prepare('INSERT INTO tracks VALUES(?,?,?,100,?,?,?)').run(id,id,'Artist',override,custom,weight);
    for(let day=1;day<=6;day++)db.prepare('INSERT INTO plays VALUES(?,?,NULL)').run(id,`2025-01-0${day}`);
   }
   const rows=db.prepare(sql.replaceAll('?1','?')).all('2026-12-19');
   assert.deepEqual(rows.map(r=>[r.track_id,r.rank]),[['normal',1],['restored',1]]);
  }finally{db.close();}
 });
 test(label+': longest then oldest then time inside chosen run, with exact ties sharing rank',()=>{
  const db=new DatabaseSync(':memory:');try{
   db.exec('CREATE TABLE tracks(id TEXT PRIMARY KEY,title TEXT,artist TEXT,duration_s INTEGER,rank_weight_override REAL,rank_weight_custom REAL,rank_weight REAL); CREATE TABLE plays(track_id TEXT,play_date TEXT,deleted_at INTEGER)');
   for(const [id,duration,year,n] of [['short',100,2025,5],['long',200,2025,5],['tie',200,2025,5],['older',10,2024,5],['six',1,2025,6]]){
    db.prepare('INSERT INTO tracks(id,title,artist,duration_s) VALUES(?,?,?,?)').run(id,id,'Artist',duration);
    for(let d=1;d<=n;d++)db.prepare('INSERT INTO plays VALUES(?,?,NULL)').run(id,`${year}-01-0${d}`);
   }
   for(let i=0;i<6;i++)db.prepare('INSERT INTO plays VALUES(?,?,NULL)').run('short','2025-01-01');
   // Later equal-length run and extra listening outside chosen run do not affect ranking.
   for(let d=1;d<=5;d++)for(let i=0;i<3;i++)db.prepare('INSERT INTO plays VALUES(?,?,NULL)').run('long',`2026-01-0${d}`);
   const rows=db.prepare(sql.replaceAll('?1','?')).all('2026-12-19');
   assert.deepEqual(rows.map(r=>[r.track_id,r.rank]),[['six',1],['older',2],['short',3],['long',4],['tie',4]]);
   assert.equal(rows[2].listeningSeconds,1100);assert.equal(rows[3].listeningSeconds,1000);assert.equal(rows[3].streakStart,'2025-01-01');
  }finally{db.close();}
 });
}
test('server/native song SQL parity',()=>{const norm=s=>s.replace('/* live plays only */','').replace('AND deleted_at IS NULL','').replace(/\s+/g,' ').trim();assert.equal(norm(nativeSQL),norm(SONG_STREAKS_SQL));});

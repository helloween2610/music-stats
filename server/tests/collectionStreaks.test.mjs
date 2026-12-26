import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/collectionStreaks.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {COLLECTION_STREAKS_SQL}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const swift=readFileSync('../zalo-miniapp/music-stats/ios/App/App/CloudPlayStore.swift','utf8');
const nativeSQL=swift.split('func localCollectionStreaks(')[1].split('queryRows("""')[1].split('"""')[0];
function fixture(sql){
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE tracks(id TEXT PRIMARY KEY,duration_s INTEGER); CREATE TABLE plays(track_id TEXT,play_date TEXT,deleted_at INTEGER)');
 const mapping=[];
 const track=(id,entity,duration)=>{db.prepare('INSERT INTO tracks VALUES(?,?)').run(id,duration);mapping.push({id,entity,artist:entity,album:'Album'});};
 const play=(id,day,deleted=null)=>db.prepare('INSERT INTO plays VALUES(?,?,?)').run(id,day,deleted);
 const rows=()=>db.prepare(sql.replaceAll('?2','?').replaceAll('?1','?')).all(JSON.stringify(mapping),'2026-12-19').map(r=>({...r}));
 return {db,track,play,rows};
}
for(const [label,sql] of [['server',COLLECTION_STREAKS_SQL],['native',nativeSQL]]){
 test(label+': seven-day eligibility, daily union, interval-specific time, oldest tie and rank continuity',()=>{
  const f=fixture(sql);try{
   f.track('six','Six',100);f.track('a','A',100);f.track('b','A',200);f.track('c','B',250);f.track('old','Older',1);
   for(let d=1;d<=7;d++){
    const day=`2025-01-0${d}`;if(d<7)f.play('six',day);
    f.play('a',day);f.play('b',day);f.play('c',day);f.play('old',`2024-01-0${d}`);
   }
   for(let d=1;d<=7;d++)for(let i=0;i<5;i++)f.play('c',`2026-01-0${d}`);
   for(const day of ['bad','2026-02-30','2027-01-01',null])f.play('six',day);
   const rows=f.rows();assert.deepEqual(rows.map(r=>[r.entity_key,r.streakDays,r.listeningSeconds,r.rank]),[['Older',7,7,1],['A',7,2100,2],['B',7,1750,3]]);
   assert.equal(rows[2].streakStart,'2025-01-01');
  }finally{f.db.close();}
 });
}
test('native tombstones excluded and SQL otherwise matches server',()=>{
 const normalize=s=>s.replace('/* live plays only */','').replace('AND p.deleted_at IS NULL','').replace(/\s+/g,' ').trim();assert.equal(normalize(nativeSQL),normalize(COLLECTION_STREAKS_SQL));
 const f=fixture(nativeSQL);try{f.track('a','A',10);for(let d=1;d<=7;d++)f.play('a',`2025-01-0${d}`,d===4?1:null);assert.deepEqual(f.rows(),[]);}finally{f.db.close();}
});

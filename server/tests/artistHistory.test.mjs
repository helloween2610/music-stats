import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/artists.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {artistHistory}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('artist history merges imported All time ranks without mistaking monthly ranks for All time',async()=>{
 const db=new DatabaseSync(':memory:');for(const file of fs.readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort())db.exec(fs.readFileSync('migrations/'+file,'utf8'));
 db.exec(`INSERT INTO tracks(id,title,artist,duration_s,plays_to_12_2024) VALUES ('T1','Song','Artist A',3600,40),('T2','Other','Artist B',3600,30);
 INSERT INTO rank_snapshots(kind,period,rank,label,source) VALUES
 ('artist','T05/24',2,'Artist A','artists_rank_old_at'),('artist','T06/24',1,'Artist A','artists_rank_old_at'),
 ('artist','T05/24',99,'Artist A','artists_rank_old_mm'),('artist','T06/24',2,'Artist B','artists_rank_old_at');
 INSERT INTO plays(source,play_date,title,artist,track_id) VALUES ('lastfm','2025-01-02','Other','Artist B','T2');`);
 const run=({sql,values=[]})=>{const args=[];const q=sql.replace(/\?(\d+)/g,(_,n)=>{args.push(values[Number(n)-1]);return '?';});return {results:db.prepare(q).all(...args)};};
 const env={LASTFM_FROM:'2024-12-02',DB:{prepare(sql){return {sql,bind(...values){return {sql,values,async first(){return db.prepare(sql).get(...values);}};}};},async batch(rows){return rows.map(run);}}};
 try{
 const result=await artistHistory(env,'2026-10-05',36,100);
 assert.equal(result.periods[0],'T05/24');assert.ok(result.periods.includes('T12/24'));
 const a=result.rows.find(r=>r.artist==='Artist A'),b=result.rows.find(r=>r.artist==='Artist B');
 assert.equal(a.history[0].rank,2);assert.equal(a.history[1].rank,1);
 assert.equal(b.history[0].rank,null);assert.equal(a.history[0].monthHours,null);
 assert.ok(!result.periods.includes('T11/24'));
 const recent=await artistHistory(env,'2026-10-05',12,100);
 assert.equal(recent.periods.length,12);assert.equal(recent.periods[0],'T11/25');
 }finally{db.close();}
});

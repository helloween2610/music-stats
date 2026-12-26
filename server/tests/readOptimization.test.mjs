import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import path from 'node:path';
async function moduleFor(file, old=false){
 const source=fs.readFileSync(old?'tests/fixtures/read-baseline/'+file:'src/'+file,'utf8');
 const built=await build({stdin:{contents:source,resolveDir:path.resolve('src'),loader:'ts'},bundle:true,write:false,platform:'node',format:'esm'});
 return import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
}
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of fs.readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort())db.exec(fs.readFileSync('migrations/'+f,'utf8'));
 const add=db.prepare('INSERT INTO tracks(id,title,artist,album_artist,album,album_id,genre,duration_s,plays_to_12_2024,rank_weight_custom) VALUES (?,?,?,?,?,?,?,?,?,?)');
 const play=db.prepare("INSERT INTO plays(source,played_at,play_date,title,artist,track_id) VALUES ('lastfm',?,?,?,?,?)");
 for(let i=0;i<105;i++){
  const artist=i%15===0?null:i%15===1?'':i%15===2?'0':'Artist '+i%15;
  add.run('T'+i,'Title '+i,artist,artist,'Album '+i%12,'AL'+i%12,i%2?'Rock':'Metal',180+i*9,i%50+10,i%4?1:0.8);
  for(let day=0;day<110;day+=3+i%5){const date=new Date(Date.UTC(2026,6,1+day)).toISOString().slice(0,10);play.run(1782864000+day*86400+i,date,'Title '+i,artist??'Unknown','T'+i);}
  for(const [period,source,rank] of [['T07/26','r_at_song',i+1],['T07/26','computed',200-i],['T08/26','computed',105-i]])db.prepare("INSERT INTO rank_snapshots(kind,period,entity_id,rank,source) VALUES ('song',?,?,?,?)").run(period,'T'+i,rank,source);
 }
 const prepare=(sql,values=[])=>{const args=[];const q=sql.replace(/\?(\d+)/g,(_,n)=>{args.push(values[Number(n)-1]);return '?';});return {bind(...vs){return prepare(sql,vs);},async all(){return {results:db.prepare(q).all(...args)};},async first(){return db.prepare(q).get(...args)||null;},async run(){return db.prepare(q).run(...args);}};};
 return {db,env:{LASTFM_FROM:'2024-12-02',DB:{prepare,async batch(stmts){return Promise.all(stmts.map(s=>s.all()));}}}};
}
test('history and Overview preserve full payloads while reusing selected ranks and monthly groups',async()=>{
 const f=fixture();try{
  for(const [file,fn,cases] of [
   ['history.ts','songHistory',[['2026-10-15',100,36],['2026-10-15',5000,1]]],
   ['overview.ts','overview',[['all','2026-10-15',25],['2026-08','2026-10-15',5000],['week','2026-10-15',25],['ft0424','2026-10-15',25]]]
  ]){const old=await moduleFor(file,true),current=await moduleFor(file);for(const args of cases)assert.deepEqual(JSON.parse(JSON.stringify(await current[fn](f.env,...args))),JSON.parse(JSON.stringify(await old[fn](f.env,...args))),file+JSON.stringify(args));}
 }finally{f.db.close();}
});
test('indexed artist windows preserve populated inclusive boundaries and ranks',async()=>{
 const f=fixture();try{const old=await moduleFor('artistRank.ts',true),current=await moduleFor('artistRank.ts');
  for(const w of ['7d','1m','100d']){const args=['2026-10-15','2024-12-02','2026-10-01',5000];const before=await f.env.DB.prepare(old.artistSql(w)).bind(...args).all();const after=await f.env.DB.prepare(current.artistSql(w)).bind(...args).all();assert.ok(after.results.length);assert.deepEqual(after,before);}
 }finally{f.db.close();}
});
test('artwork cache survives play invalidation but refreshes on artwork and track changes',async()=>{
 const f=fixture();try{const {cachedArtwork,bumpVersion}=await moduleFor('cache.ts');
  // batch mutation adapter
  f.env.DB.batch=async stmts=>Promise.all(stmts.map(s=>s.run()));
  let computes=0;const compute=async()=>Response.json({value:++computes});
  assert.equal((await cachedArtwork(f.env,compute)).headers.get('x-cache'),'miss');
  await bumpVersion(f.env,'hard statistics reset',true);
  assert.equal((await cachedArtwork(f.env,compute)).headers.get('x-cache'),'hit');
  f.db.exec("INSERT INTO artwork(kind,key,url,fetched_at) VALUES('artist','Band','url',datetime('now'))");
  assert.equal((await cachedArtwork(f.env,compute)).headers.get('x-cache'),'miss');
  f.db.exec("UPDATE tracks SET album='Changed' WHERE id='T0'");
  assert.equal((await cachedArtwork(f.env,compute)).headers.get('x-cache'),'miss');
  assert.equal(computes,3);
 }finally{f.db.close();}
});

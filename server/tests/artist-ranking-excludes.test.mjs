import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const built=await build({stdin:{contents:"export * from './src/artistRankingSettings'; export {artistSql} from './src/artistRank'; export {requestDependencies,memoDependencies,revisionQuery} from './src/cacheDependencies';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('artist exclusion is reversible, exact and applies before ranking/limit in every window',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
 CREATE TABLE tracks(id TEXT,title TEXT,artist TEXT,album_artist TEXT,album TEXT,genre TEXT,duration_s INTEGER,plays_to_12_2024 INTEGER);
 CREATE TABLE plays(track_id TEXT,title TEXT);
 CREATE TABLE effective_plays(id INTEGER,track_id TEXT,title TEXT,album TEXT,play_milli INTEGER,source TEXT,audit_bonus_milli INTEGER,contribution_duration_ms INTEGER,audit_bonus_duration_ms INTEGER,play_date TEXT,lark_record INTEGER,played_at INTEGER);`);
 const wrapped={prepare(sql){return {bind(...values){const args=[];const q=sql.replace(/\?(\d+)/g,(_,i)=>{args.push(values[Number(i)-1]);return '?';});const params=args.length?args:values;return {async run(){return db.prepare(q).run(...params);},async first(){return db.prepare(q).get(...params);}};}};}};
 try{
  for(const [i,name] of ['A','B','A Side'].entries()){
   db.prepare('INSERT INTO tracks VALUES(?,?,?,?,?,?,?,?)').run(String(i),'Track'+i,name,name,'Album','Metal',300,40-i);
   db.prepare('INSERT INTO effective_plays VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(i,String(i),'Track'+i,'Album',(3-i)*1000,'native',0,(3-i)*300000,0,'2026-12-11',i+1,100+i);
  }
  const run=w=>{const values=['2026-12-11','2025-01-01','2026-12-01',1],args=[];const sql=api.artistSql(w).replace(/\?(\d+)/g,(_,i)=>{args.push(values[Number(i)-1]);return '?';});return db.prepare(sql).all(...args);};
  for(const w of ['at','ft0424','7d','1m','100d','week','month'])assert.equal(run(w)[0].artist,'A');
  const beforeQuery=api.revisionQuery({artistRanking:true});
  const before=db.prepare("SELECT "+beforeQuery.sql+" AS revision").get(...beforeQuery.args);
  await api.setArtistRankExcluded(wrapped,'a',true);
  assert.notDeepEqual(db.prepare("SELECT "+beforeQuery.sql+" AS revision").get(...beforeQuery.args),before);
  assert.equal(api.memoDependencies('artist-ranks|2026-12-11').artistRanking,true);
  assert.equal(api.requestDependencies(new URL('https://test/charts/artists'),'2026-12-11').dependencies.artistRanking,true);
  for(const w of ['at','ft0424','7d','1m','100d','week','month'])assert.deepEqual(run(w).map(r=>[r.artist,r.rank]),[['B',1]]);
  await api.setArtistRankExcluded(wrapped,'B',true);
  assert.equal(run('at')[0].artist,'A Side');
  await api.setArtistRankExcluded(wrapped,'A',false);
  assert.equal(run('at')[0].artist,'A');
  assert.deepEqual(await api.artistRankExcludes(wrapped),['B']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tracks').get().n,3);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM effective_plays').get().n,3);
 }finally{db.close();}
});

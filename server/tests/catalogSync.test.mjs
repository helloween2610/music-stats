import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {zipSync,strToU8} from 'fflate';
import {build} from 'esbuild';
const compiled=await build({stdin:{contents:`export * from './src/syncFiles';export * from './src/catalogSync';export * from './src/libraryCloud';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const a=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
function database(){
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE sync_state(key TEXT PRIMARY KEY,value TEXT,updated_at TEXT);CREATE TABLE discovery_cache(key TEXT PRIMARY KEY,body TEXT,expires INTEGER);CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);CREATE TABLE api_cache(key TEXT PRIMARY KEY);");
 for(const f of ['0011_apple_catalog.sql','0012_catalog_staging.sql'])sql.exec(fs.readFileSync('migrations/'+f,'utf8'));
 const DB={prepare(query){let args=[];return {bind(...values){args=values;return this;},async first(){return sql.prepare(query).get(...args)??null;},async all(){return {results:sql.prepare(query).all(...args)};},async run(){return sql.prepare(query).run(...args);}};},async batch(stmts){sql.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(await s.run());sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}};return {sql,DB};
}
const tracks=[{'Track Identifier':9,Artist:'Band',Title:'Song',Album:'Record','Apple Music Track Identifier':123}];
const json=rows=>strToU8(JSON.stringify(rows));
const file=(fingerprint,rows)=>({fingerprint,read:async()=>json(rows)});
test('unchanged JSON is not read; changed ID is published atomically and old history is retained',async()=>{
 const {sql,DB}=database();sql.exec("INSERT INTO apple_catalog_links VALUES ('old','789','Apple privacy export','now');");
 const files=new Map([['Apple Music Library Tracks.json',file('v1',tracks)]]);
 const prepared=await a.prepareCatalog(DB,'job',files);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM apple_catalog_links').get().n,1);
 await a.commitCatalog(DB,'job',prepared);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM apple_catalog_links').get().n,3);
 const unchanged=await a.prepareCatalog(DB,'job2',new Map([['Apple Music Library Tracks.json',{fingerprint:'v1',read(){throw Error('unchanged file downloaded');}}]]));
 assert.equal(unchanged.changed,false);
});
test('one malformed JSON prevents publishing any new catalog IDs',async()=>{
 const {sql,DB}=database();sql.exec("INSERT INTO apple_catalog_links VALUES ('old','789','Apple privacy export','now');");
 const files=new Map([['Apple Music Library Tracks.json',file('v1',tracks)],['Apple Music Library Artists.json',{fingerprint:'broken',read:async()=>strToU8('invalid')}]]);
 await assert.rejects(a.prepareCatalog(DB,'job',files),/JSON/);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM apple_catalog_links').get().n,1);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM apple_catalog_staging').get().n,0);
});
test('playlist import only takes public IDs and refuses same-name collisions',()=>{
 const entries=a.parseCatalogFile('Apple Music Library Playlists.json',json([
  {'Container Identifier':1,Title:'Private'},
  {'Container Identifier':2,Title:'Public','Public Playlist Identifier':'pl.u-123'},
  {'Container Identifier':3,Title:'Public','Public Playlist Identifier':'pl.u-456'},
  {'Container Identifier':4,Title:'Unique','Public Playlist Identifier':'pl.u-789'}]));
 assert.equal(entries.length,2);assert.equal(entries[0].id,null);assert.equal(entries[1].id,'pl.u-789');
});
test('Dropbox bundle requires all files, rejects duplicate names, ignores unrelated files',()=>{
 const entries=Object.fromEntries(a.SYNC_NAMES.map(name=>['sync_data/'+name,strToU8('data')]));
 entries['sync_data/other.txt']=strToU8('ignore');
 assert.equal(a.bundleFiles(zipSync(entries)).size,5);
 assert.throws(()=>a.bundleFiles(zipSync({...entries,'copy/Library.xml':strToU8('other')})),/trùng tên/);
 delete entries['sync_data/Library.xml'];assert.throws(()=>a.bundleFiles(zipSync(entries)),/Library.xml/);
});
test('iCloud folder without download asset fails with actionable message',async()=>{
 await assert.rejects(a.icloudFile('0d2wJ_7FiqGqeEdDSFAJlEFTQ',async()=>Response.json({results:[{rootRecord:{recordType:'structure'}}]})),/riêng từng file/);
});
test('sync button updates JSON even if XML fingerprint is unchanged, then skips unchanged IDs',async()=>{
 const {sql,DB}=database(),share='abcdefghijklmnop';
 const contents=new Map(a.SYNC_NAMES.map((name,i)=>[name,name==='Library.xml'?strToU8('must not parse unchanged XML'):json(name.includes('Tracks')?tracks:name.includes('Albums')?[{'Album ID':'l.1',Title:'Record','Catalog Identifiers - Album':'456'}]:name.includes('Artists')?[{'Artist Identifier':'r.1','Artist Name':'Band','Catalog Identifiers - Artist':'789'}]:[{'Container Identifier':1,Title:'Public','Public Playlist Identifier':'pl.u-123'}])]));
 const xmlFingerprint=await a.checksum(contents.get('Library.xml'));
 sql.prepare('INSERT INTO sync_state VALUES (?,?,?)').run('library_cloud_source',JSON.stringify({fingerprint:xmlFingerprint,summary:{tracks:1}}),'now');
 const bundle=zipSync(Object.fromEntries(contents));
 const original=globalThis.fetch;globalThis.fetch=async()=>new Response(bundle);
 try{
  for(const job of ['first','second']){
   sql.prepare('INSERT OR REPLACE INTO sync_state VALUES (?,?,?)').run('library_request',JSON.stringify({job_id:job,status:'pending'}),'now');
   await a.runLibrarySync({DB,SYNC_DATA_URL:'https://www.dropbox.com/scl/fo/example?rlkey=example',LIBRARY_SHARE_ID:share},job);
   const state=JSON.parse(sql.prepare("SELECT value FROM sync_state WHERE key='library_request'").get().value);
   assert.equal(state.status,'done');assert.equal(state.summary.catalog_changed,job==='first');assert.equal(state.summary.downloaded_bytes,0);
  }
  assert.equal(sql.prepare('SELECT count(*) AS n FROM apple_catalog_links').get().n,5);
 }finally{globalThis.fetch=original;}
});

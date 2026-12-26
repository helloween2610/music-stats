import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const built=await build({entryPoints:['src/albumFavorites.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {getAlbumFavorites,saveAlbumFavorite}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('per-album SQL upsert preserves unrelated favorites and rejects stale un/favorite commands',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'album-favs-')),file=join(dir,'test.sqlite');
 const sql=(query,args)=>{const p=spawnSync('python3',['-c',`import sqlite3,json,sys
c=sqlite3.connect(sys.argv[1]);c.row_factory=sqlite3.Row
c.execute('create table if not exists settings(key text primary key,value text)')
r=c.execute(sys.argv[2],json.loads(sys.argv[3]));out=[dict(x) for x in r.fetchall()];c.commit();print(json.dumps(out))`,file,query,JSON.stringify(args)],{encoding:'utf8'});assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout);};
 const db={prepare(query){return {bind(...args){return {run:async()=>sql(query,args),first:async()=>sql(query,args)[0],all:async()=>({results:sql(query,args)})};}};}};
 try{
  const row={artist:'In Flames',title:'Subterranean',value:true,updatedAt:100,commandId:'a'};
  await saveAlbumFavorite(db,row);await saveAlbumFavorite(db,{...row,title:'Whoracle'});
  await saveAlbumFavorite(db,{...row,value:false,updatedAt:101,commandId:'b'});
  await saveAlbumFavorite(db,row);
  const rows=await getAlbumFavorites(db);assert.equal(rows.length,2);assert.equal(rows.find(r=>r.title==='Subterranean').value,false);assert.equal(rows.find(r=>r.title==='Whoracle').value,true);
  assert.equal(await saveAlbumFavorite(db,{...row,value:'true'}),null);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

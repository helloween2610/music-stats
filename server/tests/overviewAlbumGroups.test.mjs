import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const built=await build({entryPoints:['src/overview.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {overview}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  for(const file of fs.readdirSync('migrations').filter(file=>file.endsWith('.sql')).sort()) sqlite.exec(fs.readFileSync('migrations/'+file,'utf8'));
  const prepare=(sql,values=[])=>{
    const args=[],query=sql.replace(/\?(\d+)/g,(_,index)=>{args.push(values[Number(index)-1]);return '?';});
    return {bind(...next){return prepare(sql,next);},async first(){return sqlite.prepare(query).get(...args)??null;},async all(){return {results:sqlite.prepare(query).all(...args),meta:{rows_read:0,rows_written:0}};},async run(){return {meta:sqlite.prepare(query).run(...args)};}};
  };
  return {sqlite,env:{DB:{prepare,async batch(statements){return Promise.all(statements.map(statement=>statement.all()));}},LASTFM_FROM:'2024-12-02'}};
}

test('overview combines album editions by the durable group without changing track rows',async()=>{
  const {sqlite,env}=fixture();
  try{
    sqlite.exec(`
      INSERT INTO tracks(id,title,artist,album_artist,album,album_id,duration_s,plays_to_12_2024)
      VALUES('A','Original','Aephanemer','Aephanemer','Memento Mori','AB02599',1800,2),
            ('B','Remaster','Aephanemer','Aephanemer','Memento Mori 2026 Remaster','AB02600',1800,2);
      INSERT INTO settings(key,value) VALUES('album_groups_v1','{"version":1,"groups":[{"artist":"Aephanemer","target":"Memento Mori","editions":["Memento Mori 2026 Remaster"]}]}');
    `);
    const result=await overview(env,'all','2026-11-27',25);
    assert.equal(result.totals.albums,1);
    assert.deepEqual(result.albums.map(row=>[row.album_id,row.name,row.artist,row.tracks]),[['AB02599','Memento Mori','Aephanemer',2]]);
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM tracks').get().n,2);
  }finally{sqlite.close();}
});

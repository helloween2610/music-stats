import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
const compiled = await build({entryPoints:['src/artwork.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {fillArtwork} = await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
function fixture(t) {
  const db = new DatabaseSync(':memory:'); t.after(()=>db.close());
  for (const file of ['0001_init.sql','0005_library_sync.sql','0007_artwork.sql']) db.exec(readFileSync('migrations/'+file,'utf8'));
  const now=Math.floor(Date.now()/1000), calls=[];
  function add(id, album, age, owned=1, popularity=1) {
    db.prepare('INSERT INTO tracks (id,title,artist,album_artist,album,in_library,apple_plays) VALUES (?,?,?,?,?,?,?)').run(id,id,'Band','Band',album,owned,popularity);
    if (age != null) db.prepare("INSERT INTO plays (source,played_at,play_date,title,artist,track_id) VALUES ('lastfm',?,'2026-10-03',?,'Band',?)").run(now-age,id,id);
  }
  function prepare(sql, args=[]) {
    return {bind(...values){return prepare(sql,values);},async first(){return db.prepare(sql).get(...args)??null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){return db.prepare(sql).run(...args);}};
  }
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw), album=url.searchParams.get('q')?.match(/album:"([^"]+)"/)?.[1];
    if (album) { calls.push(album); return Response.json({data:[{title:album,cover_big:'https://example.test/'+encodeURIComponent(album)}]}); }
    calls.push('artist'); return Response.json({data:[{name:'Band',picture_big:'https://example.test/band'}]});
  });
  return {db,add,calls,env:{DB:{prepare,async batch(stmts){return Promise.all(stmts.map(s=>s.all()));}},LASTFM_API_KEY:'test'}};
}
test('recent owned covers beat popular/archived albums and artist pictures, newest first, within budget',async t=>{
  const f=fixture(t);
  f.add('old','Old popular',10*86400,1,10000);
  f.add('removed','Removed',0,0,99999);
  f.add('recent','Recent',120);
  f.add('latest','Latest',30);
  f.add('same','Latest',60);
  const result=await fillArtwork(f.env,2);
  assert.deepEqual(f.calls,['Latest','Recent']);
  assert.equal(result.looked,2);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM artwork WHERE kind='album'").get().n,2);
});
test('new recent albums bypass the same-day exhausted marker; existing images and recent misses stay skipped',async t=>{
  const f=fixture(t);
  f.db.prepare("INSERT INTO sync_state (key,value) VALUES ('artwork_done',?)").run(new Date(Date.now()+7*3600000).toISOString().slice(0,10));
  f.add('covered','Covered',0); f.add('miss','Miss',1); f.add('new','New',10);
  f.db.exec("INSERT INTO artwork (kind,key,url,fetched_at) VALUES ('album','Band'||char(31)||'Covered','https://example.test/covered',datetime('now')),('album','Band'||char(31)||'Miss','',datetime('now'))");
  await fillArtwork(f.env,15);
  assert.deepEqual(f.calls,['New']);
});
test('unused slots continue with popular artwork without fetching a prioritized album twice',async t=>{
  const f=fixture(t);
  f.add('recent','Recent',30,1,999); f.add('old','Older',10*86400,1,50);
  await fillArtwork(f.env,3);
  assert.deepEqual(f.calls,['Recent','Older','artist']);
});

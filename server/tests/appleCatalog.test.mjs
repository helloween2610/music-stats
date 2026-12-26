import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({stdin:{contents:`export * from '../shared/apple-catalog'; export * from './src/appleMusic'; export {discoveryStore} from './src/discoveryRoute';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const app=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const row=(extra={})=>({Artist:'Band',Title:'Song',Album:'Record','Track Identifier':777,...extra});
function store(entries=[]){const ids=new Map(entries.map(e=>[e.key,e.id])),cache=new Map();return {async catalogLookup(keys){for(const key of keys)if(ids.has(key))return ids.get(key);return null;},async get(k){return cache.get(k)??null;},async put(k,v){cache.set(k,v);},async acquire(){return true;}};}
test('track import uses catalog IDs, skips local IDs, and keeps conflicting editions ambiguous',()=>{
 assert.deepEqual(app.indexAppleExport([row(),null]),[]);
 const entries=app.indexAppleExport([row({'Apple Music Track Identifier':123,'Purchased Track Identifier':456})]);
 assert.equal(entries[0].id,'123');
 const clash=app.indexAppleExport([row({'Apple Music Track Identifier':123}),row({'Apple Music Track Identifier':456})]);
 assert.ok(clash.every(e=>e.id===null));
 assert.notEqual(app.catalogKey('Band','Song (Live)','Record'),app.catalogKey('Band','Song','Record'));
});
test('export hits work without Apple requests; personal suffix match is library-only',async()=>{
 const s=store(app.indexAppleExport([row({'Apple Music Track Identifier':123})]));
 let calls=0;const fetcher=async()=>{calls++;return Response.json({resultCount:1,results:[]});};
 const found=await app.resolveAppleDetail({kind:'song',artist:'Band',title:'Song 1.1',album:'Record',libraryTitle:true},s,fetcher);
 assert.equal(found.url,'https://music.apple.com/vn/song/123');assert.equal(calls,2);
 const missing=await app.resolveAppleDetail({kind:'song',artist:'Band',title:'Song 1.1',album:'Record'},s,fetcher);
 assert.equal(missing.status,'search');assert.ok(calls>0);
});
test('export track ID is upgraded to canonical Apple song URL when lookup verifies it',async()=>{
 const s=store(app.indexAppleExport([row({'Apple Music Track Identifier':123})]));
 let calls=0;const fetcher=async url=>{
   calls++;
   assert.equal(new URL(url).pathname,'/lookup');
   return Response.json({resultCount:1,results:[{kind:'song',trackName:'Song',artistName:'Band',collectionName:'Record',trackViewUrl:'https://music.apple.com/vn/album/record/456?i=123',releaseDate:'2020-01-01T08:00:00Z'}]});
 };
 const found=await app.resolveAppleDetail({kind:'song',artist:'Band',title:'Song',album:'Record',libraryTitle:true},s,fetcher);
 assert.equal(found.url,'https://music.apple.com/vn/album/record/456?i=123');
 assert.equal(found.releaseYear,2020);
 await app.resolveAppleDetail({kind:'song',artist:'Band',title:'Song',album:'Record',libraryTitle:true},s,()=>{throw Error('Should reuse cache');});
 assert.equal(calls,1);
});
test('artist IDs ignore placeholder 1; genuine multiple IDs remain ambiguous',async()=>{
 const entries=app.indexAppleEntities([{'Artist Name':'Band','Catalog Identifiers - Artist':'1,123'},{'Artist Name':'Other','Catalog Identifiers - Artist':'456,789'}],'artist');
 assert.equal(entries[0].id,'123');assert.equal(entries[1].id,null);
 const result=await app.resolveAppleDetail({kind:'artist',artist:'Band'},store(entries),()=>{throw Error('Must not request');});
 assert.equal(result.url,'https://music.apple.com/vn/artist/123');
});
test('album export candidate must match artist, then successful link is cached',async()=>{
 const entries=app.indexAppleEntities([{'Title':'Record','Catalog Identifiers - Album':'123'}],'album');
 let calls=0;const s=store(entries),fetcher=async url=>{calls++;assert.equal(new URL(url).pathname,'/lookup');return Response.json({resultCount:1,results:[{collectionType:'Album',collectionName:'Record',artistName:'Band',collectionViewUrl:'https://music.apple.com/vn/album/record/123'}]});};
 const result=await app.resolveAppleAlbum('Band','Record',s,fetcher);assert.equal(result.status,'found');
 await app.resolveAppleAlbum('Band','Record',s,()=>{throw Error('Should reuse cache');});assert.equal(calls,1);
 const wrong=await app.resolveAppleAlbum('Namesake','Record',store(entries),async()=>Response.json({resultCount:1,results:[{collectionType:'Album',collectionName:'Record',artistName:'Band',collectionViewUrl:'https://music.apple.com/vn/album/record/123'}]}));
 assert.equal(wrong.status,'search');
});
test('D1 ambiguity stops relaxed fallback',async()=>{
 const queried=[];const db={prepare(){return {bind(key){queried.push(key);return this;},async first(){return {catalog_id:null};}};}};
 assert.equal(await app.discoveryStore(db).catalogLookup(['exact','relaxed']),null);assert.deepEqual(queried,['exact']);
});
test('playlist song import prefers exact title and accepts one unambiguous version',async()=>{
 const rows=[
  {kind:'song',artistName:'Dissection',trackName:'The Somberlain (2021 Remaster)',collectionName:'Remaster',trackViewUrl:'https://music.apple.com/vn/album/remaster/1?i=101'},
  {kind:'song',artistName:'Dissection',trackName:'The Somberlain',collectionName:'Original',trackViewUrl:'https://music.apple.com/vn/album/original/2?i=202'},
 ];
 let result=app.chooseApplePlaylistSong({artist:'Dissection',title:'The Somberlain'},rows);
 assert.equal(result.storeId,'202');assert.equal(result.match,'exact');
 const version=[{kind:'song',artistName:'Gates of Ishtar',trackName:'Perpetual Dawn (The Arrival of Eternity) [Remastered 2016]',collectionName:'The Dawn of Flames',trackViewUrl:'https://music.apple.com/vn/album/dawn/3?i=303'}];
 result=app.chooseApplePlaylistSong({artist:'Gates of Ishtar',title:'Perpetual Dawn'},version);
 assert.equal(result.storeId,'303');assert.equal(result.match,'version');
});
test('playlist song import rejects ambiguous version-only matches',async()=>{
 const rows=[
  {kind:'song',artistName:'Band',trackName:'Song (Live)',collectionName:'Live One',trackViewUrl:'https://music.apple.com/vn/album/a/1?i=101'},
  {kind:'song',artistName:'Band',trackName:'Song (Remastered)',collectionName:'Record',trackViewUrl:'https://music.apple.com/vn/album/b/2?i=202'},
 ];
 const result=app.chooseApplePlaylistSong({artist:'Band',title:'Song'},rows);
 assert.equal(result,null);
});
test('playlist song import recognizes plain title and artist lines',()=>{
 const rows=[
  {kind:'song',artistName:'A Canorous Quintet',trackName:'The Last Journey',collectionName:'The Only Pure Hate',trackViewUrl:'https://music.apple.com/vn/album/record/1?i=101'},
  {kind:'song',artistName:'Dissection',trackName:'The Somberlain',collectionName:'The Somberlain',trackViewUrl:'https://music.apple.com/vn/album/main/2?i=150'},
  {kind:'song',artistName:'Dissection',trackName:'The Somberlain',collectionName:'Live Legacy',trackViewUrl:'https://music.apple.com/vn/album/live/3?i=151'},
  {kind:'song',artistName:'Gates of Ishtar',trackName:'Perpetual Dawn (The Arrival of Eternity) [Remastered 2016]',collectionName:'The Dawn of Flames',trackViewUrl:'https://music.apple.com/vn/album/dawn/2?i=202'},
 ];
 let result=app.chooseApplePlaylistSongLine('The Last Journey A Canorous Quintet',rows);
 assert.equal(result.storeId,'101');assert.equal(result.match,'exact');
 result=app.chooseApplePlaylistSongLine('The Somberlain Dissection',rows);
 assert.equal(result.storeId,'150');assert.equal(result.match,'exact');
 result=app.chooseApplePlaylistSongLine('Perpetual Dawn Gates of Ishtar',rows);
 assert.equal(result.storeId,'202');assert.equal(result.match,'version');
});

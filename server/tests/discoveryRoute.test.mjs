import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const compiled=await build({entryPoints:['src/discoveryRoute.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {workerDiscovery,discoveryRoute}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('Worker similar route matches recommendations against the whole current library',async()=>{
  const tracks=[{id:'TR1',artist:'Band',title:'Seed',in_library:1},{id:'TR2',artist:'Band',title:'Other 1.1',album:'Record',in_library:1}];
  const DB={prepare(sql){let args;return {bind(...values){args=values;return this;},async first(){
    if(sql.includes('discovery_cache'))return {body:JSON.stringify({source:'Last.fm',tracks:[{title:'Other',artist:'Band',album:'Record',url:'https://www.last.fm/music/Band/_/Other',match:1}]})};
    if(sql.includes('FROM tracks WHERE id'))return tracks.find(t=>t.id===args[0]);
    return null;
  },async run(){return {};},async all(){return {results:tracks};}};}};
  const response=await workerDiscovery({DB,LASTFM_FROM:'2024-12-02',LASTFM_API_KEY:'test'},new URL('https://example.test/discovery/similar/TR1'));
  assert.equal(response.status,200);
  const data=await response.json();
  assert.equal(data.tracks[0].libraryTrackId,'TR2');
});

test('release snapshot merges saved pages and excludes artists outside this library',async()=>{
 const row=(artist,id)=>({id,title:'Album',artist,date:'2026-10-09',type:'Album',owned:false,url:'https://musicbrainz.org/release-group/'+id,cover:'',sources:['MusicBrainz']});
 const rows=[row('Band','11111111-1111-1111-1111-111111111111'),row('Other','22222222-2222-2222-2222-222222222222')];
 const apple={...row('Band','itunes:vn:1'),id:'itunes:vn:1',url:'https://music.apple.com/vn/album/1',sources:['Apple Music']};
 const store={async list(prefix){assert.equal(prefix,'release-snapshot:v1:');return [{rows:[...rows,apple]},{rows:[rows[0]]}];},async get(){return null;}};
 const tracks=async()=>[{id:'TR1',artist:'Band',album:'Album',duration_s:200,plays:20,in_library:1}];
 const result=await discoveryRoute(new URL('https://example.test/discovery/upcoming?snapshot=1'),tracks,store);
 assert.equal(result.status,200);assert.deepEqual((await result.json()).rows,[rows[0]]);
 const excluded=await discoveryRoute(new URL('https://example.test/discovery/upcoming?snapshot=1&exclude='+encodeURIComponent('["Band"]')),tracks,store);
 assert.deepEqual((await excluded.json()).rows,[]);
});
test('manual watchlist overrides the automatic artist listening threshold',async()=>{
 const store={async list(){return [];},async get(){return null;}};
 const tracks=async()=>[
  {id:'TR_LOW',artist:'Alcest',album_artist:'Alcest',album:'Shelter',duration_s:240,plays:1,in_library:1},
  {id:'TR_BAND',artist:'Band',album_artist:'Band',album:'Known',duration_s:300,plays:20,in_library:1},
 ];
 const result=await discoveryRoute(new URL('https://example.test/discovery/release-artists'),tracks,store,'','',{watchlist:['Alcest'],excluded:[],recentDays:90});
 assert.equal(result.status,200);
 const data=await result.json();
 assert.ok(data.artists.includes('Alcest'));
 assert.equal(data.baseCount,1);
 assert.equal(data.total,2);
});

test('client cursor requests only return the server snapshot and never call providers',async()=>{
 const values=new Map([['release-snapshot:v1:page:0~0:[]',{rows:[{id:'11111111-1111-1111-1111-111111111111',title:'New album',artist:'Band',date:'2026-10-09',type:'Album',owned:false,url:'https://musicbrainz.org/release-group/11111111-1111-1111-1111-111111111111',cover:'',sources:['MusicBrainz']}]}],['release-scan-state:v1',{checked:143,total:143,cursor:null,cycleStartedAt:'2026-10-05T00:30:00.000Z',updatedAt:'2026-10-05T00:35:00.000Z',completedAt:'2026-10-05T00:35:00.000Z'}]]);
 const store={async get(k){return values.get(k) ?? null;},async list(prefix){return [...values].filter(([key])=>key.startsWith(prefix)).map(([,value])=>value);},async put(){throw Error('read-only route must not write');},async acquire(){throw Error('read-only route must not acquire provider rate limits');}};
 const tracks=async()=>[{id:'TR1',artist:'Band',album:'Known',duration_s:200,plays:20,in_library:1}];
 const oldFetch=globalThis.fetch;
 globalThis.fetch=async()=>{throw Error('provider fetch must not run');};
 try {
  const result=await discoveryRoute(new URL('https://example.test/discovery/upcoming?cursor=0~0'),tracks,store);
  const data=await result.json();assert.equal(result.status,200);assert.equal(data.rows.length,1);
  assert.equal(data.checked,143);assert.equal(data.total,143);assert.equal(data.next,null);
 } finally {globalThis.fetch=oldFetch;}
});

test('now playing is fetched only on request and enriched with its library track',async()=>{
 const values=new Map(),store={async get(key){return values.get(key)??null;},async put(key,value){values.set(key,value);},async acquire(){return true;}};
 const tracks=async()=>[{id:'TR9',title:'Only for the Weak 1.1',artist:'In Flames',album:'Clayman',duration_s:294,year:2000,date_added:'2024-01-01T00:00:00+07:00',my_rating:80,plays:22,in_library:1}];
 const oldFetch=globalThis.fetch;let requests=0;
 globalThis.fetch=async()=>{requests++;return Response.json({recenttracks:{track:[{
   name:'Only for the Weak',artist:{'#text':'In Flames'},album:{'#text':'Clayman'},url:'https://www.last.fm/music/In+Flames/_/Only+for+the+Weak',
   image:[{'#text':'https://lastfm-img.freetls.fastly.net/i/u/300x300/cover.jpg',size:'extralarge'}],'@attr':{nowplaying:'true'},
 }]}});};
 try {
  const response=await discoveryRoute(new URL('https://example.test/discovery/now-playing'),tracks,store,'key','hainguyen2610');
  const data=await response.json();assert.equal(response.status,200);assert.equal(requests,1);
  assert.equal(data.track.libraryTrackId,'TR9');assert.equal(data.track.duration_s,294);assert.equal(data.track.plays,22);
  assert.equal(data.track.album,'Clayman');
 } finally {globalThis.fetch=oldFetch;}
});

test('catalog lyrics use metadata without requiring a library track',async()=>{
 const store={async get(){return null;},async put(){},async acquire(){return true;}};
 const tracks=async()=>{throw Error('must not load library');};
 const original=globalThis.fetch;
 globalThis.fetch=async()=>Response.json([{trackName:'Catalog Song',artistName:'Band',albumName:'Album',duration:240,plainLyrics:'test verse',syncedLyrics:'[00:01.00]test verse'}]);
 try {
  const response=await discoveryRoute(new URL('https://test/discovery/lyrics?title=Catalog+Song&artist=Band&album=Album&duration=240'),tracks,store);
  assert.equal(response.status,200);const data=await response.json();assert.equal(data.status,'found');assert.equal(data.syncedLyrics,'[00:01.00]test verse');
  const mismatch=await discoveryRoute(new URL('https://test/discovery/lyrics?title=Catalog+Song&artist=Band&duration=280'),tracks,store);
  assert.equal((await mismatch.json()).syncedLyrics,undefined);
  for(const query of ['title=X','artist=X','title=X&artist=Y&duration=NaN','title=X&artist=Y&duration=-1'])assert.equal((await discoveryRoute(new URL('https://test/discovery/lyrics?'+query),tracks,store)).status,400);
 } finally {globalThis.fetch=original;}
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/artist-formation-resolver.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {resolveArtistFormation}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const id='11111111-1111-1111-1111-111111111111';
const band={id,name:'Band',type:'Group','life-span':{begin:'2000-08'}};
const resolve=(artists,groups=[{title:'Album','artist-credit':[{artist:{id}}]}])=>resolveArtistFormation({name:'Band',albums:['Album']},async url=>url.includes('/artist/')?{artists,count:artists.length}:{'release-groups':groups});
test('formation requires album identity evidence and stores provenance',async()=>{
 const row=await resolve([band]);assert.equal(row.year,2000);assert.equal(row.sourceUrl,`https://musicbrainz.org/artist/${id}`);
 assert.equal(await resolve([band],[]),null);
 assert.equal(await resolve([band],[{title:'Album','artist-credit':[{artist:{id:'other'}}]}]),null);
});
test('person birth dates and unknown/future group dates stay hidden',async()=>{
 for(const row of [{...band,type:'Person'},{...band,'life-span':{}},{...band,'life-span':{begin:'9999'}}])assert.equal(await resolve([row]),null);
});
test('ambiguous same-name album matches do not choose a year',async()=>{
 const second={...band,id:'22222222-2222-2222-2222-222222222222'};
 assert.equal(await resolve([band,second],[{title:'Album','artist-credit':[{artist:{id}},{artist:{id:second.id}}]}]),null);
});

test('incomplete catalog artist evidence is ignored without requests',async()=>{
 let requests=0;
 for(const artist of [null,{}, {albums:['At the Heart of Wintervale']}, {name:'Twilight Force'}, {name:'Twilight Force',albums:[null,undefined,42,'']}]){
  assert.equal(await resolveArtistFormation(artist,async()=>{requests++;return {};}),null);
 }
 assert.equal(requests,0);
});

test('formation cache read and load tolerate missing native artist names',async()=>{
 const compiled=await build({entryPoints:['src/lib/artist-formation.ts'],bundle:true,write:false,format:'esm',platform:'node',define:{'import.meta.env':'{}'}});
 const {readFormation,loadFormation}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
 for(const a of [{albums:['At the Heart of Wintervale']},{name:'Twilight Force',albums:[undefined]}]){
  assert.equal(readFormation(a),null);
  await loadFormation(a);
 }
});

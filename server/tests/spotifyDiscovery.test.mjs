import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const b=await build({entryPoints:['src/spotifyDiscovery.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {selectDiscoveryTracks,spotifyDiscovery,excludeLibraryTracks,discoveryGenres,sharesDiscoveryGenre}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
const track=(i,artists=['Other'])=>({id:String(i).padStart(22,'0'),name:'Song '+i,artists:artists.map(name=>({name})),album:{name:'Album'},duration_ms:200000});
test('excludes source artist including collaborations, deduplicates and retains recommendation order',()=>{
 const rows=[track(1,['Source']),track(2,['Other','SOURCE']),track(3),track(3),...Array.from({length:8},(_,i)=>track(i+4))];
 assert.deepEqual(selectDiscoveryTracks(rows,'source').map(x=>x.title),['Song 3','Song 4','Song 5','Song 6','Song 7']);
});
test('top tracks cached, exact artist required and provider order preserved',async()=>{
 const cache=new Map(),store={get:async k=>cache.get(k),put:async(k,v)=>cache.set(k,v),acquire:async()=>true};let calls=0;
 const fetcher=async url=>{calls++;if(url.includes('/partner/track/count'))return Response.json({result:'success',spotify_track_id:new URL(url).searchParams.get('id'),streams:12345});return Response.json(url.includes('/search?')?{artists:{items:[{id:'0000000000000000000001',name:'Source'}]}}:{tracks:[track(8,['Source']),track(6,['Source'])]});};
 const r=await spotifyDiscovery('top','Source',undefined,'secret',store,fetcher);assert.equal(r.rows[0].title,'Song 8');
 await spotifyDiscovery('top','Source',undefined,'secret',store,fetcher);assert.equal(calls,5);assert.equal(r.rows[0].streams,12345);assert.ok(!JSON.stringify([...cache]).includes('secret'));
});
test('ambiguous artists do not trigger a top tracks request',async()=>{
 const store={get:async()=>null,put:async()=>{},acquire:async()=>true};let calls=0;
 await assert.rejects(spotifyDiscovery('top','Source',undefined,'secret',store,async()=>{calls++;return Response.json({artists:[{id:'0000000000000000000001',name:'Source'},{id:'0000000000000000000002',name:'Source'}]});}));assert.equal(calls,1);
});

test('current library exclusion precedes limit and preserves editions and provider order',()=>{
 const rows=selectDiscoveryTracks(Array.from({length:10},(_,i)=>track(i)), '',50);
 const library=[{title:'Song 0',artist:'OTHER'},{title:'Song 1',artist:'Other'},{title:'Song 2 (Live)',artist:'Other'}];
 assert.deepEqual(excludeLibraryTracks(rows,library).map(t=>t.title),['Song 2','Song 3','Song 4','Song 5','Song 6']);
 library.push({title:'Song 2',artist:'Other'});
 assert.equal(excludeLibraryTracks(rows,library)[0].title,'Song 3');
});

test('similar tracks require corroborating genres, not generic or missing filler',()=>{
 assert.deepEqual(discoveryGenres({insights:{genres:[{name:'Symphonic Metal'},'Power Metal']}}),['symphonic metal','power metal']);
 assert.equal(sharesDiscoveryGenre(['symphonic metal'],['power metal']),true);
 for(const genres of [['pop'],['hip hop'],['samba'],[],['rock']])assert.equal(sharesDiscoveryGenre(['symphonic metal'],genres),false);
 assert.equal(sharesDiscoveryGenre(['rock'],['rock']),false);
});

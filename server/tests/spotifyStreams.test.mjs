import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const c=await build({entryPoints:['src/spotifyStreams.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {parseCheckLeaked,spotifyStreams,matchesSpotify,spotifyTrack}=await import('data:text/javascript;base64,'+Buffer.from(c.outputFiles[0].text).toString('base64'));
const q={title:'Sancta Terra',artist:'Epica',album:'The Divine Conspiracy',durationSeconds:298};
test('provider response rejects absent, invalid or wrong-ISRC counts; zero means under 1000',()=>{
 const b={result:'success',spotify_track_id:'7qiZfU4dY1lWllzX7mPBI3',streams:0};
 assert.equal(parseCheckLeaked(b,'DED830710212').below1000,true);
 for(const streams of [null,'',true,-1,1.5,'bad'])assert.throws(()=>parseCheckLeaked({...b,streams},'DED830710212'));
 assert.throws(()=>parseCheckLeaked({...b,isrc:'WRONG'},'DED830710212'));
});
test('cache prevents repeat provider calls and never stores secret',async()=>{
 const values=new Map();const store={get:async k=>values.get(k),put:async(k,v)=>values.set(k,v),acquire:async()=>true};let calls=0;
 const track={id:'7qiZfU4dY1lWllzX7mPBI3',name:q.title,artists:[{name:q.artist}],album:{name:q.album},duration_ms:298000,external_ids:{isrc:'DED830710212'}};
 const fetcher=async(u,opts)=>{calls++;assert.equal(opts.headers['x-rapidapi-key'],'test-secret');if(u.includes('/search?'))return Response.json({tracks:{items:[track]}});if(u.includes('/tracks/'))return Response.json(track);return Response.json({result:'success',spotify_track_id:track.id,isrc:'DED830710212',streams:5000});};
 const r=await spotifyStreams(q,'test-secret',store,fetcher);assert.equal(r.streams,5000);await spotifyStreams(q,'test-secret',store,fetcher);assert.equal(calls,3);assert.ok(!JSON.stringify([...values]).includes('test-secret'));
});
const routeBuild=await build({entryPoints:['src/discoveryRoute.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {workerDiscovery}=await import('data:text/javascript;base64,'+Buffer.from(routeBuild.outputFiles[0].text).toString('base64'));
test('durable snapshot is reused even with pull=1 and no provider key',async()=>{
 const snapshot={...q,status:'found',streams:9133120,updatedAt:'2026-01-01T00:00:00Z'};
 const env={DB:{prepare(sql){assert.match(sql,/spotify_stream_snapshots/);return {bind(){return this;},first:async()=>({body:JSON.stringify(snapshot)})};}}};
 const r=await workerDiscovery(env,new URL('https://example.org/discovery/spotify-streams?'+new URLSearchParams({...q,pull:'1'})));
 assert.deepEqual(await r.json(),snapshot);
});
test('opening an uncached track never pulls provider data',async()=>{
 const env={DB:{prepare(){return {bind(){return this;},first:async()=>null};}}};
 const r=await workerDiscovery(env,new URL('https://example.org/discovery/spotify-streams?'+new URLSearchParams(q)));
 assert.deepEqual(await r.json(),{status:'not_loaded'});
});

test('metadata normalizes apostrophes but rejects wrong album, live and duration',()=>{
 const query={title:"Insanity's Crescendo",artist:'Dark Tranquillity',album:"The Mind's I",durationSeconds:412};
 const t=spotifyTrack({data:{uri:'spotify:track:7qiZfU4dY1lWllzX7mPBI3',name:'Insanity’s Crescendo',artists:{items:[{profile:{name:query.artist}}]},albumOfTrack:{name:'The Mind’s I'},duration:{totalMilliseconds:412000}}});
 assert.equal(matchesSpotify(t,query),true);
 for(const wrong of [{...t,title:t.title+' (Live)'},{...t,album:'Other'},{...t,durationSeconds:450}])assert.equal(matchesSpotify(wrong,query),false);
});
test('album separators and Apple Single suffix are cosmetic; edition words are not',()=>{
 const t={id:'7qiZfU4dY1lWllzX7mPBI3',title:'La Maritza',artists:['Therion'],album:'Les Fleurs du mal',durationSeconds:232,isrc:null};
 assert.equal(matchesSpotify(t,{title:t.title,artist:'Therion',album:'Les-fleurs-du-mal',durationSeconds:232}),true);
 assert.equal(matchesSpotify({...t,album:'Test'},{title:t.title,artist:'Therion',album:'Test - Single',durationSeconds:232}),true);
 assert.equal(matchesSpotify({...t,album:'Test (Remastered)'},{title:t.title,artist:'Therion',album:'Test',durationSeconds:232}),false);
});

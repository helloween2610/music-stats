import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const load=async path=>{
 const result=await build({entryPoints:[path],bundle:true,write:false,format:'esm',platform:'node'});
 return import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
};
const forbidden=()=>{throw Error('Disabled service performed I/O');};
const store={get:forbidden,put:forbidden,acquire:forbidden};
const track={id:'TR00001',title:'Song',artist:'Artist'};
test('disabled Last.fm import does not fetch, read or mutate the database',async()=>{
 const {syncLastfm}=await load('src/lastfm.ts');
 const original=globalThis.fetch;globalThis.fetch=forbidden;
 try {assert.deepEqual(await syncLastfm({DB:{prepare:forbidden}},{lookbackDays:7}),{fetched:0,inserted:0,reconciled:0,deleted:0,complete:false,lookbackDays:7});}
 finally{globalThis.fetch=original;}
});
test('disabled Last.fm metadata performs no I/O',async()=>{
 const {lastfmMetadata}=await load('src/lastfmMetadata.ts');
 assert.equal((await lastfmMetadata(track,'key',store,forbidden)).status,'not_found');
});
test('disabled Last.fm similar songs and albums perform no I/O',async()=>{
 const {lastfmSimilar}=await load('src/lastfmSimilar.ts');
 const {lastfmSimilarAlbums}=await load('src/lastfmSimilarAlbums.ts');
 assert.deepEqual((await lastfmSimilar(track,'key',store,forbidden)).tracks,[]);
 assert.deepEqual((await lastfmSimilarAlbums('Artist','Album','key',store,forbidden)).albums,[]);
});
test('disabled Last.fm now playing performs no I/O',async()=>{
 const {lastfmNowPlaying}=await load('src/lastfmNowPlaying.ts');
 assert.equal((await lastfmNowPlaying('user','key',store,forbidden)).track,null);
});

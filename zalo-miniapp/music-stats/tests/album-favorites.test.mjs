import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['../../shared/album-favorites.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {mergeAlbumFavorites,albumFavoriteKey,cleanAlbumFavorite}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const row={artist:'In Flames',title:'Subterranean',value:true,updatedAt:100,commandId:'a'};
test('favorite identity ignores case/spacing but keeps artist and editions distinct',()=>{
 assert.equal(albumFavoriteKey(' In Flames ','Subterranean'),albumFavoriteKey('in flames','subterranean'));
 assert.notEqual(albumFavoriteKey('In Flames','Subterranean'),albumFavoriteKey('In Flames','Subterranean (Deluxe)'));
 assert.notEqual(albumFavoriteKey('Other','Subterranean'),albumFavoriteKey('In Flames','Subterranean'));
});
test('unfavorite tombstone wins against stale device and merges are order independent',()=>{
 const off={...row,value:false,updatedAt:101,commandId:'b'};
 assert.deepEqual(mergeAlbumFavorites([row],[off]),[off]);
 assert.deepEqual(mergeAlbumFavorites([off],[row]),[off]);
 assert.equal(mergeAlbumFavorites([row],[row]).length,1);
 assert.equal(cleanAlbumFavorite({...row,value:'yes'}),null);
});
const store=new Map(),target=new EventTarget();
globalThis.localStorage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)};
globalThis.window=target;
let remote=[],offline=true,waiter;
globalThis.favApi={
 getFresh:async()=>({rows:remote}),
 postJson:async(_path,row)=>{if(offline)throw Error('offline');if(waiter)await waiter();remote=mergeAlbumFavorites(remote,[row]);return {status:200,data:{row:remote.find(r=>albumFavoriteKey(r.artist,r.title)===albumFavoriteKey(row.artist,row.title))}};}
};
const bundle=await build({entryPoints:['src/lib/album-favorites.ts'],bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'mocks',setup(b){
 b.onResolve({filter:/^(@\/config|\.\/api|\.\/last-good|\.\/album-groups)$/},a=>({path:a.path,namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='@/config'?"export const API_BASE='test',API_TOKEN='test';":a.path==='./api'?"export const getFresh=(...a)=>globalThis.favApi.getFresh(...a),postJson=(...a)=>globalThis.favApi.postJson(...a);":a.path==='./last-good'?"export const cacheScope=()=> 'test';":"export const canonicalAlbum=(_a,t)=>t;",loader:'js'}));
}}]});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
test('offline favorite persists and later sync retains a toggle during an in-flight acknowledgement',async()=>{
 assert.equal(api.toggleAlbumFavorite('In Flames','Subterranean'),true);await api.syncAlbumFavorites();
 assert.equal(api.isAlbumFavorite('In Flames','Subterranean'),true);
 assert.ok([...store.keys()].some(k=>k.endsWith(':pending')&&JSON.parse(store.get(k)).length===1));
 offline=false;let release;waiter=()=>new Promise(r=>{release=r;waiter=null;});
 const sync=api.syncAlbumFavorites();await new Promise(r=>setTimeout(r,0));
 assert.equal(api.toggleAlbumFavorite('In Flames','Subterranean'),false);release();await sync;
 assert.equal(api.isAlbumFavorite('In Flames','Subterranean'),false);assert.equal(remote[0].value,false);
 assert.ok([...store.keys()].some(k=>k.endsWith(':pending')&&JSON.parse(store.get(k)).length===0));
});

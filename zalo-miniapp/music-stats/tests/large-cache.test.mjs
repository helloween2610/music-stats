import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/large-cache.ts'],bundle:true,write:false,format:'esm',platform:'node'});
let seq=0;
const key='music-stats:last-good:v1:abc:library-metadata';
function setup(factory=new IDBFactory(),initial={}){
 const data=new Map(Object.entries(initial));
 globalThis.window={localStorage:{get length(){return data.size},key:i=>[...data.keys()][i],getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},addEventListener(){}};
 globalThis.document={addEventListener(){}};globalThis.indexedDB=factory;
 return data;
}
async function module(){return import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text+`\n//${++seq}`).toString('base64'));}
test('migration commits before removing source; preferences and pending history survive; restart offline restores',async()=>{
 const factory=new IDBFactory();const prefs='music-stats:last-good:v1:abc:album-favorites-v1';
 const data=setup(factory,{[key]:'original',[prefs]:'favorites','music-stats:native-play-outbox:v1':'pending'});
 const m=await module();await m.initializeLargeCache();assert.equal(data.has(key),false);assert.equal(data.get(prefs),'favorites');assert.equal(data.get('music-stats:native-play-outbox:v1'),'pending');
 m.largeCacheStorage.setItem(key,'newest');await m.flushLargeCache();
 setup(factory);const reopened=await module();await reopened.initializeLargeCache();assert.equal(reopened.largeCacheStorage.getItem(key),'newest');
});
test('failed open preserves source and does not fall back to large localStorage writes',async()=>{
 const data=setup({open(){throw new Error('unavailable')}},{[key]:'original'});const m=await module();await m.initializeLargeCache();
 m.largeCacheStorage.setItem(key,'new');await m.flushLargeCache();assert.equal(data.get(key),'original');assert.equal(m.largeCacheStorage.getItem(key),'new');assert.equal(m.largeCacheHealth.blocked,1);
});
test('shared budget handles multiple caches and refuses preference keys',async()=>{
 setup();const m=await module();await m.initializeLargeCache();
 const a='a'.repeat(18*1024*1024);m.largeCacheStorage.setItem(key,a);m.largeCacheStorage.setItem('stats:native-player-semantics:v1',a);await m.flushLargeCache();
 assert.ok(m.largeCacheHealth.bytes<=m.CACHE_BUDGET);assert.equal(m.largeCacheHealth.keys,1);
 assert.throws(()=>m.largeCacheStorage.setItem('music-stats:native-play-outbox:v1','[]'));
 assert.equal(m.isLargeCacheKey('music-stats:last-good:v1:abc:random-playback-v1'),false);
});
test('aborted write retains old source, latches failure, and never retries in a loop',async()=>{
 const factory=new IDBFactory();const data=setup(factory,{[key]:'original'});
 const open=factory.open.bind(factory);let writes=0;
 factory.open=(...args)=>{const req=open(...args);req.addEventListener('success',()=>{const db=req.result,transaction=db.transaction.bind(db);db.transaction=(...args)=>{const tx=transaction(...args);if(args[1]==='readwrite'){writes++;queueMicrotask(()=>tx.abort())}return tx;};});return req;};
 const m=await module();await m.initializeLargeCache();assert.equal(data.get(key),'original');assert.equal(writes,1);
 for(let i=0;i<10;i++){m.largeCacheStorage.setItem(key,'new'+i);await m.flushLargeCache();}assert.equal(writes,1);assert.equal(m.largeCacheHealth.failures,1);
});

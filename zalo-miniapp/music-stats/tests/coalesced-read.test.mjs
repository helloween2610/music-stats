import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/coalesced-read.ts'],bundle:true,write:false,format:'esm'});
const {coalescedRead}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('26 concurrent readers share one read; expiry and invalidation refresh',async()=>{
 let n=0,time=0;const cache=coalescedRead(async()=>++n,30,()=>time);
 assert.deepEqual(await Promise.all(Array.from({length:26},()=>cache.load())),Array(26).fill(1));
 time=29;assert.equal(await cache.load(),1);time=30;assert.equal(await cache.load(),2);
 cache.invalidate();assert.equal(await cache.load(),3);
});
test('failed reads retry and stale in-flight results cannot replace new generation',async()=>{
 let n=0;const cache=coalescedRead(async()=>{if(++n===1)throw Error('offline');return n;},30);
 await assert.rejects(cache.load());assert.equal(await cache.load(),2);
 const resolves=[];const other=coalescedRead(()=>new Promise(r=>resolves.push(r)),30);
 const old=other.load();await Promise.resolve();other.invalidate();const fresh=other.load();await Promise.resolve();
 resolves[1](2);await fresh;resolves[0](1);await old;assert.equal(await other.load(),2);
});

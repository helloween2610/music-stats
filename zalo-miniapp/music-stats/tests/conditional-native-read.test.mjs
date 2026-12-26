import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/conditional-native-read.ts'],bundle:true,write:false,format:'esm',platform:'node'});const {ConditionalNativeReadCache}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('identical fresh native response reuses object; changed response replaces it immediately',async()=>{
 const cache=new ConditionalNativeReadCache();let tag='a',data={rows:[{plays:1}]},sent=[];
 const send=async p=>{sent.push(p);return p.__ifNoneMatch===tag?{status:200,etag:tag,notModified:true,body:''}:{status:200,etag:tag,body:JSON.stringify(data)}};
 const first=await cache.read('/local-stats',{action:'alltime'},send);
 for(let i=0;i<54;i++)assert.equal(await cache.read('/local-stats',{action:'alltime'},send),first);
 tag='b';data.rows[0].plays=2;const next=await cache.read('/local-stats',{action:'alltime'},send);assert.notEqual(next,first);assert.equal(next.rows[0].plays,2);assert.equal(first.rows[0].plays,1);assert.equal(cache.unchanged,54);assert.equal(sent.length,56,'native is checked every time, no TTL hiding changes');
});
test('expired weak referent sends no validator; index bounded; unsupported and mutation paths bypass protocol',async()=>{
 const refs=[];const cache=new ConditionalNativeReadCache(v=>{const ref={value:v,deref(){return this.value}};refs.push(ref);return ref});let last;
 const send=async p=>{last=p;return {status:200,etag:'x',body:'{"rows":[]}'}};
 await cache.read('/local-stats',{action:'ratings'},send);refs[0].value=undefined;await cache.read('/local-stats',{action:'ratings'},send);assert.equal(last.__ifNoneMatch,undefined);
 for(let i=0;i<80;i++)await cache.read('/local-stats',{action:'alltime',asOf:String(i)},send);assert.equal(cache.size,48);
 await cache.read('/local-stats',{action:'bonus-command-sync'},send);assert.equal(last.__conditional,undefined);await cache.read('/control',{action:'alltime'},send);assert.equal(last.__conditional,undefined);
 const oldEngine=new ConditionalNativeReadCache(undefined); // explicit unavailable constructor tested with null cast below
 const fallback=new ConditionalNativeReadCache(null);await fallback.read('/local-stats',{action:'alltime'},send);assert.equal(last.__conditional,undefined);
});
test('old native builds, errors and inconsistent validators never fabricate a cached success',async()=>{
 const c=new ConditionalNativeReadCache();assert.deepEqual(await c.read('/local-stats',{action:'alltime'},async()=>({status:200,body:'{"rows":[]}'})),{rows:[]});
 await assert.rejects(c.read('/local-stats',{action:'alltime'},async()=>({status:500,body:'{"error":"failed"}'})),/failed/);
 await assert.rejects(c.read('/local-stats',{action:'alltime'},async()=>({status:200,notModified:true,etag:'missing',body:''})),/no matching/);
});

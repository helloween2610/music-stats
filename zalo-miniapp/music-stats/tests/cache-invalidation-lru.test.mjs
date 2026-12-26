import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build,transform} from 'esbuild';

test('revision invalidation terminates when its predicate reads and reorders the LRU cache',async()=>{
 const built=await build({entryPoints:['src/lib/bounded-read-cache.ts'],bundle:true,write:false,format:'esm'});
 const {BoundedReadCache}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
 const source=readFileSync('src/lib/api.ts','utf8');
 const code=(await transform(source.slice(source.indexOf('export function invalidate('),source.indexOf('export async function postJson(')).replaceAll('export function','function'),{loader:'ts'})).code;
 const cache=new BoundedReadCache(128);
 const warm={st:'ok',local:true,data:{count:17},at:100};
 cache.set('/native',warm);cache.set('/pending',{st:'loading',local:true,data:null,at:100});cache.set('/remote',{st:'ok',local:false,data:{},at:100});
 const force=new Set(),settle=new Set();let notifications=0,reads=0;
 const invalidate=new Function('CACHE','FORCE_REFRESH','NATIVE_REFRESH_AFTER_SETTLE','notify',code+';return invalidate;')(cache,force,settle,()=>notifications++);
 invalidate(path=>{
   assert.ok(++reads<=10,'cache predicate was revisited indefinitely');
   return !cache.get(path)?.local;
 });
 assert.equal(reads,3);assert.equal(cache.has('/remote'),false);assert.equal(cache.get('/native'),warm);assert.equal(warm.at,100);
 invalidate(path=>{assert.ok(++reads<=20);cache.get(path);return true;});
 assert.equal(warm.at,0);assert.deepEqual(warm.data,{count:17});assert.equal(settle.has('/pending'),true);assert.ok(notifications>0);
});

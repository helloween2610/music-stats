import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transform} from 'esbuild';
const {code}=await transform(readFileSync('src/lib/latest-mode-update.ts','utf8'),{loader:'ts',format:'esm'});
const {createLatestModeUpdate}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('slow native updates show each tap immediately and serialize newest selection',async()=>{
 const sent=[],shown=[],replies=[];let settled=0;
 const u=createLatestModeUpdate('all',v=>{sent.push(v);return new Promise(resolve=>replies.push(resolve));},v=>shown.push(v),()=>assert.fail('unexpected failure'),()=>settled++);
 u.update('one');u.update('stop');u.update('all');
 assert.deepEqual(shown,['one','stop','all']);assert.deepEqual(sent,['one']);assert.equal(u.pending,true);
 u.confirm('stale');assert.equal(shown.at(-1),'all');
 replies.shift()('one');await flush();assert.deepEqual(sent,['one','all']);assert.equal(shown.at(-1),'all');
 replies.shift()('all');await flush();assert.equal(u.pending,false);assert.equal(settled,1);
});
test('native failure rolls back to confirmed state and permits retry',async()=>{
 const shown=[],errors=[];let reject;
 const u=createLatestModeUpdate('all',()=>new Promise((_,r)=>reject=r),v=>shown.push(v),e=>errors.push(e),()=>{});
 u.update('stop');reject(new Error('queue unavailable'));await flush();
 assert.deepEqual(shown,['stop','all']);assert.equal(errors.length,1);assert.equal(u.pending,false);
 u.confirm('one');assert.equal(shown.at(-1),'one');
});

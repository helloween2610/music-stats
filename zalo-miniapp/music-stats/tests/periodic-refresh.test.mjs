import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/periodic-refresh.ts'],bundle:true,write:false,format:'esm',platform:'browser'});
const {windowRefreshGate}=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const epoch=()=>Date.parse('2026-12-12T00:00:00+07:00');
const ms=s=>Date.parse(s+'+07:00');
test('successful read survives wake/relaunch; new Vietnam slots become due',()=>{
 const saved=new Map(), storage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)};
 let now=ms('2026-12-12T09:00:00');
 const gate=windowRefreshGate('test',storage,()=>now,()=>Math.floor((now+7*3600000)/86400000)*86400000-7*3600000+(new Date(now+7*3600000).getUTCHours()>=16?16*3600000:0));
 assert.equal(gate.due(),true);gate.complete();assert.equal(gate.due(),false);
 const reopened=windowRefreshGate('test',storage,()=>now,()=>Math.floor((now+7*3600000)/86400000)*86400000-7*3600000+(new Date(now+7*3600000).getUTCHours()>=16?16*3600000:0));assert.equal(reopened.due(),false);
 now=ms('2026-12-12T16:00:00');assert.equal(reopened.due(),true);
 // Failed/offline reads never complete the gate.
 now+=60000;assert.equal(reopened.due(),true);reopened.complete();assert.equal(reopened.due(),false);
 now=ms('2026-12-13T00:00:00');assert.equal(reopened.due(),true);
 now=ms('2026-12-16T08:00:00');assert.equal(reopened.due(),true);
});
test('manual success refreshes the current slot without postponing the next slot',()=>{
 let now=ms('2026-12-12T15:59:00');const gate=windowRefreshGate('test',{getItem:()=>null,setItem:()=>{}},()=>now,()=>now>=ms('2026-12-12T16:00:00')?ms('2026-12-12T16:00:00'):epoch());
 gate.complete();gate.complete();assert.equal(gate.due(),false);
 now=ms('2026-12-12T16:00:00');assert.equal(gate.due(),true);
});

test('closed app and wake do not activate a refresh slot',()=>{
 let now=ms('2026-12-12T09:00:00');const gate=windowRefreshGate('new',{getItem:()=>null,setItem:()=>{}},()=>now);
 assert.equal(gate.due(),false);now=ms('2026-12-16T17:00:00');assert.equal(gate.due(),false);
});

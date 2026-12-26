import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/playlist-change-refresh.ts'],bundle:true,write:false,format:'esm'});
const {playlistChangeRefresh}=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
test('library changes refresh immediately and again after a successful earlier read',async()=>{
 let calls=0;const refresh=playlistChangeRefresh(async()=>{calls++;});
 await refresh();await refresh();assert.equal(calls,2);
});
test('changes during an in-flight read coalesce into a follow-up read',async()=>{
 let calls=0,release;const refresh=playlistChangeRefresh(()=>{calls++;return calls===1?new Promise(r=>release=r):Promise.resolve();});
 const first=refresh();assert.equal(refresh(),first);assert.equal(refresh(),first);
 release();await first;assert.equal(calls,2);
});
test('failed read can retry and a newer queued change is not discarded',async()=>{
 let reject,calls=0;const refresh=playlistChangeRefresh(()=>{calls++;return calls===1?new Promise((_,r)=>reject=r):Promise.resolve();});
 const first=refresh();refresh();reject(new Error('old read invalidated'));await first;assert.equal(calls,2);
 let fail=true;const retry=playlistChangeRefresh(async()=>{if(fail)throw new Error('offline');});
 await assert.rejects(retry(),/offline/);fail=false;await retry();
});

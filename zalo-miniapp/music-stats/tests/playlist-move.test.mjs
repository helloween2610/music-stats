import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/playlist-move.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {playlistMoveOrder:move}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('single occurrence preserves old move semantics',()=>{assert.deepEqual(move(5,[1],1,4),[0,2,3,4,1]);assert.deepEqual(move(5,[4],4,1),[0,4,1,2,3]);});
test('noncontiguous selection moves together in original order, up and down',()=>{assert.deepEqual(move(6,[3,1],1,5),[0,2,4,5,1,3]);assert.deepEqual(move(6,[3,5],5,0),[3,5,0,1,2,4]);});
test('dropping inside selection is a no-op; repeated source indices are deduped',()=>{assert.deepEqual(move(4,[1,2],1,2),[0,1,2,3]);assert.deepEqual(move(4,[1,1],1,3),[0,2,3,1]);});
test('invalid selection cannot produce a destructive partial roster',()=>{for(const args of [[4,[],1,2],[4,[9],9,1],[4,[1],2,3],[4,[1],1,-1]])assert.throws(()=>move(...args));});
test('all results preserve every occurrence exactly once',()=>{for(let n=2;n<8;n++)for(let mask=1;mask<(1<<n);mask++){const selected=Array.from({length:n},(_,i)=>i).filter(i=>mask&(1<<i));for(let to=0;to<n;to++){const order=move(n,selected,selected[0],to);assert.deepEqual([...order].sort((a,b)=>a-b),Array.from({length:n},(_,i)=>i));}}});

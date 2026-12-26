import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['src/lib/shuffle-queue.ts'],bundle:true,write:false,format:'esm'});
const {ShuffleQueueProjection}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const ids=Array.from({length:11},(_,i)=>String(i));
const state=(current,shuffleMode='songs',items=ids,extra={})=>({queue:items.map((id,index)=>({id,title:id,current:index===current})),currentIndex:current,queueTitle:'test',history:[],shuffleMode,repeatMode:'none',...extra});
const remaining=s=>s.queue.filter(i=>i.upcoming).map(i=>i.id);
test('idle playback ticks preserve queue identity for library/ranking subscribers',()=>{
 for(const mode of ['off','songs']){
  const p=new ShuffleQueueProjection();
  let previous=p.project(state(0,mode));
  const queue=previous.queue;
  for(let elapsed=0;elapsed<10000;elapsed++){
   const input={...previous,nowPlaying:{elapsed,playing:true}};
   previous=p.project(input);
   assert.equal(previous,input);
   assert.equal(previous.queue,queue);
   assert.equal(previous.nowPlaying.elapsed,elapsed);
  }
  const transitioned=p.project({...previous,currentIndex:1,queue:queue.map((item,index)=>({...item,current:index===1}))});
  assert.notEqual(transitioned.queue,queue);
  assert.equal(transitioned.queue[1].upcoming,false);
  assert.deepEqual(remaining(transitioned),ids.slice(2));
 }
});
test('10 pending rows: enabling shuffle keeps order, 8 then 5 removes only visited occurrences',()=>{
 const p=new ShuffleQueueProjection();
 assert.deepEqual(remaining(p.project(state(0,'off'))),ids.slice(1));
 assert.deepEqual(remaining(p.project(state(0))),ids.slice(1));
 assert.deepEqual(remaining(p.project(state(8))),['1','2','3','4','5','6','7','9','10']);
 const result=p.project(state(5));
 assert.deepEqual(remaining(result),['1','2','3','4','6','7','9','10']);
 assert.equal(result.currentIndex,5);
 assert.deepEqual(result.queue.map(i=>i.id),ids);
 assert.deepEqual(remaining(p.project(state(5))),remaining(result));
});
test('sequential prefix remains consumed when shuffle starts halfway through',()=>{
 const p=new ShuffleQueueProjection();p.project(state(3,'off'));
 assert.deepEqual(remaining(p.project(state(8))),['4','5','6','7','9','10']);
 assert.deepEqual(remaining(p.project(state(5,'off'))),ids.slice(6));
});
test('duplicate songs are distinct queue occurrences',()=>{
 const p=new ShuffleQueueProjection(),q=['A','B','A','C'];
 p.project(state(0,'off',q));
 assert.deepEqual(remaining(p.project(state(1,'songs',q))),['A','C']);
 assert.deepEqual(remaining(p.project(state(2,'songs',q))),['C']);
});
test('adding, moving and removing distinct pending items preserves consumed items',()=>{
 const p=new ShuffleQueueProjection();p.project(state(0,'off'));p.project(state(8));
 const q=['0','10','new','1','2','3','4','5','6','8','9'];
 assert.deepEqual(remaining(p.project(state(9,'songs',q))),['10','new','1','2','3','4','5','6','9']);
});
test('new playback session resets consumption and repeat-all starts another pass',()=>{
 const p=new ShuffleQueueProjection(),q=['A','B','C'];
 p.project(state(0,'off',q));p.project(state(2,'songs',q));p.project(state(1,'songs',q));
 assert.deepEqual(remaining(p.project(state(2,'songs',q,{repeatMode:'all'}))),['A','B']);
 p.reset();assert.deepEqual(remaining(p.project(state(0,'off',q))),['B','C']);
});
test('new native history catches background completions without reviving consumed rows',()=>{
 const p=new ShuffleQueueProjection();p.project(state(0,'off'));
 assert.deepEqual(remaining(p.project(state(5,'songs',ids,{history:[{id:'8',title:'8'}]}))),['1','2','3','4','6','7','9','10']);
});

test('attaching to an already shuffled queue uses native history, never a numerical prefix',()=>{
 const p=new ShuffleQueueProjection();
 assert.deepEqual(remaining(p.project(state(8,'songs',ids,{history:[{id:'0',title:'0'}]}))),['1','2','3','4','5','6','7','9','10']);
});

test('menu shuffle starts in original order and consumes random songs without reordering',()=>{
 const p=new ShuffleQueueProjection();
 assert.deepEqual(remaining(p.project(state(0))),ids.slice(1));
 assert.deepEqual(remaining(p.project(state(8))),['1','2','3','4','5','6','7','9','10']);
 assert.deepEqual(remaining(p.project(state(5))),['1','2','3','4','6','7','9','10']);
});

test('Mac menu shuffle delegates randomness to Music rather than shuffling the roster',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile('macos/StatsMac/MusicBridge.swift','utf8');
 const actions=source.slice(source.indexOf('    func playPlaylist('),source.indexOf('    func playQueueItem('));
 assert.doesNotMatch(actions,/\.shuffle\(\)/);
 assert.equal((actions.match(/activateTemporaryManagedQueue\(shuffle:/g)||[]).length,3);
 assert.ok(source.includes('set shuffle enabled to '+String.fromCharCode(92)+'(shuffle ? "true" : "false")'));
 const bridge=await readFile('src/lib/ios-bridge.ts','utf8');
 const mixed=bridge.slice(bridge.indexOf('export async function playSectionFromHereInNativeApp'),bridge.indexOf('export async function addTrackToPlaylistInNativeApp'));
 assert.doesNotMatch(mixed,/Math.random/);
 assert.ok(mixed.includes("shuffleMode==='songs') !== (action==='shuffle')"));
});

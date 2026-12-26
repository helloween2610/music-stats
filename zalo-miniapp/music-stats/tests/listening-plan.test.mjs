import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/listening-plan.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const source=Buffer.from(built.outputFiles[0].text).toString('base64');
const storage=new Map();
globalThis.localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
globalThis.window=new EventTarget();
const plan=await import('data:text/javascript;base64,'+source);
test('keeps types and distinct song occurrences separate, persists additions, removes only selected item',()=>{
 const song={kind:'song',applePid:'ab12',title:'Same',artist:'Artist',album:'One'};
 const album={kind:'album',title:'Same',artist:'Artist'};
 const playlist={kind:'playlist',id:'p1',title:'Same'};
 let changes=0;const stop=plan.subscribeListeningPlan(()=>changes++);
 for(const item of [song,album,playlist])assert.equal(plan.toggleListeningPlan(item),true);
 assert.equal(plan.listeningPlanSnapshot().length,3);
 assert.equal(JSON.parse([...storage.values()][0]).length,3);
 assert.equal(plan.toggleListeningPlan({...song,applePid:'AB12'}),false);
 assert.deepEqual(plan.listeningPlanSnapshot().map(row=>row.kind),['playlist','album']);
 assert.equal(changes,4);stop();
});
test('failed persistence does not remove cached entries',()=>{
 const before=plan.listeningPlanSnapshot();const saved=localStorage.setItem;
 localStorage.setItem=()=>{throw new Error('full');};
 assert.throws(()=>plan.toggleListeningPlan(before[0]));
 assert.equal(plan.listeningPlanSnapshot(),before);
 localStorage.setItem=saved;
});

test('catalog save preserves playback identity without a local library id',()=>{
 const song={kind:'song',title:'Pinball Map (Live)',artist:'In Flames',album:'Used & Abused',storeId:'1551769700',catalogUrl:'https://music.apple.com/vn/song/1551769700',outsideLibrary:true,durationSeconds:270};
 assert.equal(plan.toggleListeningPlan(song),true);
 const stored=plan.listeningPlanSnapshot().find(row=>row.storeId===song.storeId);
 assert.equal(stored.id,undefined);
 for(const key of ['storeId','catalogUrl','outsideLibrary','durationSeconds']) assert.equal(stored[key],song[key]);
 assert.equal(plan.toggleListeningPlan(song),false);
});

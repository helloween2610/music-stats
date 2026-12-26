import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/queue-replacement.ts'],bundle:true,write:false,format:'esm'});
const code=outputFiles[0].text;
const {hasUnfinishedQueue,runQueueReplacement,chooseOverdueArtist}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const state=(elapsed=20)=>({queue:[{current:true}],currentIndex:0,repeatMode:'none',nowPlaying:{title:'Song',duration:100,elapsed,playing:false}});
test('paused unfinished, upcoming, and repeating queues require confirmation; empty and completed do not',()=>{
 assert.equal(hasUnfinishedQueue(null),false);
 assert.equal(hasUnfinishedQueue({...state(),queue:[],repeatMode:'all',nowPlaying:{...state().nowPlaying,playing:true}}),false);
 assert.equal(hasUnfinishedQueue(state()),true);
 assert.equal(hasUnfinishedQueue(state(100)),false);
 assert.equal(hasUnfinishedQueue({...state(100),queue:[{current:true},{upcoming:true}]}),true);
 assert.equal(hasUnfinishedQueue({...state(100),repeatMode:'all'}),true);
});
test('cancel preserves playback, confirm runs exactly once, duplicate pending requests do not run',async()=>{
 let dialog;
 const make=tag=>({tag,children:[],setAttribute(){},append(...children){this.children.push(...children)},showModal(){dialog=this},close(){this.onclose?.()},remove(){},focus(){}});
 globalThis.document={activeElement:null,createElement:make,body:{append(){}}};
 let calls=0;
 const cancel=runQueueReplacement(state(),()=>calls++);
 await runQueueReplacement(state(),()=>calls++);
 assert.equal(calls,0);
 dialog.children.find(child=>child.tag==='div').children[0].onclick();await cancel;assert.equal(calls,0);
 const confirm=runQueueReplacement(state(),()=>calls++);
 dialog.children.find(child=>child.tag==='div').children[1].onclick();await confirm;assert.equal(calls,1);
 await runQueueReplacement(state(100),()=>calls++);assert.equal(calls,2);
});

test('artist picker dismisses on backdrop tap, but not inside or a drag from inside',async()=>{
 let dialog;
 const make=tag=>({tag,children:[],dataset:{},style:{},setAttribute(){},append(...children){this.children.push(...children)},showModal(){dialog=this},close(){this.onclose?.()},remove(){},focus(){},getBoundingClientRect(){return {left:20,right:300,top:100,bottom:600};}});
 globalThis.document={activeElement:null,createElement:make,body:{append(){}}};
 const result=chooseOverdueArtist([{name:'One'},{name:'Two'}]);
 let settled=false;result.then(()=>{settled=true;});
 const inside={target:dialog,clientX:30,clientY:110};
 const outside={target:dialog,clientX:5,clientY:110};
 dialog.onpointerdown(inside);dialog.onclick(inside);
 await Promise.resolve();assert.equal(settled,false);
 dialog.onpointerdown(inside);dialog.onclick(outside);
 await Promise.resolve();assert.equal(settled,false);
 dialog.onpointerdown(outside);dialog.onclick(outside);
 assert.equal(await result,'');
});

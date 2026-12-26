import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['src/releaseSchedule.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const mod=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

function memoryStore(){
  const values=new Map();
  return {values,async get(key){return values.get(key)??null;},async put(key,value){values.set(key,value);},async list(prefix){return [...values].filter(([key])=>key.startsWith(prefix)).map(([,value])=>value);},async acquire(){return true;}};
}

test('scheduled release scan persists its cursor across bounded queue chunks',async()=>{
  const store=memoryStore(),calls=[];
  const row=n=>({id:`11111111-1111-1111-1111-${String(n).padStart(12,'0')}`,artist:'Band',title:'Album '+n,date:'2026-11-01',type:'Album',owned:false,url:`https://musicbrainz.org/release-group/11111111-1111-1111-1111-${String(n).padStart(12,'0')}`,cover:'',sources:['MusicBrainz']});
  const scanner=async(_tracks,cursor)=>{
    calls.push(cursor);const n=Number(cursor.split('~')[0]);
    return {rows:[row(n)],checked:n+10,total:30,next:n<20?`${n+10}~0`:null,asOf:'2026-10-05',unverified:0};
  };
  await mod.startReleaseScanCycle(store,30,Date.parse('2026-10-05T00:30:00Z'));
  const first=await mod.scanReleasePages([],store,2,Date.parse('2026-10-05T00:31:00Z'),fetch,scanner);
  assert.deepEqual(calls,['0~0','10~0']);assert.equal(first.cursor,'20~0');assert.equal(first.checked,20);
  const second=await mod.scanReleasePages([],store,2,Date.parse('2026-10-05T00:32:00Z'),fetch,scanner);
  assert.equal(second.cursor,null);assert.ok(second.completedAt);assert.equal(second.checked,30);
  assert.equal((await store.list('release-snapshot:v1:')).length,3);
  await mod.scanReleasePages([],store,2,Date.parse('2026-10-05T01:00:00Z'),fetch,scanner);
  assert.deepEqual(calls,['0~0','10~0','20~0']);
});

test('a new 07:30 cycle resets yesterday’s completed cursor without deleting snapshots',async()=>{
  const store=memoryStore();
  store.values.set('release-snapshot:v1:page:old:[]',{rows:[{id:'old'}]});
  store.values.set(mod.RELEASE_SCAN_STATE_KEY,{cursor:null,failed:[],checked:143,total:143,cycleStartedAt:'2026-10-04T00:30:00Z',updatedAt:'2026-10-04T00:40:00Z',completedAt:'2026-10-04T00:40:00Z'});
  const state=await mod.startReleaseScanCycle(store,143,Date.parse('2026-10-05T00:30:00Z'));
  assert.equal(state.cursor,'0~0');assert.equal(state.checked,0);assert.equal(state.total,143);
  assert.ok(store.values.has('release-snapshot:v1:page:old:[]'));
});

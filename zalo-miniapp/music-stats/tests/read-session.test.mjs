import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({stdin:{contents:"export * from './src/lib/read-session';export * from './src/lib/playlist-mode'",resolveDir:process.cwd()},bundle:true,format:'esm',write:false});
const {readSession,matchesPlaylistMode}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const a={name:'First',id:'abc',description:'for READ tonight',items:['a','b']};
const b={name:'Second',id:'def',items:['b','c','d','e']};
const tracks=Object.fromEntries([...'abcde'].map(id=>[id,{persistentId:id,duration:260}]));
test('Read uses descriptions or exact Music IDs, never title alone',()=>{
 assert.ok(matchesPlaylistMode(a,'read'));
 assert.equal(matchesPlaylistMode({...b,name:'Read'},'read'),false);
 for(const mode of ['sleep','work','read']){
  assert.ok(matchesPlaylistMode(b,mode,new Date(),{DEF:'Sleep Work Read'}));
  assert.equal(matchesPlaylistMode(a,mode,new Date(),{DEF:'Sleep Work Read'}),false);
 }
});
test('Read preserves order and tops up with whole tracks from the next playlist, avoiding repeats',()=>{
 const result=readSession([a,b],tracks,15,()=>false,()=>false,()=>.99);
 assert.deepEqual(result.ids,['A','B','C','D']);
 assert.deepEqual(result.sources,[a,b]);
 assert.equal(result.seconds,1040);
});
test('Read shuffles only tagged blocks and returns actual eligible duration when short',()=>{
 const result=readSession([a,b],tracks,30,t=>t.persistentId==='d',p=>p===a,()=>0);
 assert.deepEqual(result.ids,['B','C','E','A']);
 assert.equal(result.seconds,1040);
 assert.deepEqual(readSession([a],tracks,15,()=>false,()=>true,()=>0).ids,['B','A']);
});
test('Mac weekday filter uses the Music description for the same playlist ID',()=>{
 const monday=new Date('2026-12-14T05:00:00Z');
 const playlist={...b,name:'04.3 Folk'};
 assert.ok(matchesPlaylistMode(playlist,'day',monday,{DEF:'Folk Day'}));
 assert.equal(matchesPlaylistMode(playlist,'day',monday,{ABC:'Folk Day'}),false);
});

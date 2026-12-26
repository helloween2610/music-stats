import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/playlist-removal.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {playlistRemovalSelection:select}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('selecting one duplicate removes only its occurrence',()=>{assert.deepEqual(select(['A','B','A'],['a'],[2]),[2]);});
test('noncontiguous selection preserves exact positions',()=>{assert.deepEqual(select(['A','B','C','D'],['D','B'],[3,1]),[1,3]);});
test('changed roster and unresolved identities fail closed',()=>{assert.throws(()=>select(['B','A'],['A'],[0]));assert.throws(()=>select(['A',''],['A'],[0]));});
test('invalid or repeated positions never expand a deletion',()=>{for(const indices of [[-1],[2],[.5],[0,0],[]])assert.throws(()=>select(['A','B'],indices.map(()=> 'A'),indices));});

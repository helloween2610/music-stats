import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({entryPoints:['src/lib/selection-range.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {selectionRange}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
test('shift selection follows visible ordering in either direction',()=>{
 assert.deepEqual(selectionRange(['c','a','d','b'],'a','b'),['a','d','b']);
 assert.deepEqual(selectionRange(['c','a','d','b'],'b','a'),['a','d','b']);
});
test('stale or absent anchor starts at clicked row',()=>{
 assert.deepEqual(selectionRange(['a','b'],undefined,'b'),['b']);
 assert.deepEqual(selectionRange(['a','b'],'removed','b'),['b']);
 assert.deepEqual(selectionRange(['a','b'],'a','removed'),[]);
});
test('duplicate DOM copies do not duplicate selected items; queue occurrences retain distinct keys',()=>{
 assert.deepEqual(selectionRange(['song@0','song@1','song@0','other@2'],'song@0','other@2'),['song@0','song@1','other@2']);
});

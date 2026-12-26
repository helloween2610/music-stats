import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/lyric-tap.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {createLyricTap}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('tap commits exact timestamp once on release',()=>{const calls=[];const h=createLyricTap(t=>calls.push(t));h.start(1,10,20,42.5);assert.deepEqual(calls,[]);h.end(1,11,21);h.end(1,11,21);assert.deepEqual(calls,[42.5]);});
test('drag, cancellation and different pointer suppress seek',()=>{for(const cancel of [h=>h.move(1,10,40),h=>h.cancel(),h=>h.move(2,10,20)]){const calls=[];const h=createLyricTap(t=>calls.push(t));h.start(1,10,20,5);cancel(h);h.end(1,10,20);assert.deepEqual(calls,[]);}});
test('release movement checked even if no move event delivered',()=>{const calls=[];const h=createLyricTap(t=>calls.push(t));h.start(1,10,20,5);h.end(1,100,20);assert.deepEqual(calls,[]);});

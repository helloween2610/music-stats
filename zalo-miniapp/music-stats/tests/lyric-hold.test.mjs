import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/lyric-hold.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {createLyricHold}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
function fixture(){let timer,called=[];const h=createLyricHold(at=>called.push(at),fn=>{timer=fn;return 1;},()=>{timer=undefined;});return {h,called,expire(){const fn=timer;timer=undefined;fn?.();}};}
test('stationary hold seeks once to exact line timestamp',()=>{const f=fixture();f.h.start(1,20,30,42.5);f.h.move(1,22,31);f.expire();f.expire();assert.deepEqual(f.called,[42.5]);});
test('scroll movement, pointer cancellation and teardown prevent seek',()=>{for(const action of [f=>f.h.move(1,20,39),f=>f.h.move(2,20,30),f=>f.h.cancel()]){const f=fixture();f.h.start(1,20,30,42);action(f);f.expire();assert.deepEqual(f.called,[]);}});
test('new gesture replaces previous pending line',()=>{const f=fixture();f.h.start(1,0,0,10);f.h.start(2,0,0,20);f.expire();assert.deepEqual(f.called,[20]);});
test('default scheduler waits 500 milliseconds',async()=>{const original=globalThis.setTimeout;let delay;globalThis.setTimeout=(_fn,ms)=>{delay=ms;return 1;};try{createLyricHold(()=>{}).start(1,0,0,2);assert.equal(delay,500);}finally{globalThis.setTimeout=original;}});

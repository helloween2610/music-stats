import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/play-presentation.ts'],bundle:true,write:false,format:'esm',platform:'node'});
globalThis.window=new EventTarget();
const p=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('presentation waits for requested song, consumes once, normal clears pending',()=>{
 p.requestPlayPresentation('lyrics','Song','Artist');
 assert.equal(p.consumePlayPresentation('Old','Artist'),undefined);
 assert.equal(p.consumePlayPresentation('Song','Artist'),'lyrics');
 assert.equal(p.consumePlayPresentation('Song','Artist'),undefined);
 p.requestPlayPresentation('meter','Song','Artist');
 p.requestPlayPresentation('normal','Song','Artist');
 assert.equal(p.consumePlayPresentation('Song','Artist'),undefined);
});
test('stale request cannot open a later unrelated playback session',()=>{
 p.requestPlayPresentation('meter','Song','Artist');
 const original=Date.now;Date.now=()=>original()+31000;
 try{assert.equal(p.consumePlayPresentation('Song','Artist'),undefined);}finally{Date.now=original;}
});

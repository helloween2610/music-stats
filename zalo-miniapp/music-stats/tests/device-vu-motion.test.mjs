import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['src/lib/device-vu-motion.ts'],bundle:true,write:false,format:'esm'});
const {deviceVUFrames,playDeviceVUNeedles}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
for(const blue of [true,false]){
 test('45 Hz measured stereo envelope, silence and continuity '+(blue?'Blue Glass':'Classic'),()=>{
   const quiet=Array(80).fill(0), loud=quiet.map((_,i)=>i>=20?.25:0);
   const atRest=deviceVUFrames(quiet,.05,1,0,12,blue,45);
   const attack=deviceVUFrames(loud,.05,1,0,12,blue,45);
   assert.equal(attack.frames.length,46);
   assert.deepEqual(attack.frames[0],atRest.frames[0]);
   assert.ok(attack.levels.at(-1)>.24);
   const release=deviceVUFrames(quiet,.05,2,attack.levels.at(-1),12,blue,45);
   assert.deepEqual(release.frames[0],attack.frames.at(-1));
   assert.ok(release.levels.at(-1)<.01);
   assert.ok(atRest.levels.every(x=>x===0));
 });
}

for(const blue of [true,false])test('VU effect pool survives refresh, hide/resume and disposes '+blue,()=>{
 const savedPerformance=globalThis.performance;
 let now=0,next,listener,updates=0;
 const effects=[];
 globalThis.performance={now:()=>now};
 globalThis.window={setTimeout(fn){next=fn;return 1},clearTimeout(){next=null}};
 globalThis.document={hidden:false,addEventListener(_name,fn){listener=fn},removeEventListener(){listener=null}};
 let stop;
 try {
  const nodes=[0,1].map(()=>({animate(){const effect={cancelled:false,effect:{setKeyframes(){updates++}},play(){effect.cancelled=false},cancel(){effect.cancelled=true}};effects.push(effect);return effect}}));
  const rms=[0,1].map(ch=>Array.from({length:2000},(_,i)=>.1+.4*Math.abs(Math.sin(i*.1+ch))));
  stop=playDeviceVUNeedles(nodes,[],rms,.05,[0,0],()=>now/1000+(now>=10000?7:0),()=>now>=20000?15:12,blue,45);
  for(let i=1;i<=400;i++){
   now=i*100;
   if(i===250){document.hidden=true;listener();assert.equal(next,null);assert.ok(effects.every(x=>x.cancelled));}
   else if(i===260){document.hidden=false;listener();assert.ok(effects.every(x=>!x.cancelled));}
   else {const fn=next;next=null;fn?.();}
  }
  assert.equal(effects.length,2);assert.ok(updates>80);
  stop();assert.equal(listener,null);assert.equal(next,null);assert.ok(effects.every(x=>x.cancelled));
 } finally {stop?.();globalThis.performance=savedPerformance;delete globalThis.window;delete globalThis.document;}
});

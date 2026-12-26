import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const load=async entry=>{const b=await build({entryPoints:[entry],bundle:true,write:false,format:'esm'});return import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'))};
const {ogBeatFrames,columnSurface}=await load('src/lib/column-surface.ts');
const {spectrumBeatLevel,spectrumOnset,spectrumRelease}=await load('src/lib/audio-spectrum.ts');
test('compositor OG samples match the accepted SVG beat and onset exactly',()=>{
 for(const start of [0,.1,.6,1]){
  const targets=Array.from({length:61},(_,i)=>i<10?0:i<25?.95:i<40?.1:(Math.sin(i)+1)/2);
  const initial={level:start,pulse:.3,target:targets[0]};let previous=initial;
  const frames=ogBeatFrames(targets,initial);
  assert.deepEqual(frames[0],initial);
  for(let i=1;i<targets.length;i++){
   previous={level:spectrumBeatLevel(targets[i],previous.level,1/30),pulse:spectrumOnset(targets[i],previous.target,previous.pulse,1/30),target:targets[i]};
   assert.deepEqual(frames[i],previous);
  }
 }
});
test('OG clipping cancels all compositor animations when stopped/disposed',()=>{
 const animations=[];const nodes=[];
 globalThis.document={createElement(){const n={style:{},classList:{toggle(){},remove(){}},append(){},animate(frames,options){const a={frames,options,cancelled:false,effect:{setKeyframes(next){a.frames=next}},play(){this.cancelled=false},cancel(){this.cancelled=true}};animations.push(a);return a}};nodes.push(n);return n}};
 const host={classList:{toggle(){},remove(){}},replaceChildren(){}};
 const surface=columnSurface(host,2,undefined,true);
 surface.update(1000,45,true,0,true,()=>[.8,.2]);
 assert.equal(animations.length,4);
 const outer=animations[0].frames.transform,inner=animations[1].frames.transform;
 for(let i=0;i<outer.length;i++)assert.ok(Math.abs(parseFloat(outer[i].split(',')[1])+parseFloat(inner[i].split(',')[1]))<1e-10);
 surface.update(3000,47,true,0,false,()=>[.8,.2]);
 assert.equal(animations.length,4,'refresh reuses the four position effects');
 assert.ok(animations.every(a=>!a.cancelled));
 for(let i=0;i<100;i++)surface.update(5000+i*2000,49+i*2,true,0,false,t=>[(Math.sin(t*8)+1)/2,(Math.cos(t*7)+1)/2]);
 assert.equal(animations.length,6,'two bands retain only three effects each after 100 refreshes');
 surface.stop();assert.ok(animations.every(a=>a.cancelled));
 surface.update(2000,46,true,0,true,()=>[.2,.8]);surface.dispose();assert.ok(animations.every(a=>a.cancelled));
 delete globalThis.document;
});

test('desktop OG retains its release envelope and reuses bounded effects',()=>{
 const animations=[];
 globalThis.document={createElement(){return {style:{},classList:{toggle(){},remove(){}},append(){},animate(frames){const record={frames,cancelled:false};animations.push(record);return {effect:{setKeyframes(next){record.frames=next}},play(){record.cancelled=false},cancel(){record.cancelled=true}}}}}};
 const host={classList:{toggle(){},remove(){}},replaceChildren(){}};
 const surface=columnSurface(host,1);
 surface.update(0,0,true,0,true,()=>[.8]);
 let level=0;const expected=['translate3d(0,0.000%,0)'];
 for(let i=1;i<=60;i++){level=spectrumRelease(.8,level,1/30);expected.push(`translate3d(0,${(-100*level).toFixed(3)}%,0)`)}
 assert.deepEqual(animations[0].frames.transform,expected);
 for(let i=1;i<=100;i++)surface.update(i*2000,i*2,true,0,false,t=>[(Math.sin(t*8)+1)/2]);
 assert.equal(animations.length,2,'one transform and one brightness effect per desktop band');
 surface.stop();assert.ok(animations.every(a=>a.cancelled));
 surface.update(202000,202,true,0,true,()=>[.8]);
 assert.equal(animations.length,2,'resume reuses cancelled effects');
 surface.dispose();assert.ok(animations.every(a=>a.cancelled));delete globalThis.document;
});

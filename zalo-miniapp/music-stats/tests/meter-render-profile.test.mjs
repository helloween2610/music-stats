import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/meter-render-profile.ts'],bundle:true,write:false,format:'esm'});
const {meterRenderProfile,smoothSpectrumBands}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('iOS bounds rendering work independently of source band count',()=>{
 const mobile=meterRenderProfile(true),desktop=meterRenderProfile(false);
 assert.equal(mobile.vuFps,45);
 assert.equal(mobile.spectrumFps(true),30);
 assert.equal(mobile.spectrumFps(false),30);
 assert.equal(desktop.vuFps,120);
 assert.equal(desktop.spectrumFps(true),60);
 for(const bands of [12,48,72,108,256]){
  assert.ok(mobile.ribbonPoints(bands)<=97);
  assert.ok(mobile.ribbonPoints(bands)>=2);
 }
 const oldVertices=desktop.ribbonPoints(72)*desktop.ribbonStrands*2*60;
 const newVertices=mobile.ribbonPoints(72)*mobile.ribbonStrands*2*30;
 assert.ok(newVertices/oldVertices<.14);
 console.log({oldRibbonVerticesPerSecond:oldVertices,newRibbonVerticesPerSecond:newVertices});
 assert.equal(mobile.scenicPoints,80);
});
test('shared smoothing preserves the previous per-point filter including boundaries',()=>{
 const values=[0,.1,.9,.3,.7,1,.2,0];
 const shared=smoothSpectrumBands(values);
 for(let i=0;i<values.length;i++){
  const previous=[1,2,3,2,1].reduce((sum,w,k)=>sum+w*values[Math.max(0,Math.min(values.length-1,i+k-2))],0)/9;
  assert.equal(shared[i],previous);
 }
 assert.deepEqual(smoothSpectrumBands([.5,.5,.5]),[.5,.5,.5]);
});

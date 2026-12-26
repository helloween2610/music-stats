import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/meter-design.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {spectrumDesignsForPlatform,readMeterDesign,saveMeterDesign,readLastMeterKind,rememberMeterKind,nextMeterSelection,METER_DESIGNS,SPECTRUM_DESIGNS}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('VU and Spectrum keep independent valid designs and fall back safely',()=>{
 const data=new Map();globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 assert.deepEqual(METER_DESIGNS,['blue-glass','classic-device']);
 assert.equal(readLastMeterKind(),'vu');
 assert.equal(readMeterDesign('vu'),'blue-glass');
 saveMeterDesign('vu','classic-device');
 for(const design of SPECTRUM_DESIGNS){
   saveMeterDesign('spectrum',design);
   rememberMeterKind('spectrum');
   assert.equal(readMeterDesign(readLastMeterKind()),design);
 }
 rememberMeterKind('vu');
 assert.equal(readMeterDesign(readLastMeterKind()),'classic-device');
 data.set('stats:meter-design:vu','classic');
 assert.equal(readMeterDesign('vu'),'classic-device');
 data.set('stats:meter-design:vu','invalid');
 assert.equal(readMeterDesign('vu'),'blue-glass');
 globalThis.localStorage={getItem:()=>{throw Error('blocked');},setItem:()=>{throw Error('blocked');}};
 rememberMeterKind('spectrum');
 assert.equal(readLastMeterKind(),'spectrum');
 assert.equal(readMeterDesign('vu'),'blue-glass');
 rememberMeterKind('vu');
 delete globalThis.localStorage;
});

test('hidden spectrum selections fall back to OG on mobile and Mac',()=>{
 const mobile=spectrumDesignsForPlatform(false);
 assert.deepEqual(mobile,['original','stereo-wave']);
 assert.deepEqual(spectrumDesignsForPlatform(true),mobile);
 for(const design of ['neon','disco','vintage-led','phosphor']){
  globalThis.localStorage={getItem:()=>design};
  assert.equal(readMeterDesign('spectrum',mobile),'original');
  assert.equal(readMeterDesign('spectrum',spectrumDesignsForPlatform(true)),'original');
 }
 delete globalThis.localStorage;
});

test('macOS 13 enables original and stereo wave Spectrum, including legacy saved selections',()=>{
 const ventura=spectrumDesignsForPlatform(true,13);
 assert.deepEqual(ventura,['original','stereo-wave']);
 try {
  for(const stored of ['original','stereo-wave','golden-silk']){
   globalThis.localStorage={getItem:()=>stored};
   assert.equal(readMeterDesign('spectrum',ventura),stored==='golden-silk'?'stereo-wave':stored);
   for(const designs of [spectrumDesignsForPlatform(true,14),spectrumDesignsForPlatform(false,13)]){
    assert.equal(readMeterDesign('spectrum',designs),stored==='golden-silk'?'stereo-wave':stored);
   }
  }
 } finally { delete globalThis.localStorage; }
});

test('one cycle walks every VU and spectrum design in both directions',()=>{
 const expected=[{kind:'vu',design:'blue-glass'},{kind:'vu',design:'classic-device'},{kind:'spectrum',design:'original'},{kind:'spectrum',design:'stereo-wave'}];
 for(let i=0;i<expected.length;i++){
  const {kind,design}=expected[i];
  assert.deepEqual(nextMeterSelection(kind,design),expected[(i+1)%expected.length]);
  assert.deepEqual(nextMeterSelection(kind,design,-1),expected[(i+3)%expected.length]);
 }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const output=await build({entryPoints:['src/lib/meter-sensitivity.ts','src/lib/audio-spectrum.ts'],bundle:true,write:false,outdir:'out',format:'esm',platform:'node'});
const moduleUrl=file=>'data:text/javascript;base64,'+Buffer.from(output.outputFiles.find(f=>f.path.endsWith(file+'.js')).text).toString('base64');
const meter=await import(moduleUrl('meter-sensitivity'));
const spectrum=await import(moduleUrl('audio-spectrum'));
test('shared sensitivity persists, clamps, notifies and survives unavailable storage',()=>{
 const data=new Map();globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 assert.equal(meter.readMeterSensitivity(),0);
 let calls=0;const stop=meter.subscribeMeterSensitivity(()=>calls++);
 meter.saveMeterSensitivity(6);assert.equal(meter.readMeterSensitivity(),6);assert.equal(data.get('stats:meter-sensitivity-db'),'6');assert.equal(calls,1);
 meter.saveMeterSensitivity(50);assert.equal(meter.readMeterSensitivity(),12);
 stop();globalThis.localStorage={setItem:()=>{throw Error('blocked');}};
 meter.saveMeterSensitivity(-50);assert.equal(meter.readMeterSensitivity(),-12);assert.equal(calls,2);
 delete globalThis.localStorage;
});
test('spectrum gain moves nonzero levels without lighting silence or exceeding bounds',()=>{
 const normal=spectrum.spectrumDisplayLevel(180);
 assert.ok(spectrum.spectrumDisplayLevel(180,6)>normal);
 assert.ok(spectrum.spectrumDisplayLevel(180,-6)<normal);
 assert.equal(spectrum.spectrumDisplayLevel(0,12),0);
 assert.equal(spectrum.spectrumDisplayLevel(255,12),1);
 const data={duration:2,interval:.1,frequencies:[100],levels:[[[180]],[[180]]]};
 assert.deepEqual(spectrum.spectrumFrame(data,0,.1,false,12),[0]);
 assert.deepEqual(spectrum.spectrumFrame(data,0,3,true,12),[0]);
});

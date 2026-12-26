import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/vu-calibration.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {vuCalibrationDb}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('loud tracks peak at +2 VU with one shared stereo attenuation',()=>{
 const db=vuCalibrationDb([[.2,.8],[.1,.4]]);
 assert.ok(Math.abs(20*Math.log10(.8)+12+db-2)<1e-10);
 assert.ok(Math.abs((20*Math.log10(.8)+db)-(20*Math.log10(.4)+db)-20*Math.log10(2))<1e-10);
 assert.equal(vuCalibrationDb([[1],[.4]]),-10);
});
test('quiet tracks and silence are never amplified; invalid samples are ignored',()=>{
 assert.equal(vuCalibrationDb([[.1],[.2]]),0);
 assert.equal(vuCalibrationDb([[],[0,NaN,Infinity,-1]]),0);
 assert.equal(vuCalibrationDb([[NaN,1],[Infinity]]),-10);
});
test('calibration is independent per track and does not mutate source RMS',()=>{
 const channels=Object.freeze([Object.freeze([.3,.9]),Object.freeze([.1,.5])]);
 const loud=vuCalibrationDb(channels);
 assert.equal(vuCalibrationDb([[.1],[.1]]),0);
 assert.equal(vuCalibrationDb(channels),loud);
 assert.deepEqual(channels,[[.3,.9],[.1,.5]]);
});

test('peaks at or below +2 VU stay unchanged; higher peaks are reduced to +2',()=>{
 for(const vu of [0,1,1.5,1.99,2]){
  const db=vuCalibrationDb([[10**((vu-12)/20)],[]]);
  assert.ok(Math.abs(db)<1e-10);
 }
 for(const vu of [2.01,3,6,12]){
  const db=vuCalibrationDb([[10**((vu-12)/20)],[]]);
  assert.ok(Math.abs(vu+db-2)<1e-10);
 }
});

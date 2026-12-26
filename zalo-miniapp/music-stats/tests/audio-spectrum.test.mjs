import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const compiled=await build({entryPoints:['src/lib/audio-spectrum.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {spectrumFrame,spectrumDisplayLevel,spectrumRelease,spectrumOnset,spectrumBeatLevel,spectrumRibbonLevel}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const fixture={interval:.05,windowDuration:.08,duration:.2,frequencies:[440,4000],levels:[[[255,0],[0,255]],[[0,255],[255,0]]]};
test('spectrum waits for the complete FFT window and never uses future frames',()=>{
 assert.deepEqual(spectrumFrame(fixture,0,0,true),[0,0]);
 assert.deepEqual(spectrumFrame(fixture,0,.039,true),[0,0]);
 assert.deepEqual(spectrumFrame(fixture,0,.04,true),[1,0]);
 assert.deepEqual(spectrumFrame(fixture,1,.04,true),[0,1]);
 assert.deepEqual(spectrumFrame(fixture,0,.075,true),[1,0]);
 assert.deepEqual(spectrumFrame(fixture,0,.09,true),[0,1]);
});
test('a fetched window uses the absolute playback clock on both channels after seeking',()=>{
 const page={...fixture,startFrame:1,levels:fixture.levels.map(rows=>rows.slice(1))};
 for(const channel of [0,1]){
   assert.deepEqual(spectrumFrame(page,channel,.09,true),spectrumFrame(fixture,channel,.09,true));
   assert.deepEqual(spectrumFrame(page,channel,.04,true),[0,0]);
 }
});
test('near silence is small, actual silence is zero, loudness is not auto-normalized',()=>{
 const encode=db=>(db+90)/90*255;
 assert.equal(spectrumDisplayLevel(encode(-80)),0);
 assert.equal(spectrumDisplayLevel(encode(-60)),0);
 assert.ok(spectrumDisplayLevel(encode(-50))<.14);
 assert.ok(spectrumDisplayLevel(encode(-40))<.3);
 assert.ok(spectrumDisplayLevel(encode(-20))>.5);
 assert.equal(spectrumDisplayLevel(255),1);
});
test('pause, end, and out-of-range samples have no synthetic energy',()=>{
 for(const [seconds,playing] of [[0,false],[-1,true],[.2,true]]) assert.deepEqual(spectrumFrame(fixture,0,seconds,playing),[0,0]);
});
test('native spectrum measures real frequency and stereo PCM', {skip:process.platform!=='darwin'},()=>{
 const dir=mkdtempSync(join(tmpdir(),'stats-spectrum-test-'));
 try {
  const source=readFileSync('ios/App/App/NASWaveformStore.swift','utf8').split('// MARK: - Stereo frequency analysis')[1];
  writeFileSync(join(dir,'test.swift'),'import Foundation\nimport Accelerate\n// MARK: - Stereo frequency analysis'+source+'\n'+readFileSync('tests/audio-spectrum-dsp.swift','utf8'));
  execFileSync('/usr/bin/xcrun',['swiftc','-O',join(dir,'test.swift'),'-o',join(dir,'test')]);
  assert.match(execFileSync(join(dir,'test'),{encoding:'utf8'}),/PASS/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('adaptive envelope is bounded and consistent across frame rates',()=>{
 assert.ok(spectrumRelease(.8,.2,1/60)>.2 && spectrumRelease(.8,.2,1/60)<.8);
 assert.ok(Math.abs(spectrumRelease(1,0,.06)-(1-Math.exp(-1)))<1e-12);
 const decay=hz=>{let value=1;for(let i=0;i<hz;i++)value=spectrumRelease(0,value,1/hz);return value;};
 assert.ok(Math.abs(decay(60)-decay(120))<1e-12);
 assert.ok(Math.abs(spectrumRelease(.7,1,.12)-(.7+.3*Math.exp(-1)))<1e-12);
 assert.ok(spectrumRelease(0,1,.12)>Math.exp(-1));
 assert.equal(spectrumRelease(0,0,.02),0);
});

test('columns below 70% move more slowly with a smooth threshold',()=>{
 const fraction=(target,previous)=>(spectrumRelease(target,previous,.02)-previous)/(target-previous);
 assert.ok(fraction(.2,0)<fraction(.5,0));
 assert.ok(fraction(.5,0)<fraction(.7,0));
 assert.ok(fraction(0,.2)<fraction(0,.5));
 assert.ok(fraction(0,.5)<fraction(0,.8));
 assert.ok(Math.abs(fraction(.6999,0)-fraction(.7001,0))<1e-6);
 for(const [target,previous] of [[0,.2],[.2,0],[1,.2],[.1,.9]]) {
  const value=spectrumRelease(target,previous,.05);
  assert.ok(value>=Math.min(target,previous)&&value<=Math.max(target,previous));
  assert.equal(spectrumRelease(target,previous,0),previous);
 }
});

test('responsive columns preserve repeated short attacks and valleys without overshoot',()=>{
 let fast=0,slow=0;const response=[],legacy=[];
 for(let beat=0;beat<4;beat++){
  for(let i=0;i<3;i++){fast=spectrumRelease(.6,fast,1/60,true);slow=spectrumRelease(.6,slow,1/60); }
  response.push(fast);legacy.push(slow);
  for(let i=0;i<6;i++){fast=spectrumRelease(.1,fast,1/60,true);slow=spectrumRelease(.1,slow,1/60);}
  response.push(fast);legacy.push(slow);
 }
 assert.ok(response[0]>.55);
 assert.ok(response[6]-response[7]>.3);
 assert.ok(response[6]-response[7]>2*(legacy[6]-legacy[7]));
 assert.ok(response.every(x=>x>=0&&x<=.6));
 assert.equal(spectrumRelease(0,0,.1,true),0);
});

test('beat response follows real energy, with no fake motion on sustained bands',()=>{
 assert.equal(spectrumOnset(.6,.6,0,.03),0);
 assert.ok(spectrumOnset(.65,.6,0,.03)>.5);
 assert.ok(spectrumOnset(.6,.65,1,.13)<.4);
 assert.equal(spectrumBeatLevel(.6,.6,.03),.6);
 const fall=spectrumBeatLevel(.3,.6,.03);
 assert.ok(fall>=.3&&fall<.6);
 assert.ok(spectrumBeatLevel(.7,.3,.03)>.3);
 assert.ok(spectrumBeatLevel(.7,.3,.03)<=.7);
});

test('beat envelope scales smoothly with energy for attack and release',()=>{
 const fraction=(from,to)=>Math.abs(spectrumBeatLevel(to,from,.03)-from)/Math.abs(to-from);
 assert.ok(fraction(0,.2)<fraction(0,.45));
 assert.ok(fraction(0,.45)<fraction(0,.8));
 assert.ok(fraction(.2,0)<fraction(.45,0));
 assert.ok(fraction(.45,0)<fraction(.8,0));
 assert.ok(Math.abs(fraction(.6999,0)-fraction(.7001,0))<.001);
 for(const [target,initial] of [[0,.2],[.2,0],[1,.2],[.1,.9]]){
  let value=initial;
  for(let i=0;i<12;i++)value=spectrumBeatLevel(target,value,1/120);
  assert.ok(Math.abs(value-spectrumBeatLevel(target,initial,.1))<1e-9);
  assert.ok(value>=Math.min(target,initial)&&value<=Math.max(target,initial));
  assert.equal(spectrumBeatLevel(target,initial,0),initial);
 }
});

test('top intensity uses the previous 60-percent response speed',()=>{
 const fast=(6/7)**2*(3-2*6/7);
 const attack=.18+(.012-.18)*fast;
 assert.ok(Math.abs(attack-.021306)<.000001);
 const release=.36+(.045-.36)*fast;
 assert.ok(Math.abs(release-.062449)<.000001);
 assert.ok(Math.abs(spectrumBeatLevel(1,0,.03)-(1-Math.exp(-.03/attack)))<1e-10);
});

test('ribbon suppresses FFT jitter while preserving measured steady levels',()=>{
 let value=.5,min=1,max=0;
 for(let i=0;i<100;i++){value=spectrumRibbonLevel(i%2?.4:.6,value,.025);if(i>50){min=Math.min(min,value);max=Math.max(max,value);}}
 assert.ok(max-min<.03);
 for(const [from,to] of [[0,1],[1,0]]){
  let stepped=from;
  for(let i=0;i<12;i++)stepped=spectrumRibbonLevel(to,stepped,1/120);
  assert.ok(Math.abs(stepped-spectrumRibbonLevel(to,from,.1))<1e-10);
  assert.equal(spectrumRibbonLevel(to,to,.1),to);
 }
});

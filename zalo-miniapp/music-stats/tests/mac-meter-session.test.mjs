import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/mac-meter-session.ts'],bundle:true,write:false,format:'esm'});
const {MacMeterSession}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('outside entry continues matched tracks then stops permanently on a missing file',()=>{
 const s=new MacMeterSession();s.enter(false,'a');
 assert.equal(s.resolve('a',true),'none');
 assert.equal(s.resolve('b',true),'vu');
 assert.equal(s.resolve('c',false),'outside');
 assert.equal(s.resolve('d',true),'none');
});
test('expanded entry waits through missing files and resumes the selected spectrum mode',()=>{
 const s=new MacMeterSession();s.enter(true,'a');s.mode='spectrum';
 assert.equal(s.resolve('b',true),'spectrum');
 assert.equal(s.resolve('c',false),'wait');
 assert.equal(s.resolve('d',false),'wait');
 assert.equal(s.resolve('e',true),'spectrum');
 assert.equal(s.resolve('e',true),'none');
});
test('manual exit cancels waiting; entering from another origin starts a new session',()=>{
 const s=new MacMeterSession();s.enter(true,'a');s.resolve('b',false);s.stop();
 assert.equal(s.resolve('c',true),'none');
 s.enter(false,'c');assert.equal(s.resolve('d',false),'outside');
});
test('switching back to VU preserves the original entry and resumes VU',()=>{
 const s=new MacMeterSession();s.enter(false,'a');s.mode='spectrum';s.enter(true,'a');
 assert.equal(s.origin,'outside');assert.equal(s.resolve('b',true),'vu');
 const e=new MacMeterSession();e.enter(true,'a');assert.equal(e.resolve('b',false),'wait');assert.equal(e.resolve('c',true),'vu');
});

test('returning to the same PID after an interrupted track change reloads the selected mode',()=>{
 for(const mode of ['vu','spectrum']){
  const s=new MacMeterSession();s.enter(true,'a');s.mode=mode;
  s.trackChanged();s.trackChanged();
  assert.equal(s.resolve('a',true),mode);
  assert.equal(s.resolve('a',true),'none');
  s.stop();s.trackChanged();
  assert.equal(s.resolve('b',true),'none');
 }
});

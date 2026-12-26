import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const output=await build({entryPoints:['src/lib/reconciliation-presentation.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {reconciliationPresentation:p}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
test('AP-only does not claim the observer was the playback device',()=>{
 for(const device of ['ios','mac'])assert.deepEqual(p({source:'native',native_device:device,native_event_id:'apple-music:test:123'}),{status:'N',badge:'A',appleEvidence:'ap'});
});
test('native device provenance survives AP confirmation',()=>{
 for(const [device,badge] of [['ios','P'],['mac','M']]){
  assert.equal(p({native_device:device,native_event_id:'direct'}).badge,badge);
  assert.deepEqual(p({native_device:device,native_event_id:'direct',apple_music_event_id:'apple-music:test:123',reconciliation_status:'M'}),{status:'M',badge,appleEvidence:'both'});
 }
});
test('count-only recovery has AP provenance without claiming an observing device',()=>{
 assert.deepEqual(p({source:'native',native_device:'apple-music',native_event_id:'apple-music:count:TR1:123:1'}),{status:'N',badge:'A',appleEvidence:'ap'});
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const built=await build({
  stdin:{contents:`
    export {reconciliationPresentation} from './src/lib/reconciliation-presentation';
    export {songMatchesCurrentNativeTrack} from './src/lib/current-native-song';
  `,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  plugins:[{
    name:'native-player-fixture',setup(builder){
      builder.onResolve({filter:/^@\/lib\/native-player$/},()=>({path:'native-player',namespace:'fixture'}));
      builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
        export const nativePlayerSnapshot=()=>({state:null});
        export const subscribeNativePlayer=()=>()=>{};
      `,loader:'js'}));
    },
  }],
});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('confirmed and merged rows keep their source letter while status drives green styling',()=>{
  assert.deepEqual(api.reconciliationPresentation({reconciliation_status:'O',source:'lastfm'}),{status:'O',badge:'L'});
  assert.deepEqual(api.reconciliationPresentation({reconciliation_status:'O',source:'native',native_device:'ios'}),{status:'O',badge:'P',appleEvidence:'native'});
  assert.deepEqual(api.reconciliationPresentation({reconciliation_status:'O',source:'native',native_device:'mac'}),{status:'O',badge:'M',appleEvidence:'native'});
  assert.deepEqual(api.reconciliationPresentation({reconciliation_status:'M',source:'native',native_device:'ios'}),{status:'M',badge:'P',appleEvidence:'native'});
  assert.deepEqual(api.reconciliationPresentation({reconciliation_status:'L',source:'lastfm'}),{status:'L',badge:'L'});
});

test('current-playing suppression uses exact identity and does not hide another edition',()=>{
  const current={key:'playing',persistentIds:['71259714D93D7400'],trackIds:['TR03210'],title:'lord hypnos 1 1',artist:'in flames',album:'the jester race'};
  assert.equal(api.songMatchesCurrentNativeTrack({
    tid:'TR03210',persistentId:'71259714D93D7400',title:'Lord Hypnos 1.1',artist:'In Flames',album:'The Jester Race',
  },current),true);
  assert.equal(api.songMatchesCurrentNativeTrack({
    tid:'TR03205',persistentId:'7164CB9241801B2E',title:'Lord Hypnos',artist:'In Flames',album:'The Jester Race',
  },current),false);
});

test('iPhone provenance colours stay independent of OK status',()=>{
 assert.equal(api.reconciliationPresentation({source:'native',native_device:'ios',native_event_id:'apple-music:pid:123',reconciliation_status:'O'}).appleEvidence,'ap');
 assert.equal(api.reconciliationPresentation({source:'native',native_device:'ios',native_event_id:'direct',apple_music_event_id:'apple-music:pid:123'}).appleEvidence,'both');
});

 test('Mac13 and Mac15 use M for native, AP and merged evidence regardless of OK',()=>{
 for(const version of [13,15]){
  const row={source:'native',native_device:'mac',native_event_id:`native-library:macos${version}-abc:123`,reconciliation_status:'O'};
  assert.equal(api.reconciliationPresentation(row).appleEvidence,'native');
  assert.deepEqual(api.reconciliationPresentation({...row,native_event_id:'apple-music:pid:123'}),{status:'O',badge:'M',appleEvidence:'ap'});
  assert.deepEqual(api.reconciliationPresentation({...row,apple_music_event_id:'apple-music:pid:123'}),{status:'O',badge:'M',appleEvidence:'both'});
 }
});

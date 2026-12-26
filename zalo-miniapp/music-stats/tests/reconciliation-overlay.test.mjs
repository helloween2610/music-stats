import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const built=await build({entryPoints:['src/lib/reconciliation-overlay.ts'],bundle:true,write:false,format:'esm',platform:'browser'});
const overlay=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

const rows=()=>[
  {id:11,source:'native',native_device:'ios',reconciliation_status:'N',track_title:'Song'},
  {id:12,source:'lastfm',reconciliation_status:'L',track_title:'Song'},
  {id:13,source:'lastfm',reconciliation_status:'L',track_title:'Other'},
];

test.beforeEach(()=>overlay.resetReconciliationOverlaysForTests());

test('only a verified rejection rolls back an optimistic reconciliation',()=>{
  assert.equal(overlay.reconciliationOutcome({ok:true,state:'success'}),'accepted');
  assert.equal(overlay.reconciliationOutcome({ok:false,state:'uncertain',status:'timeout'}),'uncertain');
  assert.equal(overlay.reconciliationOutcome({ok:false,state:'definite_failure',status:400}),'rejected');
});

test('delete disappears immediately and a genuine rejection rolls it back',()=>{
  const token=overlay.beginReconciliationOverlay('delete',[{playRecordId:13}]);
  assert.deepEqual(overlay.applyReconciliationOverlays(rows()).map(row=>row.id),[11,12]);
  overlay.rollbackReconciliationOverlay(token);
  assert.deepEqual(overlay.applyReconciliationOverlays(rows()).map(row=>row.id),[11,12,13]);
});

test('OK preserves the row in Recent as reviewed but removes it from the pending filter',()=>{
  overlay.beginReconciliationOverlay('confirm',[{playRecordId:13,reconciliationSource:'lastfm'}]);
  const recent=overlay.applyReconciliationOverlays(rows());
  assert.equal(recent.find(row=>row.id===13).reconciliation_status,'O');
  assert.deepEqual(overlay.applyReconciliationOverlays(rows(),true).map(row=>row.id),[11,12]);
});

test('merge paints one native row immediately and honors the canonical ACK survivor',()=>{
  const token=overlay.beginReconciliationOverlay('merge',[
    {playRecordId:11,reconciliationSource:'native'},
    {playRecordId:12,reconciliationSource:'lastfm'},
  ]);
  assert.deepEqual(overlay.applyReconciliationOverlays(rows()).map(row=>[row.id,row.reconciliation_status]),[[11,'M'],[13,'L']]);
  overlay.commitReconciliationOverlay(token,{keptPlayId:12,removedPlayId:11,play:{id:12,source:'native',native_device:'ios'}});
  assert.deepEqual(overlay.applyReconciliationOverlays(rows()).map(row=>[row.id,row.reconciliation_status]),[[12,'M'],[13,'L']]);
  assert.deepEqual(overlay.applyReconciliationOverlays(rows(),true).map(row=>row.id),[13]);
});

test('an uncertain retry reuses the same overlay and success commits its canonical survivor',()=>{
  const items=[{playRecordId:12,reconciliationSource:'lastfm'},{playRecordId:11,reconciliationSource:'native'}];
  const first=overlay.beginReconciliationOverlay('merge',items);
  const retry=overlay.beginReconciliationOverlay('merge',[...items].reverse());
  assert.equal(retry,first);
  overlay.commitReconciliationOverlay(retry,{keptPlayId:11,removedPlayId:12});
  assert.deepEqual(overlay.applyReconciliationOverlays(rows()).map(row=>[row.id,row.reconciliation_status]),[[11,'M'],[13,'L']]);
});

test('a definite retry rejection rolls back the original uncertain overlay',()=>{
  const items=[{playRecordId:13,reconciliationSource:'lastfm'}];
  const first=overlay.beginReconciliationOverlay('delete',items);
  const retry=overlay.beginReconciliationOverlay('delete',items);
  assert.equal(retry,first);
  overlay.rollbackReconciliationOverlay(retry);
  assert.deepEqual(overlay.applyReconciliationOverlays(rows()).map(row=>row.id),[11,12,13]);
});

test('delete tombstone survives stale rerenders, then active overlay is collected after authoritative absence',()=>{
  const token=overlay.beginReconciliationOverlay('delete',[{playRecordId:13,reconciliationSource:'lastfm'}]);
  overlay.commitReconciliationOverlay(token,{syncCursor:40,deleted:1,playIds:[13]});
  assert.deepEqual(overlay.applyReconciliationOverlays(rows(),false,{syncCursor:39}).map(row=>row.id),[11,12]);
  assert.deepEqual(overlay.reconciliationOverlayStateForTests(),{active:1,guards:0});
  assert.deepEqual(overlay.applyReconciliationOverlays(rows().filter(row=>row.id!==13),false,{syncCursor:40}).map(row=>row.id),[11,12]);
  assert.deepEqual(overlay.reconciliationOverlayStateForTests(),{active:0,guards:1});
  assert.deepEqual(overlay.applyReconciliationOverlays(rows(),false,{syncCursor:39}).map(row=>row.id),[11,12],
    'an older cached list cannot resurrect the deleted row after active-overlay GC');
  assert.deepEqual(overlay.applyReconciliationOverlays(rows(),false,{syncCursor:40}).map(row=>row.id),[11,12],
    'a cached list carrying the ACK cursor cannot resurrect the deleted row either');
  assert.deepEqual(overlay.applyReconciliationOverlays(rows().filter(row=>row.id!==13),false,{syncCursor:40}).map(row=>row.id),[11,12]);
  overlay.resetReconciliationOverlaysForTests();
  assert.deepEqual(overlay.applyReconciliationOverlays(rows().filter(row=>row.id!==13),false,{syncCursor:40}).map(row=>row.id),[11,12],
    'a reload uses the authoritative local projection without an in-memory overlay');
});

test('delete tombstone also hides the accepted-native fallback by exact event identity',()=>{
  const eventId='native-library:708bbdee41a3100b:1795821274951';
  const token=overlay.beginReconciliationOverlay('delete',[{playRecordId:17263,reconciliationSource:'native',reconciliationNativeEventId:eventId}]);
  overlay.commitReconciliationOverlay(token,{syncCursor:40,deleted:1,playIds:[17263]});
  const fallback={native_event_id:eventId,source:'native',reconciliation_status:'N',title:'Deleted play'};
  const unrelated={native_event_id:'native-library:other',source:'native',reconciliation_status:'N',title:'Keep play'};
  assert.deepEqual(overlay.applyReconciliationOverlays([],true,{syncCursor:40}),[],
    'an absent pending-only queue is not enough to collect the Recent tombstone');
  assert.deepEqual(overlay.reconciliationOverlayStateForTests(),{active:1,guards:0});
  assert.deepEqual(overlay.applyReconciliationOverlays([fallback,unrelated],false,{syncCursor:40}).map(row=>row.title),['Keep play'],
    'a same-cursor full Recent projection still hides a durable native fallback');
  assert.deepEqual(overlay.reconciliationOverlayStateForTests(),{active:1,guards:0});
  assert.deepEqual(overlay.applyReconciliationOverlays([fallback,unrelated],false,{syncCursor:39}).map(row=>row.title),['Keep play']);
  assert.deepEqual(overlay.applyReconciliationOverlays([unrelated],false,{syncCursor:40}).map(row=>row.title),['Keep play']);
  assert.deepEqual(overlay.reconciliationOverlayStateForTests(),{active:0,guards:1});
});

test('confirm stays optimistic through a stale list and settles only after reviewed state is observed',()=>{
  const token=overlay.beginReconciliationOverlay('confirm',[{playRecordId:13,reconciliationSource:'lastfm'}]);
  overlay.commitReconciliationOverlay(token,{syncCursor:50,confirmed:1,playIds:[13]});
  assert.equal(overlay.applyReconciliationOverlays(rows(),false,{syncCursor:49}).find(row=>row.id===13).reconciliation_status,'O');
  const reviewed=rows().map(row=>row.id===13?{...row,reconciliation_status:'O'}:row);
  assert.equal(overlay.applyReconciliationOverlays(reviewed,false,{syncCursor:50}).find(row=>row.id===13).reconciliation_status,'O');
  assert.deepEqual(overlay.reconciliationOverlayStateForTests(),{active:0,guards:1});
  assert.equal(overlay.applyReconciliationOverlays(rows(),false,{syncCursor:49}).find(row=>row.id===13).reconciliation_status,'O');
});

test('merge stays collapsed until authoritative survivor and removal are observed',()=>{
  const token=overlay.beginReconciliationOverlay('merge',[
    {playRecordId:11,reconciliationSource:'native'},{playRecordId:12,reconciliationSource:'lastfm'},
  ]);
  overlay.commitReconciliationOverlay(token,{syncCursor:60,keptPlayId:11,removedPlayId:12});
  assert.deepEqual(overlay.applyReconciliationOverlays(rows(),false,{syncCursor:59}).map(row=>[row.id,row.reconciliation_status]),[[11,'M'],[13,'L']]);
  const merged=[{...rows()[0],reconciliation_status:'M'},rows()[2]];
  assert.deepEqual(overlay.applyReconciliationOverlays(merged,false,{syncCursor:60}).map(row=>[row.id,row.reconciliation_status]),[[11,'M'],[13,'L']]);
  assert.deepEqual(overlay.reconciliationOverlayStateForTests(),{active:0,guards:1});
});

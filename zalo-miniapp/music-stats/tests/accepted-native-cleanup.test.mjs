import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {build} from 'esbuild';

const built=await build({entryPoints:['src/lib/accepted-native-cleanup.ts'],bundle:true,write:false,format:'esm',platform:'browser'});
const cleanup=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

const deletedEvent='native-library:708bbdee41a3100b:1795821274951';
const caughtUp={ready:true,localCursor:2292,manifestCursor:2292};

test('an acknowledged exact event absent from the caught-up canonical mirror is safe to forget',()=>{
  assert.deepEqual(cleanup.acceptedNativeFallbacksSafeToForget([{
    eventId:deletedEvent,exportAcknowledgedAt:1_795_821_681,exportPending:false,
    canonicalPlayCount:0,canonicalObservationCount:0,
  }],caughtUp),[deletedEvent]);
});

test('limited-list absence never substitutes for mirror and export authority',()=>{
  const row={eventId:deletedEvent,exportAcknowledgedAt:1_795_821_681,canonicalPlayCount:0,canonicalObservationCount:0};
  assert.deepEqual(cleanup.acceptedNativeFallbacksSafeToForget([row],{ready:false,localCursor:2292,manifestCursor:2292}),[]);
  assert.deepEqual(cleanup.acceptedNativeFallbacksSafeToForget([row],{ready:true,localCursor:2291,manifestCursor:2292}),[]);
  assert.deepEqual(cleanup.acceptedNativeFallbacksSafeToForget([{...row,exportAcknowledgedAt:null}],caughtUp),[]);
  assert.deepEqual(cleanup.acceptedNativeFallbacksSafeToForget([{...row,exportPending:true}],caughtUp),[]);
});

test('an active canonical play or observation is never cleaned up',()=>{
  const common={eventId:deletedEvent,exportAcknowledgedAt:1_795_821_681,exportPending:false};
  assert.deepEqual(cleanup.acceptedNativeFallbacksSafeToForget([
    {...common,canonicalPlayCount:1,canonicalObservationCount:0},
    {...common,eventId:'native-library:other',canonicalPlayCount:0,canonicalObservationCount:1},
  ],caughtUp),[]);
});

test('classification is exact, deduplicated and deterministic',()=>{
  const row={eventId:deletedEvent,exportAcknowledgedAt:1,exportPending:false,canonicalPlayCount:0,canonicalObservationCount:0};
  assert.deepEqual(cleanup.acceptedNativeFallbacksSafeToForget([
    row,{...row},{...row,eventId:' native-library:other '},
  ],caughtUp),[deletedEvent,'native-library:other']);
});

test('both native shells expose exact status and authoritative shadow reconciliation routes',()=>{
  const ios=readFileSync('ios/App/App/LocalMusicServer.swift','utf8');
  const mac=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  for(const source of [ios,mac]){
    assert.match(source,/action == "native-play-export-status"/);
    assert.match(source,/nativePlayExportStatus\(/);
    assert.match(source,/action == "native-play-export-reconcile"/);
    assert.match(source,/reconcileAcknowledgedNativeExports\(manifestCursor:/);
  }
});

test('native shadow cleanup is cursor-gated and cannot tombstone an authoritative play',()=>{
  const store=readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
  assert.match(store,/guard localCursor >= manifestCursor/);
  assert.match(store,/x\.acknowledged_at IS NOT NULL/);
  assert.match(store,/p\.deleted_at IS NULL AND p\.server_id IS NULL/);
  assert.match(store,/WHERE play_id=\? AND server_id IS NULL AND deleted_at IS NULL/);
});

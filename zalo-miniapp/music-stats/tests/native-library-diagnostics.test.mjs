import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const bridge=fs.readFileSync(new URL('../ios/App/App/AppBridgeViewController.swift',import.meta.url),'utf8');
const music=fs.readFileSync(new URL('../ios/App/App/PebbleMusicBridge.swift',import.meta.url),'utf8');

test('release diagnostics retain counts only for local-library and track resolution',()=>{
  assert.match(bridge,/path != "\/local-stats" && path != "\/library-local" && path != "\/track-action"/);
  assert.match(bridge,/localLibraryDiagnosticSummary\(\)/);
  assert.match(bridge,/identityHash/);
  assert.doesNotMatch(bridge,/event\["(?:artist|title|album|pid|sid)"\]/);
  assert.match(music,/"rawItems": items\.count/);
  assert.match(music,/"encodedItems": tracks\.count/);
  assert.match(music,/"droppedItems": max\(0, items\.count - tracks\.count\)/);
  assert.match(music,/"cloudItems": items\.reduce/);
});

test('native playback never relaxes a supplied album to a same-title track from another album',()=>{
  assert.match(music,/if cleanAlbum\.isEmpty, let item = firstExact\(\[/);
  const exactAlbum=music.indexOf('(cleanAlbum, MPMediaItemPropertyAlbumTitle)');
  const relaxed=music.indexOf('if cleanAlbum.isEmpty, let item = firstExact');
  const normalized=music.indexOf('let wantedAlbum = Self.canonicalLibraryAlbum',relaxed);
  const albumScopedStop=music.indexOf('guard cleanAlbum.isEmpty else { return nil }',normalized);
  const uniqueFallback=music.indexOf('let relaxed =',albumScopedStop);
  assert.ok(exactAlbum>=0&&relaxed>exactAlbum&&normalized>relaxed&&albumScopedStop>normalized&&uniqueFallback>albumScopedStop);
});

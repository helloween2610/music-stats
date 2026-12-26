import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const [ranking,main,playlists]=await Promise.all([
  readFile('src/lib/playlists.ts','utf8'),
  readFile('src/screens/main.tsx','utf8'),
  readFile('src/screens/playlists.tsx','utf8'),
]);

test('native Mac and iPhone rankings wait for the shared canonical projection',()=>{
  assert.match(ranking,/if\(DATA_SOURCE==='Server'&&\(IOS_APP\|\|MAC_APP\)\)return boundedPlaylistCacheSet\(playlistRankBaseCache,key,\[\]\)/);
  assert.match(ranking,/const global=globalPlaylistRankRows\(stats,excluded\);\s*if\(global\)return/);
});

test('an implausibly partial canonical cache cannot paint a transient ranking',()=>{
  assert.match(ranking,/function usableCachedCanonicalPlaylistRanks/);
  assert.match(ranking,/const nativeDisplayFloor=IOS_APP\?20:MAC_APP\?18:0/);
  assert.match(ranking,/nativeDisplayFloor&&rows\.length<nativeDisplayFloor/);
  assert.match(ranking,/largestProjection>=18&&rows\.length<Math\.min\(18,largestProjection\)/);
  assert.match(ranking,/usableCachedCanonicalPlaylistRanks\(JSON\.parse\(window\.localStorage\.getItem\(PLAYLIST_CANONICAL_RANKS_KEY\)/);
});

test('ranking projections refresh through the coalesced foreground coordinator',()=>{
  for(const source of [main,playlists]){
    assert.match(source,/subscribeAppForeground/);
    assert.match(source,/syncPlaylistRankingSettings\(true\)/);
  }
});

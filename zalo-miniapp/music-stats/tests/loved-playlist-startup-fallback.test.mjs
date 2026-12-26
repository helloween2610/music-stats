import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const playlists=fs.readFileSync(new URL('../src/lib/playlists.ts',import.meta.url),'utf8');
const favourites=JSON.parse(fs.readFileSync(new URL('../src/data/playlist-favourites.json',import.meta.url),'utf8'));
const main=fs.readFileSync(new URL('../src/screens/main.tsx',import.meta.url),'utf8');
const desktop=fs.readFileSync(new URL('../src/css/desktop.scss',import.meta.url),'utf8');

test('native Loved keeps a reviewed startup fallback until durable IDs load',()=>{
  assert.match(playlists,/playlist\.favourite \|\| playlist\.favorite \|\| isFavouriteSongsPlaylist\(playlist\)[\s\S]*isConfiguredFavouritePlaylist\(playlist\)[\s\S]*isPebblePlaylistFavorite\(playlist,favoriteIds\)/);
  assert.equal(favourites.playlistIds.length,11);
  assert.equal(favourites.playlists.length,11);
  assert.deepEqual(new Set(favourites.playlists.map(playlist=>playlist.name)),new Set([
    '01 INSTRU METAL Collect','04 DARK FOLK Collect','01.7 Journey','M01 In Flames Plt',
    'M09 MELODEATH METAL','01.2 INSTRU. MELODEATH METAL','01.2 AEP Instru.','MONO Best',
    '03.5 WTS MELODEATH METAL','M01 OLD MELODEATH METAL','M02 MELODEATH BALLAD',
  ]));
  assert.ok(!favourites.playlistIds.includes('24E655506779E2E3'));
  assert.ok(!favourites.playlistIds.includes('8D01F9DA7E152EF8'));
  assert.ok(!favourites.playlists.some(playlist=>/Atavistia|Wintersun Plt/i.test(playlist.name)));
});

test('the physical iPhone roster resolves every reviewed Loved playlist by unique name',()=>{
  const iphonePlaylistNames=new Set([
    '01 INSTRU METAL Collect','01.2 AEP Instru.','01.2 INSTRU. MELODEATH METAL','01.7 Journey',
    '03.5 WTS MELODEATH METAL','04 DARK FOLK Collect','M01 In Flames Plt','M09 MELODEATH METAL','MONO Best',
    'M01 OLD MELODEATH METAL','M02 MELODEATH BALLAD',
  ]);
  assert.deepEqual(new Set(favourites.playlists.map(playlist=>playlist.name)),iphonePlaylistNames);
  assert.deepEqual(favourites.playlists.find(playlist=>playlist.name==='M01 OLD MELODEATH METAL')?.ids,
    ['89F83E8D89566637','18393980904464906316']);
  assert.deepEqual(favourites.playlists.find(playlist=>playlist.name==='M02 MELODEATH BALLAD')?.ids,
    ['E2794F4A4F34FF45','9460310881824253206']);
  assert.match(playlists,/const favourite=configuredFavourites\.has\(playlistIdKey\(playlist\.id\)\)\s*\|\| \(hasExplicitFavourite/);
});

test('Mac Top playlists hides the duplicate title and reaches both content edges',()=>{
  assert.doesNotMatch(main,/DESKTOP_SHELL&&<Sec>\{`Top \$\{limit\} Playlists All time`\}<\/Sec>/);
  assert.match(desktop,/\.mac-ipad-content \.screen-topPlaylists \{\s*margin-inline:calc\(-1 \* var\(--mac-content-gutter\)\)/);
});

test('verified roster seeds Home synchronously while native refresh continues',()=>{
  assert.match(playlists,/if\(roster\?\.generation===PLAYLIST_ROSTER_VERIFIED\)return roster\.data as PlaylistSnapshot/);
  assert.match(playlists,/const immediate=IOS_APP\|\|MAC_APP\?savedPlaylistDisplaySnapshot\(\):undefined/);
});

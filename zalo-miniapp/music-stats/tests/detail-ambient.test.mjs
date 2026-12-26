import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {build} from 'esbuild';

const built=await build({entryPoints:['src/lib/detail-ambient.ts'],bundle:true,write:false,format:'esm',platform:'browser'});
const ambient=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const layout=readFileSync(new URL('../src/components/layout.tsx',import.meta.url),'utf8');
const shortcuts=readFileSync(new URL('../src/components/shortcuts.tsx',import.meta.url),'utf8');

test('direct artist and album routes derive exact artwork with stable fallbacks',()=>{
  assert.equal(ambient.detailAmbientSource('artist',{artist:{img:'artist.jpg',albums:[{img:'album.jpg'}]}}),'artist.jpg');
  assert.equal(ambient.detailAmbientSource('artist',{artist:{albums:[{img:'album.jpg'}]}}),'album.jpg');
  assert.equal(ambient.detailAmbientSource('album',{album:{img:'hero.jpg',songs:[{img:'row.jpg'}]}}),'hero.jpg');
  assert.equal(ambient.detailAmbientSource('album',{album:{songs:[{img:'row.jpg'}]}}),'row.jpg');
  assert.equal(ambient.detailAmbientSource('song',{song:{img:'song.jpg'}}),'');
});

test('menu navigation prepares the target artist or album ambient before changing route',()=>{
  assert.equal(ambient.shortcutDetailAmbientSource('artist',{artist:'In Flames',image:'track.jpg'},{artists:{'In Flames':'artist.jpg'}}),'artist.jpg');
  assert.equal(ambient.shortcutDetailAmbientSource('album',{artist:'In Flames',album:'Whoracle',image:'track.jpg'},{albums:{'In Flames\u001fWhoracle':'album.jpg'}}),'album.jpg');
  const artistPrepare=shortcuts.indexOf("prepareDetailAmbientNavigation(pathOf('artist',e.artist)");
  const artistGo=shortcuts.indexOf("c.go('artist',e.artist)",artistPrepare);
  assert.ok(artistPrepare>=0&&artistGo>artistPrepare);
  const albumPrepare=shortcuts.indexOf("prepareDetailAmbientNavigation(pathOf('album',id)");
  const albumGo=shortcuts.indexOf('navigateAlbum();',albumPrepare);
  assert.ok(albumPrepare>=0&&albumGo>albumPrepare);
});

test('iPhone and Mac publish only the active detail route so Back restores its own ambient',()=>{
  assert.match(layout,/\(IOS_APP\|\|MAC_DESKTOP\)&&<MacDetailArtworkSource screen=\{screen\} vm=\{shownVm\} routeKey=\{viewKey\}/);
  assert.match(layout,/const isActiveRoute=activePath===routeKey/);
  assert.match(layout,/if\(!isActiveRoute\)return/);
  assert.match(layout,/MacWindowBackdrops screen=\{screen\} id=\{id\}/);
  assert.match(layout,/MacDetailArtworkBackdrop active=\{detail\} detailKey=\{detail\?pathOf\(screen,id\):''\}/);
  assert.match(layout,/onArtworkLoad=\{image=>applyAmbientPlaylistPalette\(image\)\}/);
  assert.match(layout,/screen==='album'\|\|screen==='artist'\|\|screen==='playlist'/,'generated-cover playlist details share the album ambient backdrop');
});

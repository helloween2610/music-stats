import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const player=read('../src/components/native-player.tsx');
const desktop=read('../src/css/desktop.scss');
const app=read('../src/css/app.scss');
const spectrum=read('../src/components/audio-spectrum.tsx');
const bridge=read('../macos/StatsMac/MusicBridge.swift');

test('Mac exposes VU only while Now Playing is expanded and closes it on collapse',()=>{
  assert.match(player,/const \[macPlayerExpanded,setMacPlayerExpanded\]=useState\(\(\)=>!MAC_DESKTOP\|\|document\.body\.classList\.contains\('mac-player-expanded'\)\)/);
  assert.match(player,/observer\.observe\(document\.body,\{attributes:true,attributeFilter:\['class'\]\}\)/);
  assert.match(player,/if\(!MAC_DESKTOP\|\|macPlayerExpanded\|\|!vuOpen\)return;[\s\S]*?setVUOpen\(false\)/);
  assert.match(player,/nasWaveform\?\.available&&\(!MAC_DESKTOP\|\|macPlayerExpanded\)&&<button[^>]+native-player-mode-vu/);
});

test('Mac VU places a four-column three-row horizontally scrolling queue below full-width meters',()=>{
  assert.match(desktop,/grid-template-columns:minmax\(0,1fr\); grid-template-rows:minmax\(300px,1fr\) 230px/);
  assert.match(desktop,/--vu-queue-column:calc\(\(100vw - 84px\) \/ 4\)/);
  assert.match(desktop,/grid-template-rows:repeat\(3,54px\); grid-auto-flow:column/);
  assert.match(desktop,/overflow-x:auto; overflow-y:hidden/);
  assert.match(desktop,/\.native-queue-section > \.mac-expanded-inline-history\[aria-label="Lịch sử hệ thống"\] \{ order:0; \}/);
  assert.match(desktop,/\.native-queue-section > \.native-queue-upcoming \{ order:2; min-width:calc\(100vw - 48px\)/);
  assert.match(desktop,/padding:58px 24px 12px/);
  assert.match(desktop,/\.native-now-playing\.has-spectrum \{ padding-bottom:0; \}/);
  assert.match(player,/onScroll=\{markPlayerScrolling\} className=\{`native-queue-section/);
  assert.match(player,/horizontalGrid=\{MAC_DESKTOP&&vuOpen\}/);
  assert.match(player,/if \(!horizontalGrid && editable && dx < -12/);
  assert.match(player,/if\(vuOpen\)\{[\s\S]*?container\.scrollLeft=Math\.max/);
  assert.match(spectrum,/const visualCount=MAC_DESKTOP\?Math\.round\(data\.frequencies\.length\*1\.5\)/);
  assert.match(app,/\.native-player-waveform-played \{[^}]*clip-path:inset\(0 calc\(100% - var\(--seek-progress\)\) 0 0\)/);
});

test('Mac expanded Now Playing uses the same ambient darkness as Home',()=>{
  assert.match(app,/\.native-app-backdrop img \{[^}]*filter:blur\(56px\) saturate\(1\.48\) brightness\(\.7\);[^}]*opacity:\.62/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-player-backdrop img \{[^}]*filter:blur\(56px\) saturate\(1\.48\) brightness\(\.7\);[^}]*opacity:\.62/);
});

test('Changing track closes VU before paint and then checks the next file',()=>{
  assert.match(player,/const meterTrackKey=\[now\?\.persistentID,now\?\.trackID,now\?\.title,now\?\.subtitle,now\?\.album\]/);
  assert.match(player,/useLayoutEffect\(\(\)=>\{[\s\S]*?setVU\(null\);setVUOpen\(false\);setVUBusy\(false\);[\s\S]*?setSpectrum\(null\);setSpectrumMode\(false\);setSpectrumBusy\(false\);[\s\S]*?setNASWaveform\(null\);setNASWaveformBusy\(false\);[\s\S]*?\},\[meterTrackKey\]\)/);
  assert.match(player,/useEffect\(\(\)=>\{[\s\S]*?const value=await loadNASWaveformStatus\(track\);[\s\S]*?\},\[meterTrackKey\]\)/);
});

test('Waveform palette is deterministic, cached per track and cannot be overwritten by detail artwork',()=>{
  assert.match(player,/useLayoutEffect\(\(\)=>prepareWaveformPalette\(artworkID\),\[artworkID\]\)/);
  assert.match(player,/applyAmbientPlaylistPalette\(event\.currentTarget,artworkID\)/);
  assert.match(player,/if\(waveformArtworkID&&waveformArtworkID===backdropArtworkID\(\)\)/);
  assert.match(player,/const colors=\[candidates\[0\],candidates\[2\]\|\|candidates\[1\],candidates\[4\]\|\|candidates\[candidates\.length-1\]\]/);
  assert.match(player,/localStorage\.setItem\(WAVEFORM_PALETTE_STORAGE/);
  assert.doesNotMatch(player,/Math\.random\(\)/);
});

test('Mac scrollable chrome keeps a translucent owned layer over the theme',()=>{
  assert.match(desktop,/\.web-sidebar \{[\s\S]*?background:rgba\(17,18,23,\.14\);[\s\S]*?backdrop-filter:none;[\s\S]*?isolation:isolate;[\s\S]*?transform:translateZ\(0\)/);
  assert.match(desktop,/\.mac-now-playing-pane \{[\s\S]*?background:rgba\(13,14,18,\.14\);[\s\S]*?backdrop-filter:none;[\s\S]*?isolation:isolate/);
  assert.match(desktop,/\.native-queue-section \{[\s\S]*?background:rgba\(13,14,18,\.14\);[\s\S]*?backdrop-filter:none;[\s\S]*?transform:translateZ\(0\)/);
  assert.match(desktop,/\&\[data-app-scrolling="true"\][\s\S]*?\.web-sidebar \{ background:rgba\(17,18,23,\.14\); \}/);
  assert.match(desktop,/\&\.mac-player-expanded \.mac-now-playing-pane \{[\s\S]*?background:#151518;/);
});

test('Opening VU resets both the outer player and the inner Now Playing scroll positions',()=>{
  assert.match(player,/if\(vuOpen\)\{[\s\S]*?container\.scrollTop=0;[\s\S]*?nowPlayingAnchor\.current\.scrollTop=0;[\s\S]*?requestAnimationFrame/);
});

test('Mac artwork falls back to another artwork-bearing song from the same album and artist',()=>{
  assert.match(bridge,/if requestedItem\.artwork\?\.imageData != nil/);
  assert.match(bridge,/candidate\.artwork\?\.imageData != nil/);
  assert.match(bridge,/albumTitleMatches\([\s\S]*?wanted: wantedAlbum[\s\S]*?candidateArtist == wantedArtist/);
});

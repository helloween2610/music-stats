import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const player=fs.readFileSync(new URL('../src/components/native-player.tsx',import.meta.url),'utf8');
const settings=fs.readFileSync(new URL('../src/screens/detail.tsx',import.meta.url),'utf8');
const bridge=fs.readFileSync(new URL('../src/lib/ios-bridge.ts',import.meta.url),'utf8');
const nativeStore=fs.readFileSync(new URL('../ios/App/App/NASWaveformStore.swift',import.meta.url),'utf8');
const styles=fs.readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');

test('NAS waveform supports AIFF, FLAC, MP3 and WAV while keeping access opt-in',()=>{
  for(const ext of ['aif','aiff','aifc','flac','mp3','wav','wave'])assert.match(nativeStore,new RegExp(`"${ext}"`));
  assert.match(nativeStore,/AVAudioFile\(forReading: url\)/);
  assert.match(nativeStore,/import Accelerate/);
  assert.match(nativeStore,/vDSP_maxmgv\(/);
  assert.doesNotMatch(nativeStore,/for frame in 0\.\.<frames/);
  assert.match(nativeStore,/bookmarkData\(options: \[\]/);
  assert.doesNotMatch(nativeStore,/bookmarkData\(options: \.minimalBookmark/);
  assert.doesNotMatch(nativeStore,/\.withoutImplicitStartAccessing/);
  assert.doesNotMatch(nativeStore,/guard accessed else/);
  assert.match(nativeStore,/FileHandle\(forReadingFrom: url\)/);
  assert.match(nativeStore,/read\(upToCount: 1_048_576\)/);
  assert.match(nativeStore,/destination\.write\(contentsOf: chunk\)/);
  assert.match(nativeStore,/defer \{ try\? FileManager\.default\.removeItem\(at: stagedURL\) \}/);
  assert.match(nativeStore,/stats\.nas-waveform\.diagnostic\.v1/);
  assert.match(nativeStore,/guard let file = bestMatch/);
  assert.match(bridge,/selectNASWaveformFolder/);
  assert.match(bridge,/loadNASWaveformStatus/);
  assert.match(bridge,/generateNASWaveform/);
  assert.match(bridge,/loadNASWaveformLinks/);
  assert.match(settings,/Waveform từ file trên NAS/);
  assert.match(settings,/Hỗ trợ AIFF, FLAC, MP3 và WAV/);
  assert.match(settings,/Các bài đã match với file NAS/);
  assert.match(nativeStore,/func links\(\)/);
  assert.match(nativeStore,/MPMediaQuery\.songs\(\)\.items/);
  assert.match(nativeStore,/rebuildLinks\(files:/);
  assert.match(player,/loadNASWaveformStatus/);
  assert.match(player,/window\.confirm\(/);
  const manual=player.slice(player.indexOf('const createNASWaveform=async()=>'));
  assert.ok(manual.indexOf('window.confirm(')<manual.indexOf('generateNASWaveform({'));
  assert.match(player,/nasWaveform\?\.available&&!nasWaveform\.bars\?\.length/);
  assert.match(player,/native-player-mode-waveform/);
  assert.match(player,/Tạo waveform thật từ file trên NAS/);
  assert.match(player,/const waveform=nasWaveform\?\.bars\?\.length\?nasWaveform\.bars:null/);
  assert.doesNotMatch(player,/bars\?\.length===72/);
  assert.doesNotMatch(player,/fallbackWaveform|function playerWaveform/);
  assert.match(player,/className=\{`native-player-scrubber\$\{waveform\?' has-waveform':''\}`\}/);
  assert.match(player,/\{waveform\?<div className="native-player-waveform-frame">/);
  assert.match(player,/<svg className=\{className\}/);
  assert.match(player,/const path=columns\?columnPath:`M0,50 L\$\{top\} L100,50 L\$\{bottom\} Z`/);
});

test('iPhone mini-player replaces waveform with a direct yellow VU shortcut while inner waveforms stay unchanged',()=>{
  const mini=player.slice(player.indexOf('export function NativeMiniPlayer'),player.indexOf('export function NativeAppBackdrop'));
  assert.match(mini,/const iphoneMini=!MAC_DESKTOP&&!IPAD_CONTENT_LAYOUT/);
  assert.match(mini,/setMiniVUAvailable\(status\.available\)/);
  assert.match(mini,/if\(!status\.available\|\|iphoneMini\)return/);
  assert.match(mini,/iphoneMini&&miniVUAvailable&&<button[^>]*native-mini-vu[^>]*aria-label="Mở đồng hồ VU"/);
  assert.match(mini,/sessionStorage\.setItem\(MINI_PLAYER_VU_REQUEST_KEY,playerMeterTrackKey\(now\)\)/);
  assert.match(styles,/\.native-mini-player\.has-vu-shortcut \{ grid-template-columns:minmax\(0,1fr\) 44px 44px 44px; \}/);
  assert.match(styles,/\.native-mini-vu \{ color:#ffc400; \}/);
  assert.match(styles,/\.native-mini-control \{ position:relative; z-index:3;/);
  assert.match(styles,/\.native-player-waveform-frame \{[^}]*height:39\.6px;/);
  assert.match(styles,/\.native-player-waveform \{[^}]*height:39\.6px;/);
  assert.match(styles,/\.is-vu-mode \.native-player-waveform-frame,[\s\S]*?\.is-vu-mode \.native-player-waveform \{ height:54\.65px; \}/);
  assert.match(styles,/\.is-vu-mode \.native-now-playing:not\(\.has-spectrum\) \.native-player-waveform-frame,[\s\S]*?\.native-player-scrubber\.has-waveform input \{ height:49\.185px; \}/);
});

test('mini-player VU request opens the matching track and closing VU restores Now Playing',()=>{
  assert.match(player,/pendingMiniVU\.current!==meterTrackKey\|\|vuOpen\|\|vuBusy/);
  assert.match(player,/sessionStorage\.removeItem\(MINI_PLAYER_VU_REQUEST_KEY\)/);
  assert.match(player,/void openVU\(\)/);
  assert.match(player,/if\(vu\)\{setVUOpen\(true\);return;\}/);
  assert.match(player,/if\(spectrumMode\)return;/);
  assert.match(player,/aria-label="Quay lại Now Playing" onClick=\{closeMeterMode\}/);
  assert.doesNotMatch(player,/setVUOpen\(v=>!v\)/);
});

test('full-screen Now Playing owns the current waveform palette on iPhone and Mac',()=>{
  assert.match(player,/useLayoutEffect\(\(\)=>prepareWaveformPalette\(now\?\.persistentID \|\| ''\),\[now\?\.persistentID\]\)/);
  assert.match(player,/className="native-player-backdrop"[\s\S]*?onLoad=\{event=>applyAmbientPlaylistPalette\(event\.currentTarget,now\.persistentID\)\}/);
  assert.match(player,/waveformArtworkID&&waveformArtworkID===backdropArtworkID\(\)/);
});

test('explicit meter analysis publishes its waveform after the track request guard',()=>{
  for(const [start,end] of [['const openVU=','const toggleSpectrum='],['const toggleSpectrum=','useEffect(()=>()=>{spectrumRequest']]){
    const action=player.slice(player.indexOf(start),player.indexOf(end,player.indexOf(start)));
    const guard=action.indexOf('if(request!==');
    const publish=action.indexOf('if(result.bars?.length)setNASWaveform');
    assert.ok(guard>=0&&publish>guard,'late analysis cannot publish bars for a different track');
    assert.match(action,/file:result.file,bars:result.bars/);
  }
  assert.match(player,/previous\?\.bars\?\.length\?\{\.\.\.value,bars:previous.bars\}/);
});

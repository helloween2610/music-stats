import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const layout=readFileSync(new URL('../src/components/layout.tsx',import.meta.url),'utf8');
const bridge=readFileSync(new URL('../ios/App/App/PebbleMusicBridge.swift',import.meta.url),'utf8');
const server=readFileSync(new URL('../ios/App/App/LocalMusicServer.swift',import.meta.url),'utf8');
const controller=readFileSync(new URL('../ios/App/App/AppBridgeViewController.swift',import.meta.url),'utf8');
const plist=readFileSync(new URL('../ios/App/App/Info.plist',import.meta.url),'utf8');

test('float-button long press refreshes native rows before the final server redraw',()=>{
  assert.match(layout,/refreshNativeCompletedPlaysInNativeApp/);
  assert.match(layout,/setTimeout\(resolve,4000\)/);
  assert.match(layout,/flushNativeCompletedPlays\(true\)/);
  assert.match(layout,/Đã cập nhật server và lượt nghe trên máy/);
  assert.match(server,/case "\/native-play-refresh"[\s\S]*refreshNativePlaysNow\(\)/);
  assert.match(controller,/"\/native-play-refresh"/);
  assert.match(bridge,/func refreshNativePlaysNow\(\)[\s\S]*refreshLibraryTrackIndex\(scheduleNativeBaseline: true\)/);
  assert.match(bridge,/refreshNativePlaysNow\(\)[\s\S]*asyncAfter\(deadline: \.now\(\) \+ 2\.5/);
});

test('removed Pebble keep-alive cannot run silent audio or background server work',()=>{
  assert.doesNotMatch(bridge,/AVAudioEngine|AVAudioPlayerNode|AVAudioPCMBuffer|startKeepAliveAudio|PebbleBridgeKeepAlive/);
  assert.doesNotMatch(plist,/UIBackgroundModes|PebbleBridgeVersion|<string>audio<\/string>/);
  assert.match(bridge,/func prepareForBackground\(\)[\s\S]*serverWatchdog\?\.invalidate\(\)[\s\S]*server\?\.stop\(\)/);
  assert.doesNotMatch(server,/case "\/(?:bootstrap|settings|playlists|keepalive|watch)"/);
  assert.doesNotMatch(bridge,/playlistsForPebble|notePebbleRequest|lastPebbleRequest|watchBattery/);
  assert.doesNotMatch(bridge,/else \{\s*schedulePlaylistReconciliation\(\)\s*\}/);
});

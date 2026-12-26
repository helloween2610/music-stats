import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

const store=fs.readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
const ios=fs.readFileSync('ios/App/App/LocalMusicServer.swift','utf8');
const mac=fs.readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
const bridge=fs.readFileSync('src/lib/ios-bridge.ts','utf8');

test('native projection transport returns exact reserved settings as raw strings in one SQLite read',()=>{
  const start=store.indexOf('func localPlaylistProjectionSettings()');
  const end=store.indexOf('\n    func ',start+10);
  const method=store.slice(start,end);
  assert.ok(start>=0);
  assert.match(method,/localQueue\.sync/);
  assert.match(method,/SELECT key,value FROM settings WHERE key=\? OR key GLOB \? ORDER BY key/);
  assert.match(method,/playlist_local_projection_v1/);
  assert.match(method,/playlist_local_projection_v1:part:\*/);
  assert.equal((method.match(/SELECT /g)||[]).length,1);
  assert.doesNotMatch(method,/JSONSerialization|jsonObject/,'part values must remain raw JSON strings');
});

test('iOS, Mac and the TypeScript wrapper expose the same bounded batch action',()=>{
  assert.match(ios,/action == "playlist-projection-settings"[\s\S]*?localPlaylistProjectionSettings\(\)/);
  assert.match(mac,/action == "playlist-projection-settings"[\s\S]*?localPlaylistProjectionSettings\(\)/);
  assert.match(bridge,/loadLocalPlaylistProjectionSettingsInNativeApp[\s\S]*?action: 'playlist-projection-settings'/);
  assert.match(bridge,/typeof row\.key === 'string' && typeof row\.value === 'string'/);
});

test('a matching revision skips the payload, but changing or removing a chunk forces a full read',()=>{
  const start=store.indexOf('    func conditionalPlaylistProjectionSettings');
  const method=store.slice(start,store.indexOf('    func localBoard(',start));
  execFileSync('xcrun',['swift','-'],{input:`
    import Foundation
    import CryptoKit
    struct Store {
      var rows=[[String:String]]()
      func localPlaylistProjectionSettings()->[String:Any] { ["rows":rows] }
      ${method}
    }
    var store=Store(rows:[["key":"index","value":"same"],["key":"part","value":"one"]])
    let revision=store.conditionalPlaylistProjectionSettings(knownRevision:"")["revision"] as! String
    let hit=store.conditionalPlaylistProjectionSettings(knownRevision:revision)
    precondition(hit["unchanged"] as? Bool == true && hit["rows"] == nil)
    store.rows[1]["value"]="two"
    precondition(store.conditionalPlaylistProjectionSettings(knownRevision:revision)["rows"] != nil)
    store.rows.removeLast()
    precondition(store.conditionalPlaylistProjectionSettings(knownRevision:revision)["rows"] != nil)
  `});
});

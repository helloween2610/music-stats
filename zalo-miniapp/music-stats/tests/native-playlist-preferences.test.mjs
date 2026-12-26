import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('playlist preferences persist offline, merge stamped fields, and converge after ACK delta',()=>{
  const temp=mkdtempSync(join(tmpdir(),'stats-playlist-preferences-'));
  const db=join(temp,'cloud-plays-v1.sqlite3');
  const original=readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
  const isolated=original.replace(
    /    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
    `    private func databaseURL() -> URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!) }`,
  );
  const storeFile=join(temp,'CloudPlayStore.swift');
  writeFileSync(storeFile,isolated);
  const harness=join(temp,'main.swift');
  writeFileSync(harness,String.raw`
import Foundation
import SQLite3

let store=CloudPlayStore.shared
let base=["tracks","plays","aliases","rank_snapshots","board_periods","board","settings","notification_events"]
let entities=base+["bonus_events","bonus_rule_settings"]
let initial:[String:Any]=["keywords":[],"excludes":["Old List"],"history":[]]
let initialData=try! JSONSerialization.data(withJSONObject:initial,options:[.sortedKeys])
let setting:[String:Any]=["key":"playlist_ranking_settings","value":String(data:initialData,encoding:.utf8)!]
let rows:[String:[[String:Any]]]=["settings":[setting]]
let manifest:[String:Any]=["schemaVersion":2,"checksum":"playlist-pref-v2","cursor":20,"lastfmFrom":"2024-12-02","tables":entities.map { ["entity":$0,"rows":rows[$0]?.count ?? 0] }]
precondition(store.beginLocalSnapshot(manifest)["ok"] as? Bool == true)
for entity in entities { precondition(store.stageLocalSnapshotPage(snapshotID:"playlist-pref-v2",entity:entity,rows:rows[entity] ?? [])["ok"] as? Bool == true) }
precondition(store.finalizeLocalSnapshot(manifest)["ok"] as? Bool == true)

let rank=store.enqueuePlaylistPreference(commandID:"playlist-cmd-rank-0001",playlistID:"PL-1",playlistName:"Old Líst",field:"rankExcluded",value:true,updatedAt:1000,deviceID:"mac-a")
precondition(rank["ok"] as? Bool == true && rank["pending"] as? Bool == true)
let replay=store.enqueuePlaylistPreference(commandID:"playlist-cmd-rank-0001",playlistID:"PL-1",playlistName:"Old Líst",field:"rankExcluded",value:true,updatedAt:1000,deviceID:"mac-a")
precondition(replay["replayed"] as? Bool == true)
let conflict=store.enqueuePlaylistPreference(commandID:"playlist-cmd-rank-0001",playlistID:"PL-1",playlistName:"Old Líst",field:"rankExcluded",value:false,updatedAt:1000,deviceID:"mac-a")
precondition(conflict["error"] as? String == "command_conflict")
precondition(store.enqueuePlaylistPreference(commandID:"playlist-cmd-hidden-001",playlistID:"PL-1",playlistName:"Old Líst",field:"hidden",value:true,updatedAt:1001,deviceID:"mac-a")["ok"] as? Bool == true)
precondition(store.enqueuePlaylistPreference(commandID:"playlist-cmd-rank-0002",playlistID:"PL-1",playlistName:"Old Líst",field:"rankExcluded",value:false,updatedAt:1002,deviceID:"mac-a")["ok"] as? Bool == true)
precondition(store.enqueuePlaylistPreference(commandID:"playlist-cmd-favorite-1",playlistID:"PL-1",playlistName:"Old Líst",field:"favorite",value:true,updatedAt:1003,deviceID:"iphone-a")["ok"] as? Bool == true)

var local=store.localPlaylistPreferences()
var settings=local["settings"] as! [String:Any]
var prefs=settings["preferences"] as! [[String:Any]]
precondition(prefs.count == 1)
precondition(((prefs[0]["hidden"] as! [String:Any])["value"] as? Bool) == true)
precondition(((prefs[0]["rankExcluded"] as! [String:Any])["value"] as? Bool) == false)
precondition(((prefs[0]["favorite"] as! [String:Any])["value"] as? Bool) == true)
precondition((settings["excludes"] as! [String]).isEmpty)
precondition(local["pending"] as? Int == 4)

// A stale server setting cannot erase offline commands before ACK/delta.
let staleData=try! JSONSerialization.data(withJSONObject:initial,options:[.sortedKeys])
let stale:[String:Any]=["key":"playlist_ranking_settings","value":String(data:staleData,encoding:.utf8)!]
let staleDelta:[String:Any]=["schemaVersion":2,"after":20,"next":21,"changes":[["seq":21,"entity":"settings","operation":"upsert","row":stale]]]
precondition(store.applyLocalDelta(staleDelta)["ok"] as? Bool == true)
settings=store.localPlaylistPreferences()["settings"] as! [String:Any]
prefs=settings["preferences"] as! [[String:Any]]
precondition(((prefs[0]["hidden"] as! [String:Any])["value"] as? Bool) == true)
precondition(((prefs[0]["rankExcluded"] as! [String:Any])["value"] as? Bool) == false)
precondition(((prefs[0]["favorite"] as! [String:Any])["value"] as? Bool) == true)

let serverSettings=settings
let ack=store.acknowledgePlaylistPreferenceCommands(commandIDs:["playlist-cmd-rank-0001","playlist-cmd-hidden-001","playlist-cmd-rank-0002","playlist-cmd-favorite-1"],cursor:30,settings:serverSettings)
precondition(ack["ok"] as? Bool == true && ack["pending"] as? Int == 0)
precondition((store.localPlaylistPreferences()["commands"] as! [[String:Any]]).count == 4)

let serverData=try! JSONSerialization.data(withJSONObject:serverSettings,options:[.sortedKeys])
let converged:[String:Any]=["key":"playlist_ranking_settings","value":String(data:serverData,encoding:.utf8)!]
let finalDelta:[String:Any]=["schemaVersion":2,"after":21,"next":30,"changes":[["seq":30,"entity":"settings","operation":"upsert","row":converged]]]
precondition(store.applyLocalDelta(finalDelta)["ok"] as? Bool == true)
local=store.localPlaylistPreferences()
precondition((local["commands"] as! [[String:Any]]).isEmpty)
precondition(local["syncCursor"] as? Int == 30)
print("{\"persisted\":true,\"hidden\":true,\"rankExcluded\":false,\"favorite\":true,\"cursor\":30}")
`);
  const binary=join(temp,'native-playlist-preferences');
  execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',
    resolve('ios/App/App/PlaylistRosterStore.swift'),storeFile,harness,'-o',binary],{stdio:'pipe'});
  const result=JSON.parse(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:db}}).trim());
  assert.deepEqual(result,{persisted:true,hidden:true,rankExcluded:false,favorite:true,cursor:30});
  assert.equal(execFileSync('sqlite3',[db,'PRAGMA quick_check'],{encoding:'utf8'}).trim(),'ok');
});

test('iOS, Mac and TypeScript bridges expose the same playlist preference contract',()=>{
  const ios=readFileSync('ios/App/App/LocalMusicServer.swift','utf8');
  const mac=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  const bridge=readFileSync('src/lib/ios-bridge.ts','utf8');
  for(const source of [ios,mac]){
    for(const token of ['playlist-preferences','playlist-preference-save','playlist-preference-command-sync']) assert.match(source,new RegExp(token));
  }
  for(const token of ['loadPlaylistPreferencesInNativeApp','savePlaylistPreferenceInNativeApp','syncPlaylistPreferenceCommandsInNativeApp']) assert.match(bridge,new RegExp(token));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('playlist usage sessions require member completion, dedupe events, and accumulate depth',()=>{
  const temp=mkdtempSync(join(tmpdir(),'stats-playlist-usage-'));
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
let members=["A","B","C","D","E","F","G"]

precondition(store.beginPlaylistUsageSession(device:"ios",localID:"PL-1",name:"One",memberPersistentIDs:members,startedAt:1000) != nil)
precondition(store.recordPlaylistUsageCompletion(device:"ios",eventID:"outside",persistentID:"Z",completedAt:1010))
precondition(store.playlistUsageMetrics().isEmpty)

precondition(store.beginPlaylistUsageSession(device:"ios",localID:"PL-1",name:"One",memberPersistentIDs:members,startedAt:2000) != nil)
precondition(!store.recordPlaylistUsageCompletion(device:"ios",eventID:"older-recovery",persistentID:"A",completedAt:1990))
precondition(store.recordPlaylistUsageCompletion(device:"ios",eventID:"event-a",persistentID:"a",completedAt:2010))
precondition(store.recordPlaylistUsageCompletion(device:"ios",eventID:"event-a",persistentID:"A",completedAt:2010))
precondition(store.recordPlaylistUsageCompletion(device:"ios",eventID:"event-b",persistentID:"B",completedAt:2020))

precondition(store.beginPlaylistUsageSession(device:"ios",localID:"PL-1",name:"One",memberPersistentIDs:members,startedAt:3000) != nil)
precondition(store.recordPlaylistUsageCompletion(device:"ios",eventID:"event-c",persistentID:"C",completedAt:3010))
store.endPlaylistUsageSession(device:"ios",endedAt:3020)
precondition(!store.recordPlaylistUsageCompletion(device:"ios",eventID:"late",persistentID:"D",completedAt:3030))

// Missing durable events must never qualify, while LP remains available.
let metric=store.playlistUsageMetrics()["PL-1"]!
precondition(metric.validSessions == 0)
precondition(metric.depthSum == 0)
precondition(metric.lastPlayedAt == 3010)
precondition(metric.activity.isEmpty, "Unbacked completions must not reset the inactivity clock")
var fixture:OpaquePointer?
precondition(sqlite3_open(ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!, &fixture) == SQLITE_OK)
func sql(_ text:String) { precondition(sqlite3_exec(fixture,text,nil,nil,nil) == SQLITE_OK) }
func session(_ id:String,_ start:Int,_ durations:[Int],_ pids:[String]) {
 precondition(store.beginPlaylistUsageSession(device:"ios",localID:"CHECK",name:"Check",memberPersistentIDs:members,startedAt:start) != nil)
 for (i,d) in durations.enumerated() {
  let event="\(id)-\(i)"
  sql("INSERT INTO play_events(event_id,track_id,title,artist,started_at,completed_at,duration,device,source,reconciliation_status,modified_at) VALUES('\(event)','TR-\(pids[i])','test','test',\(start),\(start+i+1),\(d),'ios','native','matched',\(start))")
  precondition(store.recordPlaylistUsageCompletion(device:"ios",eventID:event,persistentID:pids[i],completedAt:start+i+1))
 }
}
session("short",10000,[150,150],["A","B"])
precondition(store.playlistUsageMetrics()["CHECK"]!.validSessions == 0)
session("repeat",11000,[301,301],["A","A"])
precondition(store.playlistUsageMetrics()["CHECK"]!.validSessions == 0)
session("valid",12000,[150,151],["A","B"])
precondition(store.playlistUsageMetrics()["CHECK"]!.validSessions == 1)
session("same-day",13000,[150,151],["A","B"])
precondition(store.playlistUsageMetrics()["CHECK"]!.validSessions == 1)
session("disjoint-day",14000,[150,151],["C","D"])
precondition(store.playlistUsageMetrics()["CHECK"]!.trackDays.values.sorted() == [4])
precondition(store.playlistUsageMetrics()["CHECK"]!.trackKeysByDay.values.first!.count == 4)
session("next-day",100000,[150,151],["A","B"])
precondition(store.playlistUsageMetrics()["CHECK"]!.validSessions == 2)
precondition(store.playlistUsageMetrics()["CHECK"]!.trackDays.values.sorted() == [2,4])
session("deeper-day",101000,[61,61,61,61,61],["A","B","C","D","E"])
precondition(store.playlistUsageMetrics()["CHECK"]!.validSessions == 2)
precondition(store.playlistUsageMetrics()["CHECK"]!.trackDays.values.sorted() == [4,5])
session("over-five",102000,[44,44,44,44,44,44,44],["A","B","C","D","E","F","G"])
precondition(store.playlistUsageMetrics()["CHECK"]!.trackDays.values.sorted() == [4,7])
precondition(store.playlistUsageMetrics()["CHECK"]!.activity.count == 8)
sqlite3_close(fixture)
print("{\"sessions\":\(metric.validSessions),\"depth\":\(metric.depthSum),\"lastPlayedAt\":\(metric.lastPlayedAt!)}")
`);
  const binary=join(temp,'native-playlist-usage');
  execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',
    resolve('ios/App/App/PlaylistRosterStore.swift'),storeFile,harness,'-o',binary],{stdio:'pipe'});
  const result=JSON.parse(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:db}}).trim());
  assert.deepEqual(result,{sessions:0,depth:0,lastPlayedAt:3010});
  assert.equal(execFileSync('sqlite3',[db,'PRAGMA quick_check'],{encoding:'utf8'}).trim(),'ok');
});

test('both native shells expose usage aggregates and lifecycle hooks',()=>{
  const ios=readFileSync('ios/App/App/LocalMusicServer.swift','utf8');
  const bridge=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
  const mac=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  const client=readFileSync('src/components/shortcuts.tsx','utf8');
  for(const source of [bridge,mac]){
    assert.match(source,/usageSessions/);
    assert.match(source,/usageDepthSum/);
    assert.match(source,/recordPlaylistUsageCompletion/);
  }
  assert.match(ios,/beginPlaylistUsageSession/);
  assert.match(ios,/sourcePlaylist/);
  assert.match(ios,/selectedPersistentID: selectedID/);
  assert.match(ios,/endPlaylistUsageSession/);
  assert.match(mac,/beginPlaylistUsageSession/);
  assert.match(mac,/params\["sourcePlaylist"\]/);
  assert.match(mac,/endPlaylistUsageSession/);
  assert.match(client,/queueContext\?\.kind==='playlist'\?e\.queueContext\.playlistId/);
  assert.match(client,/sourcePlaylistId/);
});

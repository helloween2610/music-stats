import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('authoritative reconciliation deltas project immediately and converge idempotently in native SQLite',()=>{
  const temp=mkdtempSync(join(tmpdir(),'stats-play-reconciliation-'));
  const db=join(temp,'cloud-plays-v1.sqlite3');
  const original=readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
  const isolated=original.replace(
    /    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
    `    private func databaseURL() -> URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!) }`,
  );
  assert.notEqual(isolated,original);
  const storeFile=join(temp,'CloudPlayStore.swift');
  writeFileSync(storeFile,isolated);
  const harness=join(temp,'main.swift');
  writeFileSync(harness,String.raw`
import Foundation

let store=CloudPlayStore.shared
let entities=["tracks","plays","aliases","rank_snapshots","board_periods","board","settings","notification_events"]
let manifest:[String:Any]=[
  "schemaVersion":1,"checksum":"reconciliation-fixture","cursor":10,"lastfmFrom":"2024-12-02",
  "tables":entities.map { ["entity":$0,"rows":$0 == "plays" ? 2 : 0] as [String:Any] },
]
precondition(store.beginLocalSnapshot(manifest)["ok"] as? Bool == true)
let native:[String:Any]=[
  "id":101,"source":"native","played_at":1000,"completed_at":1200,"play_date":"2026-11-28",
  "title":"Song","artist":"Artist","album":"Album","track_id":"TR1",
  "native_event_id":"native-event-1","native_device":"ios",
]
let lastfm:[String:Any]=[
  "id":102,"source":"lastfm","played_at":1002,"completed_at":1002,"play_date":"2026-11-28",
  "title":"Song","artist":"Artist","album":"Album","track_id":"TR1","lastfm_uts":1002,
]
precondition(store.stageLocalSnapshotPage(snapshotID:"reconciliation-fixture",entity:"plays",rows:[native,lastfm])["ok"] as? Bool == true)
precondition(store.finalizeLocalSnapshot(manifest)["ok"] as? Bool == true)
precondition(store.localRecent(limit:10).count == 2)

var merged=native
merged["apple_music_event_id"]="apple-music:pid:1200000"
let mergePayload:[String:Any]=[
  "schemaVersion":1,"after":10,"next":12,"hasMore":false,
  "changes":[
    ["seq":11,"entity":"plays","key":"101","operation":"upsert","row":merged],
    ["seq":12,"entity":"plays","key":"102","operation":"delete","row":NSNull()],
  ],
]
let applied=store.applyLocalDelta(mergePayload)
precondition(applied["ok"] as? Bool == true && applied["cursor"] as? Int == 12)
let rows=store.localRecentAPI(limit:10)["rows"] as! [[String:Any]]
precondition(rows.count == 1)
precondition(rows[0]["id"] as? Int == 101)
precondition(rows[0]["native_event_id"] as? String == "native-event-1")
precondition(rows[0]["reconciliation_status"] as? String == "M")
precondition(rows[0]["apple_music_event_id"] as? String == "apple-music:pid:1200000")

// A bridge timeout may hide the successful commit. Replaying the exact batch
// must preserve the projection and cursor instead of applying it twice.
let replay=store.applyLocalDelta(mergePayload)
precondition(replay["ok"] as? Bool == true && replay["alreadyApplied"] as? Bool == true)
precondition((store.localRecentAPI(limit:10)["rows"] as! [[String:Any]]).count == 1)

var reviewed=merged
reviewed["reconciliation_reviewed_at"]="2026-11-28 01:00:00"
let confirm:[String:Any]=[
  "schemaVersion":1,"after":12,"next":13,"hasMore":false,
  "changes":[["seq":13,"entity":"plays","key":"101","operation":"upsert","row":reviewed]],
]
precondition(store.applyLocalDelta(confirm)["ok"] as? Bool == true)
let confirmed=store.localRecentAPI(limit:10)["rows"] as! [[String:Any]]
precondition(confirmed.count == 1 && confirmed[0]["reconciliation_reviewed_at"] as? String == "reviewed")

// The exact export-status query proves presence independently of the bounded
// Recent page and distinguishes acknowledged from pending exports.
let sqlite=Process()
sqlite.executableURL=URL(fileURLWithPath:"/usr/bin/sqlite3")
sqlite.arguments=[ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!,
  "INSERT INTO native_play_export(event_id,created_at,acknowledged_at) VALUES('native-event-1',1,2),('native-deleted',1,2),('native-pending',1,NULL),('native-orphan',1,2); INSERT INTO plays(play_id,title,artist,not_in_library,reconciliation_status,modified_at,server_managed) VALUES('native-orphan','Orphan','Artist',0,'pending',1,0);"]
try! sqlite.run(); sqlite.waitUntilExit(); precondition(sqlite.terminationStatus == 0)
let beforeStatus=store.nativePlayExportStatus(eventIDs:["native-event-1","native-deleted","native-pending","native-orphan"])
let beforeRows=beforeStatus["rows"] as! [[String:Any]]
let before=Dictionary(uniqueKeysWithValues:beforeRows.map { ($0["eventId"] as! String,$0) })
precondition(before["native-event-1"]?["exportAcknowledgedAt"] as? Int == 2)
precondition(before["native-event-1"]?["canonicalPlayCount"] as? Int == 1)
precondition(before["native-event-1"]?["canonicalObservationCount"] as? Int == 1)
precondition(before["native-deleted"]?["canonicalPlayCount"] as? Int == 0)
precondition(before["native-pending"]?["exportPending"] as? Int == 1)
precondition(before["native-orphan"]?["canonicalPlayCount"] as? Int == 1)
precondition(before["native-orphan"]?["canonicalObservationCount"] as? Int == 0)

let deletion:[String:Any]=[
  "schemaVersion":1,"after":13,"next":14,"hasMore":false,
  "changes":[["seq":14,"entity":"plays","key":"101","operation":"delete","row":NSNull()]],
]
precondition(store.applyLocalDelta(deletion)["ok"] as? Bool == true)
let afterRecent=store.localRecentAPI(limit:10)["rows"] as! [[String:Any]]
precondition(!afterRecent.contains { ($0["native_event_id"] as? String) == "native-event-1" })
let afterRows=store.nativePlayExportStatus(eventIDs:["native-event-1"])["rows"] as! [[String:Any]]
precondition(afterRows.count == 1 && afterRows[0]["canonicalPlayCount"] as? Int == 0
  && afterRows[0]["canonicalObservationCount"] as? Int == 0)

let sharedMillis=1795822229000
let iosTwin:[String:Any]=[
  "id":201,"source":"native","played_at":1795822379,"completed_at":1795822379,"play_date":"2026-11-28",
  "title":"Midnight Sea","artist":"Nick Murray","album":"Album","track_id":"TR-TWIN","lastfm_uts":1795822229,
  "native_event_id":"native-library:664a24924d448b71:\(sharedMillis+25)","native_started_at":1795822047,"native_device":"ios",
]
let macTwin:[String:Any]=[
  "id":202,"source":"native","played_at":1795822229,"completed_at":1795822229,"play_date":"2026-11-28",
  "title":"Midnight Sea","artist":"Nick Murray","album":"Album","track_id":"TR-TWIN",
  "native_event_id":"native-library:0241f5158436a003:\(sharedMillis)","native_started_at":1795822047,"native_device":"mac",
]
let twins:[String:Any]=[
  "schemaVersion":1,"after":14,"next":16,"hasMore":false,
  "changes":[
    ["seq":15,"entity":"plays","key":"201","operation":"upsert","row":iosTwin],
    ["seq":16,"entity":"plays","key":"202","operation":"upsert","row":macTwin],
  ],
]
precondition(store.applyLocalDelta(twins)["ok"] as? Bool == true)
let twinRows=store.localRecentAPI(limit:10)["rows"] as! [[String:Any]]
precondition(twinRows.filter { ($0["title"] as? String) == "Midnight Sea" }.count == 1)
precondition(twinRows.first { ($0["title"] as? String) == "Midnight Sea" }?["native_device"] as? String == "ios")
print("{\"merge\":\"M\",\"reviewed\":true,\"deleted\":true,\"crossDeviceTwinHidden\":true,\"cursor\":16}")
`);
  const binary=join(temp,'reconciliation-native');
  execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',
    resolve('ios/App/App/PlaylistRosterStore.swift'),storeFile,harness,'-o',binary],{stdio:'pipe'});
  const result=JSON.parse(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:db}}).trim());
  assert.deepEqual(result,{merge:'M',reviewed:true,deleted:true,crossDeviceTwinHidden:true,cursor:16});
  assert.equal(execFileSync('sqlite3',[db,'PRAGMA quick_check'],{encoding:'utf8'}).trim(),'ok');
});

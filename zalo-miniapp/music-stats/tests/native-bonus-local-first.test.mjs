import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('schema2 bonus mirror and selected intent remain atomic, idempotent, and revocable',()=>{
  const temp=mkdtempSync(join(tmpdir(),'stats-native-bonus-'));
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
let track:[String:Any]=["id":"TR1","apple_pid":"AAAA","title":"Selected","artist":"Artist","album_artist":"Artist","album":"Album","duration_s":180,"plays_to_12_2024":500,"no_rating":0]
let play:[String:Any]=["id":10,"source":"native","played_at":1000,"completed_at":1000,"play_date":"2026-11-28","title":"Selected","artist":"Artist","album":"Album","track_id":"TR1","native_event_id":"native-raw"]
let rival:[String:Any]=["id":"TR2","apple_pid":"BBBB","title":"Rival","artist":"Rival","album_artist":"Rival","album":"Rival Album","duration_s":180,"plays_to_12_2024":500,"no_rating":0]
let rivalPlay:[String:Any]=["id":11,"source":"native","played_at":1001,"completed_at":1001,"play_date":"2026-11-28","title":"Rival","artist":"Rival","album":"Rival Album","track_id":"TR2","native_event_id":"native-rival"]
let bonus:[String:Any]=[
  "event_id":"bonus:v1:intent:i1:play:native-raw:intentional_start","rule_type":"intentional_start",
  "epoch_id":"epoch-1","award_key":"i1","track_id":"TR1","award_completed_at":1000,
  "award_local_date":"2026-11-28","bonus_milli_plays":500,"bonus_duration_ms":90000,
  "evidence_json":"{}","created_at":1001,"revoked_at":NSNull(),"revoke_reason":NSNull(),
]
let setting:[String:Any]=["rule_type":"intentional_start","enabled":1,"config_json":"{}","config_version":1,"updated_at":999]
let rows:[String:[[String:Any]]]=["tracks":[track,rival],"plays":[play,rivalPlay],"bonus_events":[bonus],"bonus_rule_settings":[setting]]
let manifest:[String:Any]=["schemaVersion":2,"checksum":"bonus-v2","cursor":20,"lastfmFrom":"2024-12-02","tables":entities.map { ["entity":$0,"rows":rows[$0]?.count ?? 0] }]
precondition(store.beginLocalSnapshot(manifest)["ok"] as? Bool == true)
for entity in entities { precondition(store.stageLocalSnapshotPage(snapshotID:"bonus-v2",entity:entity,rows:rows[entity] ?? [])["ok"] as? Bool == true) }
precondition(store.finalizeLocalSnapshot(manifest)["ok"] as? Bool == true)
let detail=store.localBonusSong(trackID:"TR1",from:nil,to:nil)
let raw=detail["raw"] as! [String:Any], extra=detail["bonus"] as! [String:Any], effective=detail["effective"] as! [String:Any]
precondition(raw["milliPlays"] as? Int == 1000 && raw["durationMs"] as? Int == 180000)
precondition(extra["milliPlays"] as? Int == 500 && extra["durationMs"] as? Int == 90000)
precondition(effective["milliPlays"] as? Int == 1500 && effective["durationMs"] as? Int == 270000)
for row in [
  store.localAllTime(asOf:"2026-11-28",lastfmFrom:"2024-12-02",mode:"at",limit:10).first!,
  store.localArtistAllTime(asOf:"2026-11-28",lastfmFrom:"2024-12-02",limit:10).first!,
  store.localAlbumAllTime(asOf:"2026-11-28",lastfmFrom:"2024-12-02",limit:10).first!,
  (store.localSongChart(window:"7d",asOf:"2026-11-28",limit:10)["rows"] as! [[String:Any]]).first!,
] {
  precondition(row["rawPlays"] is NSNumber && row["bonusPlays"] is NSNumber && row["effectivePlays"] is NSNumber)
  precondition(row["rawDurationMs"] is NSNumber && row["bonusDurationMs"] is NSNumber && row["effectiveDurationMs"] is NSNumber)
  precondition((row["bonusPlays"] as! NSNumber).doubleValue == 0.5)
  precondition((row["effectivePlays"] as! NSNumber).doubleValue == (row["rawPlays"] as! NSNumber).doubleValue + 0.5)
}
let periodRows=store.localPeriodHistory(scope:"week",asOf:"2026-11-28",lastfmFrom:"2024-12-02",kind:"songs",sort:"plays",limit:10)["rows"] as! [[String:Any]]
precondition(periodRows.count == 2 && periodRows.first!["track_id"] as? String == "TR1")
let selectedPeriod=periodRows.first { $0["track_id"] as? String == "TR1" }!
precondition((selectedPeriod["bonusPlays"] as! NSNumber).doubleValue == 0.5)
precondition((selectedPeriod["effectivePlays"] as! NSNumber).doubleValue == (selectedPeriod["rawPlays"] as! NSNumber).doubleValue + 0.5)
let checkpoints=selectedPeriod["checkpoints"] as! [Any]
precondition(checkpoints.count == 6 && checkpoints.first is NSNull)
let finalCheckpoint=checkpoints.last as! [String:Any]
precondition(finalCheckpoint["date"] as? String == "2026-11-28")
precondition((finalCheckpoint["plays"] as! NSNumber).doubleValue == (finalCheckpoint["rawPlays"] as! NSNumber).doubleValue)
precondition((finalCheckpoint["bonusPlays"] as! NSNumber).doubleValue == 0.5)
precondition(store.localAllTime(asOf:"2026-11-28",lastfmFrom:"2024-12-02",mode:"at",limit:10).first!["track_id"] as? String == "TR1")
precondition(store.localArtistAllTime(asOf:"2026-11-28",lastfmFrom:"2024-12-02",limit:10).first!["artist"] as? String == "Artist")
precondition(store.localAlbumAllTime(asOf:"2026-11-28",lastfmFrom:"2024-12-02",limit:10).first!["album_artist"] as? String == "Artist")
let daily=store.localDaily(asOf:"2026-11-28")["days"] as! [[String:Any]]
let today=daily.first { $0["date"] as? String == "2026-11-28" }!
precondition((today["rawPlays"] as! NSNumber).doubleValue == 2)
precondition((today["bonusPlays"] as! NSNumber).doubleValue == 0.5)
precondition((today["effectivePlays"] as! NSNumber).doubleValue == 2.5)
let songDetail=store.localSongDetail(trackID:"TR1",asOf:"2026-11-28",lastfmFrom:"2024-12-02")!
let songAllTime=songDetail["allTime"] as! [String:Any]
precondition((songAllTime["effectivePlays"] as! NSNumber).doubleValue == (songAllTime["rawPlays"] as! NSNumber).doubleValue + 0.5)
let songMonth=(songDetail["months"] as! [[String:Any]]).first!
precondition((songMonth["bonusPlays"] as! NSNumber).doubleValue == 0.5)
let artistDetail=store.localArtistDetail(artist:"Artist",asOf:"2026-11-28",lastfmFrom:"2024-12-02")!
let artistMonth=(artistDetail["months"] as! [[String:Any]]).first!
precondition((artistMonth["effectivePlays"] as! NSNumber).doubleValue == (artistMonth["rawPlays"] as! NSNumber).doubleValue + 0.5)
precondition(((artistDetail["logged"] as! [String:Any])["effectivePlays"] as! NSNumber).doubleValue == 1.5)

let directJSON=#"{"intentId":"i-direct","createdAt":1795840000,"action":"play","trackId":"TR1","persistentId":"AAAA","source":{"kind":"song","id":"TR1","sourceIndex":0,"occurrenceKey":"song:TR1"}}"#
let fromHereJSON=#"{"intentId":"i-here","createdAt":1795840001,"action":"play-from-here","trackId":"TR1","persistentId":"AAAA","source":{"kind":"playlist","id":"PL","generation":"g","sourceIndex":2,"occurrenceKey":"PL:2:AAAA"}}"#
precondition(NativeBonusPlayIntent.decode(directJSON)?.createdAt == 1795840000)
precondition(NativeBonusPlayIntent.decode(fromHereJSON)?.source.sourceIndex == 2)
let decodedDirect=NativeBonusPlayIntent.decode(directJSON)!
precondition(decodedDirect.matches(persistentId:"AAAA",trackId:"TR1"))
precondition(!decodedDirect.matches(persistentId:"BBBB",trackId:"TR1"))

let first=NativeBonusPlayIntent(intentId:"i-zero",action:"play-from-here",trackId:"TR1",persistentId:"AAAA",source:.init(kind:"playlist",id:"PL",generation:"g",sourceIndex:0,occurrenceKey:"PL:0:AAAA"),createdAt:900)
precondition(!first.isEligible && !store.stageBonusIntent(first,device:"ios"))
let duplicateOccurrence=NativeBonusPlayIntent(intentId:"i1",action:"play-from-here",trackId:"TR1",persistentId:"AAAA",source:.init(kind:"playlist",id:"PL",generation:"g",sourceIndex:2,occurrenceKey:"PL:2:AAAA"),createdAt:901)
precondition(duplicateOccurrence.isEligible && store.stageBonusIntent(duplicateOccurrence,device:"ios"))
precondition(store.stageBonusIntent(duplicateOccurrence,device:"ios"))
let conflictingOccurrence=NativeBonusPlayIntent(intentId:"i1",action:"play-from-here",trackId:"TR1",persistentId:"AAAA",source:.init(kind:"playlist",id:"PL",generation:"g",sourceIndex:3,occurrenceKey:"PL:3:AAAA"),createdAt:901)
precondition(!store.stageBonusIntent(conflictingOccurrence,device:"ios"))
precondition(store.updateBonusIntent("i1",status:"accepted"))
precondition(store.save(CloudPlayEvent(eventId:"native-selected",persistentId:"AAAA",trackId:"TR1",title:"Selected",artist:"Artist",album:"Album",startedAt:1100,completedAt:1280,duration:180,device:"ios",intentId:"i1",intentOrdinal:0,startReason:"selected_play_from_here",sourcePosition:2)))
precondition(store.attachBonusIntent(intentID:"i1",eventID:"native-selected",playID:"native-selected"))
precondition(!store.attachBonusIntent(intentID:"i1",eventID:"native-tail",playID:"native-tail"))
let outbox=store.localBonusOutbox(limit:20)
precondition((outbox["intents"] as! [[String:Any]]).count == 1)
precondition(store.pendingBonusIntentEvents().map(\.eventId) == ["native-selected"])
precondition(store.acknowledgePlayIntents(Set(["i1"])) == 1)
precondition((store.localBonusOutbox(limit:20)["intents"] as! [[String:Any]]).isEmpty)
precondition(store.pendingBonusIntentEvents().isEmpty)

let command=store.enqueueBonusCommand(commandID:"cmd-123456789",type:"setting",entityKey:"daily_loyalty",payload:["rule_type":"daily_loyalty","enabled":1])
precondition(command["pending"] as? Bool == true)
let replay=store.enqueueBonusCommand(commandID:"cmd-123456789",type:"setting",entityKey:"daily_loyalty",payload:["rule_type":"daily_loyalty","enabled":1])
precondition(replay["pending"] as? Bool == true)
precondition(replay["replayed"] as? Bool == true)
let conflict=store.enqueueBonusCommand(commandID:"cmd-123456789",type:"setting",entityKey:"daily_loyalty",payload:["rule_type":"daily_loyalty","enabled":0])
precondition(conflict["error"] as? String == "command_conflict")
precondition((store.localBonusOutbox(limit:20)["commands"] as! [[String:Any]]).count == 1)

// Disabling a rule preserves its awarded audit history, but removes that
// rule's contribution from effective plays/duration immediately.
let disable=store.enqueueBonusCommand(commandID:"cmd-disable-intentional",type:"setting",entityKey:"intentional_start",payload:["rule_type":"intentional_start","enabled":0])
precondition(disable["pending"] as? Bool == true)
let disabledDetail=store.localBonusSong(trackID:"TR1",from:nil,to:nil)
let disabledRaw=disabledDetail["raw"] as! [String:Any]
let disabledAudit=disabledDetail["bonus"] as! [String:Any]
let disabledEffective=disabledDetail["effective"] as! [String:Any]
precondition(disabledAudit["milliPlays"] as? Int == 500 && disabledAudit["durationMs"] as? Int == 90000)
precondition(disabledEffective["milliPlays"] as? Int == disabledRaw["milliPlays"] as? Int)
precondition(disabledEffective["durationMs"] as? Int == disabledRaw["durationMs"] as? Int)

let revoke=store.enqueueBonusCommand(commandID:"cmd-revoke-bonus-1",type:"revoke",entityKey:"bonus:v1:intent:i1:play:native-raw:intentional_start",payload:["event_id":"bonus:v1:intent:i1:play:native-raw:intentional_start"])
precondition(revoke["pending"] as? Bool == true)
let pendingEvent=(store.localBonusSong(trackID:"TR1",from:nil,to:nil)["events"] as! [[String:Any]]).first!
precondition(pendingEvent["pendingRevoke"] as? Bool == true)
precondition(store.acknowledgeBonusOutbox(intentIDs:[],commandIDs:["cmd-revoke-bonus-1"],cursor:22)["ok"] as? Bool == true)
let ackBeforeDelta=(store.localBonusList(from:nil,to:nil,limit:10)["rows"] as! [[String:Any]]).first!
precondition(ackBeforeDelta["pendingRevoke"] as? Bool == true)

var revoked=bonus; revoked["revoked_at"]=1300; revoked["revoke_reason"]="user"
let staleDaily:[String:Any]=["rule_type":"daily_loyalty","enabled":0,"config_json":"{}","config_version":1,"updated_at":1000]
precondition(store.acknowledgeBonusOutbox(intentIDs:[],commandIDs:["cmd-123456789"],cursor:30)["ok"] as? Bool == true)
let delta:[String:Any]=["schemaVersion":2,"after":20,"next":22,"changes":[
  ["seq":21,"entity":"bonus_rule_settings","operation":"upsert","row":staleDaily],
  ["seq":22,"entity":"bonus_events","operation":"upsert","row":revoked],
]]
precondition(store.applyLocalDelta(delta)["ok"] as? Bool == true)
precondition((store.localBonusSettings()["settings"] as! [String:Bool])["daily_loyalty"] == true)
let after=store.localBonusSong(trackID:"TR1",from:nil,to:nil)["bonus"] as! [String:Any]
precondition(after["milliPlays"] as? Int == 0 && after["durationMs"] as? Int == 0)
let revokedEvent=(store.localBonusSong(trackID:"TR1",from:nil,to:nil)["events"] as! [[String:Any]]).first!
precondition(revokedEvent["revokedAt"] as? Int == 1300 && revokedEvent["pendingRevoke"] == nil)

// The audit event list stays bounded for UI safety, while aggregate totals
// must include every active event in the selected range.
var bulkChanges:[[String:Any]]=[]
for index in 0..<501 {
  let row:[String:Any]=[
    "event_id":"bonus-bulk-\(index)","rule_type":"daily_loyalty","epoch_id":"epoch-bulk",
    "award_key":"bulk-\(index)","track_id":"TR2","award_completed_at":2000+index,
    "award_local_date":"2026-11-28","bonus_milli_plays":500,"bonus_duration_ms":90000,
    "evidence_json":"{}","created_at":3000+index,"revoked_at":NSNull(),"revoke_reason":NSNull(),
  ]
  bulkChanges.append(["seq":23+index,"entity":"bonus_events","operation":"upsert","row":row])
}
let disabledRuleRow:[String:Any]=[
  "event_id":"bonus-disabled-rule","rule_type":"consecutive_replay","epoch_id":"epoch-disabled",
  "award_key":"disabled","track_id":"TR1","award_completed_at":3000,
  "award_local_date":"2026-11-28","bonus_milli_plays":250,"bonus_duration_ms":45000,
  "evidence_json":"{}","created_at":4000,"revoked_at":NSNull(),"revoke_reason":NSNull(),
]
bulkChanges.append(["seq":524,"entity":"bonus_events","operation":"upsert","row":disabledRuleRow])
let bulkDelta:[String:Any]=["schemaVersion":2,"after":22,"next":524,"changes":bulkChanges]
precondition(store.applyLocalDelta(bulkDelta)["ok"] as? Bool == true)
let bulkList=store.localBonusList(from:nil,to:nil,limit:500)
precondition((bulkList["rows"] as! [[String:Any]]).count == 500)
let bulkTotal=(bulkList["trackTotals"] as! [[String:Any]]).first { $0["trackId"] as? String == "TR2" }!
precondition((bulkTotal["bonusPlays"] as! NSNumber).doubleValue == 250.5)
precondition((bulkTotal["effectivePlays"] as! NSNumber).doubleValue == 250.5)
precondition(bulkTotal["bonusDurationMs"] as? Int == 45090000)
precondition(bulkTotal["effectiveDurationMs"] as? Int == 45090000)
precondition(bulkTotal["persistentId"] as? String == "BBBB")
precondition(bulkTotal["artist"] as? String == "Rival")
let disabledTotal=(bulkList["trackTotals"] as! [[String:Any]]).first { $0["trackId"] as? String == "TR1" }!
precondition((disabledTotal["bonusPlays"] as! NSNumber).doubleValue == 0.25)
precondition((disabledTotal["effectivePlays"] as! NSNumber).doubleValue == 0)
precondition(disabledTotal["bonusDurationMs"] as? Int == 45000 && disabledTotal["effectiveDurationMs"] as? Int == 0)
let status=store.status()
precondition(status["schemaVersion"] as? String == "2")
let caps=status["capabilities"] as! [String:Bool]
precondition(caps["localSyncSchema2"] == true && caps["bonusMilliPlays"] == true)
print("{\"schema\":2,\"effectiveMilli\":1500,\"intentOnce\":true,\"revoked\":true}")
`);
  const binary=join(temp,'native-bonus');
  execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',
    resolve('ios/App/App/PlaylistRosterStore.swift'),storeFile,harness,'-o',binary],{stdio:'pipe'});
  const result=JSON.parse(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:db}}).trim());
  assert.deepEqual(result,{schema:2,effectiveMilli:1500,intentOnce:true,revoked:true});
  assert.equal(execFileSync('sqlite3',[db,'PRAGMA quick_check'],{encoding:'utf8'}).trim(),'ok');
});

test('legacy /10 rating stays raw while bonus remains in effective totals',()=>{
  const temp=mkdtempSync(join(tmpdir(),'stats-native-rating-'));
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
let dream:[String:Any]=["id":"TR03152","apple_pid":"DREAM","title":"Dreamscape","artist":"In Flames","album_artist":"In Flames","album":"Subterranean","duration_s":225,"date_added":"2026-09-23","plays_to_12_2024":16,"no_rating":0]
let boundary:[String:Any]=["id":"TR-BOUNDARY","apple_pid":"BOUNDARY","title":"Bonus Boundary","artist":"Artist","album_artist":"Artist","album":"Album","duration_s":225,"date_added":"2026-09-23","plays_to_12_2024":9,"no_rating":0]
func award(_ event:String,_ track:String,_ milli:Int,_ duration:Int)->[String:Any] {[
  "event_id":event,"rule_type":"intentional_start","epoch_id":"epoch-1","award_key":event,
  "track_id":track,"award_completed_at":1000,"award_local_date":"2026-11-28",
  "bonus_milli_plays":milli,"bonus_duration_ms":duration,"evidence_json":"{}","created_at":1001,
  "revoked_at":NSNull(),"revoke_reason":NSNull(),
]}
let setting:[String:Any]=["rule_type":"intentional_start","enabled":1,"config_json":"{}","config_version":1,"updated_at":999]
let rows:[String:[[String:Any]]]=[
  "tracks":[dream,boundary],
  "bonus_events":[award("bonus-dream","TR03152",500,112500),award("bonus-boundary","TR-BOUNDARY",1000,225000)],
  "bonus_rule_settings":[setting],
]
let manifest:[String:Any]=["schemaVersion":2,"checksum":"rating-raw-v2","cursor":20,"lastfmFrom":"2024-12-02","tables":entities.map { ["entity":$0,"rows":rows[$0]?.count ?? 0] }]
precondition(store.beginLocalSnapshot(manifest)["ok"] as? Bool == true)
for entity in entities { precondition(store.stageLocalSnapshotPage(snapshotID:"rating-raw-v2",entity:entity,rows:rows[entity] ?? [])["ok"] as? Bool == true) }
precondition(store.finalizeLocalSnapshot(manifest)["ok"] as? Bool == true)

let dreamDetail=store.localSongDetail(trackID:"TR03152",asOf:"2026-11-28",lastfmFrom:"2024-12-02")!
let dreamRating=dreamDetail["rating"] as! [String:Any]
precondition((dreamRating["rating"] as! NSNumber).doubleValue == 1)
precondition((dreamRating["plays"] as! NSNumber).doubleValue == 16)
precondition(((dreamDetail["allTime"] as! [String:Any])["effectivePlays"] as! NSNumber).doubleValue == 16.5)
let boundaryDetail=store.localSongDetail(trackID:"TR-BOUNDARY",asOf:"2026-11-28",lastfmFrom:"2024-12-02")!
let boundaryRating=boundaryDetail["rating"] as! [String:Any]
precondition((boundaryRating["rating"] as! NSNumber).doubleValue == 0)
precondition(((boundaryDetail["allTime"] as! [String:Any])["effectivePlays"] as! NSNumber).doubleValue == 10)
print("{\"dreamRating\":1,\"dreamEffective\":16.5,\"boundaryRating\":0,\"boundaryEffective\":10}")
`);
  const binary=join(temp,'native-rating');
  execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',
    resolve('ios/App/App/PlaylistRosterStore.swift'),storeFile,harness,'-o',binary],{stdio:'pipe'});
  const result=JSON.parse(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:db}}).trim());
  assert.deepEqual(result,{dreamRating:1,dreamEffective:16.5,boundaryRating:0,boundaryEffective:10});
  assert.equal(execFileSync('sqlite3',[db,'PRAGMA quick_check'],{encoding:'utf8'}).trim(),'ok');
});

test('both native shells expose intent and bonus routes without tail inheritance',()=>{
  const ios=readFileSync('ios/App/App/LocalMusicServer.swift','utf8');
  const pebble=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
  const mac=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  for(const source of [ios,mac]){
    for(const token of ['bonusIntent','bonus-list','bonus-song','bonus-settings','bonus-setting-save','bonus-revoke','bonus-command-sync']) assert.match(source,new RegExp(token));
  }
  assert.match(mac,/case "\/native-play-outbox"/);
  assert.match(mac,/pendingBonusIntentEvents/);
  const bridge=readFileSync('src/lib/ios-bridge.ts','utf8');
  const sync=readFileSync('src/lib/native-play-sync.ts','utf8');
  assert.match(bridge,/loadNativeCompletedPlayOutbox[\s\S]*?!NATIVE_APP/);
  assert.match(sync,/IOS_APP \|\| MAC_APP[\s\S]*?acceptedStartIntentIds/);
  assert.match(pebble,/intentForCompletion\(item, queueIndex: queueIndex\)/);
  assert.match(pebble,/matchingIntent = activeBonusPlayIntent\(\)\.flatMap[\s\S]*?active\.intent\.matches\(persistentId: persistentId, trackId: resolvedTrackID\)/);
  assert.match(pebble,/private func bonusIntent\(matching inference:[\s\S]*?active\.intent\.matches\([\s\S]*?persistentId: inference\.sample\.persistentId,[\s\S]*?trackId: inference\.sample\.trackId[\s\S]*?abs\(inference\.startedAt - active\.intent\.createdAt\) <= 180/);
  assert.match(pebble,/active\.matches\(persistentId: observation\.persistentId, trackId: observation\.trackId\)/);
  assert.match(pebble,/selected_play_from_here/);
  assert.doesNotMatch(pebble,/queue_tail[^\n]*intentId/);
});

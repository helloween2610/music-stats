import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('compiled native session freezes denominator; outbox and mirrored audit retain one deduction',()=>{
 const temp=mkdtempSync(join(tmpdir(),'stats-sleep-'));
 let source=readFileSync('ios/App/App/CloudPlayStore.swift','utf8').replace(
 /    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
 '    private func databaseURL() -> URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!) }');
 source=source.replaceAll('UserDefaults.standard','UserDefaults(suiteName: "stats-sleep-fixture-'+temp.split('/').at(-1)+'")!');
 writeFileSync(join(temp,'CloudPlayStore.swift'),source);
 writeFileSync(join(temp,'main.swift'),String.raw`
import Foundation
let session=SleepListeningMode.configure(enabled:true,queueCount:3)!
precondition(session.creditMilli==300)
precondition(SleepListeningMode.configure(enabled:true,queueCount:1)==session)
precondition(SleepListeningMode.current()==session)
let now=Int(Date().timeIntervalSince1970)
precondition(SleepListeningMode.capture(completedAt:now)==session)
precondition(SleepListeningMode.capture(completedAt:session.activatedAt-1)==nil)
let store=CloudPlayStore.shared
let entities=["tracks","plays","aliases","rank_snapshots","board_periods","board","settings","notification_events","bonus_events","bonus_rule_settings"]
let track:[String:Any]=["id":"T","title":"Sleep","artist":"Artist","duration_s":240,"plays_to_12_2024":10,"date_added":"2026-12-07","no_rating":0]
let manifest:[String:Any]=["schemaVersion":2,"checksum":"sleep-fixture","cursor":1,"lastfmFrom":"2024-12-02","tables":entities.map{["entity":$0,"rows":$0=="tracks" ? 1:0]}]
precondition(store.beginLocalSnapshot(manifest)["ok"] as? Bool == true)
for e in entities {precondition(store.stageLocalSnapshotPage(snapshotID:"sleep-fixture",entity:e,rows:e=="tracks" ? [track]:[])["ok"] as? Bool == true)}
precondition(store.finalizeLocalSnapshot(manifest)["ok"] as? Bool == true)
let id="native-library:macos13-abcd:1796619600000"
let play=CloudPlayEvent(eventId:id,trackId:"T",title:"Sleep",artist:"Artist",startedAt:1796619360,completedAt:1796619600,duration:240,device:"mac",sleepContext:session)
precondition(store.saveMacNativeCompletion(play))
precondition(store.saveMacNativeCompletion(play))
precondition(store.pendingInferredNativeEvents().first?.sleepContext==session)
func assertRank(_ expected: Double = 10.3){
 let row=store.localAllTime(asOf:"2026-12-07",lastfmFrom:"2024-12-02",mode:"at",limit:10).first!
 precondition((row["plays"] as! NSNumber).doubleValue==11)
 precondition(abs((row["rankingPlays"] as! NSNumber).doubleValue-expected)<0.00001)
 let audit=store.localBonusSong(trackID:"T",from:nil,to:1796619601)
 precondition(abs((audit["sleepPlays"] as! NSNumber).doubleValue-(11-expected))<0.00001)
 precondition((audit["sleepEvents"] as! [[String:Any]]).count==1)
}
assertRank()
_ = SleepListeningMode.configure(enabled:false,queueCount:0)
precondition(SleepListeningMode.capture(completedAt:now)==nil)
assertRank()
let serverRow:[String:Any]=["id":7,"track_id":"T","title":"Sleep","artist":"Artist","source":"native","native_event_id":id,"native_device":"mac","played_at":1796619600,"completed_at":1796619600,"play_date":"2026-12-07"]
let ledger=String(data:try! JSONSerialization.data(withJSONObject:["sessionId":"sleep:test-session","queueCount":3,"creditMilli":300,"eventId":id]),encoding:.utf8)!
let changes:[[String:Any]]=[
 ["seq":2,"entity":"plays","key":"7","operation":"upsert","row":serverRow],
 ["seq":3,"entity":"settings","key":"sleep-play:v1:7","operation":"upsert","row":["key":"sleep-play:v1:7","value":ledger]]]
precondition(store.applyLocalDelta(["schemaVersion":2,"after":1,"next":3,"changes":changes])["ok"] as? Bool == true)
assertRank()
func setting(_ seq: Int, _ key: String, _ value: String) {
 let change:[String:Any]=["seq":seq,"entity":"settings","key":key,"operation":"upsert","row":["key":key,"value":value]]
 precondition(store.applyLocalDelta(["schemaVersion":2,"after":seq-1,"next":seq,"changes":[change]])["ok"] as? Bool == true)
}
setting(4,"sleep_enabled_v1","false")
precondition((store.localBonusSettings()["settings"] as! [String:Bool])["sleep"]==false)
assertRank(11)
setting(5,"sleep_enabled_v1","true")
assertRank()
let eventID="sleep-native:"+id
precondition(store.enqueueBonusCommand(commandID:"sleep-revoke-pending",type:"revoke",entityKey:eventID,payload:["event_id":eventID])["ok"] as? Bool == true)
let pending=store.localBonusSong(trackID:"T",from:nil,to:1796619601)["sleepEvents"] as! [[String:Any]]
precondition(pending.first?["pendingRevoke"] as? Bool == true)
let revoked=String(data:try! JSONSerialization.data(withJSONObject:["sessionId":"sleep:test-session","queueCount":3,"creditMilli":300,"eventId":id,"revokedAt":"2026-12-07T13:00:00Z","revokeReason":"manual_revoke"]),encoding:.utf8)!
setting(6,"sleep-play:v1:7",revoked)
assertRank(11)
let history=store.localBonusSong(trackID:"T",from:nil,to:1796619601)["sleepEvents"] as! [[String:Any]]
precondition(history.first?["revokedAt"] as? String == "2026-12-07T13:00:00Z")
setting(7,"sleep_enabled_v1","false")
setting(8,"sleep_enabled_v1","true")
assertRank(11)
print("ok")
`);
 const binary=join(temp,'audit');
 execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',resolve('ios/App/App/PlaylistRosterStore.swift'),join(temp,'CloudPlayStore.swift'),join(temp,'main.swift'),'-o',binary],{stdio:'pipe'});
 assert.equal(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:join(temp,'store.sqlite3')}}).trim(),'ok');
});

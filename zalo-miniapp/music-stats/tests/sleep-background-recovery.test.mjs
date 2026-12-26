import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('sleep background recovery uses frozen members, chronological N, rollback and durable retry',()=>{
 const temp=mkdtempSync(join(tmpdir(),'stats-sleep-'));
 let source=readFileSync('ios/App/App/CloudPlayStore.swift','utf8').replace(
 /    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
 '    private func databaseURL() -> URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!) }');
 source=source.replaceAll('UserDefaults.standard','UserDefaults(suiteName: "stats-sleep-fixture-'+temp.split('/').at(-1)+'")!');
 writeFileSync(join(temp,'CloudPlayStore.swift'),source);
 writeFileSync(join(temp,'main.swift'),String.raw`
import Foundation
import SQLite3
let store=CloudPlayStore.shared
let now=Int(Date().timeIntervalSince1970)
let context=SleepListeningMode.configure(enabled:true,queueCount:4,persistentIDs:["AA","BB","CC","DD"])!
// Backdate only the isolated fixture, never production preferences.
let old=SleepListeningContext(sessionId:context.sessionId,queueCount:4,activatedAt:now-3600)
UserDefaults(suiteName: "stats-sleep-fixture-${temp.split('/').at(-1)}")!.set(old.json,forKey:"stats.sleep-listening.session.v1")
let archive=UserDefaults(suiteName: "stats-sleep-fixture-${temp.split('/').at(-1)}")!.data(forKey:"stats.sleep-listening.recovery.v1")!
var objects=try! JSONSerialization.jsonObject(with:archive) as! [[String:Any]]
objects[0]["context"]=["sessionId":old.sessionId,"queueCount":4,"activatedAt":old.activatedAt]
UserDefaults(suiteName: "stats-sleep-fixture-${temp.split('/').at(-1)}")!.set(try! JSONSerialization.data(withJSONObject:objects),forKey:"stats.sleep-listening.recovery.v1")
func sample(_ pid:String,_ count:Int,_ at:Int)->NativeLibraryPlaySample {
 NativeLibraryPlaySample(persistentId:pid,playCount:count,lastPlayedAt:Double(at),trackId:nil,title:pid,artist:"Fixture",album:"Fixture",duration:240,observedStartedAt:nil)
}
func reconcile(_ rows:[NativeLibraryPlaySample],device:String="ios")->NativeLibraryPlayBaselineResult {
 var value:NativeLibraryPlayBaselineResult?
 store.reconcileNativePlayBaselines(rows,device:device){value=$0}
 while value==nil {RunLoop.current.run(until:Date().addingTimeInterval(0.01))}
 return value!
}
let ids=["AA","BB","CC","DD","EE","FF"]
precondition(reconcile(ids.map{sample($0,1,now-7200)}).seeded)
// Failure leaves both event and sleep progress unconsumed.
var db:OpaquePointer?
precondition(sqlite3_open(ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"],&db)==SQLITE_OK)
precondition(sqlite3_exec(db,"CREATE TRIGGER fail_sleep BEFORE INSERT ON play_events BEGIN SELECT RAISE(ABORT,'fixture'); END",nil,nil,nil)==SQLITE_OK)
precondition(reconcile([sample("AA",2,now-3000)]).events.isEmpty)
precondition(SleepListeningMode.current()==old)
precondition(sqlite3_exec(db,"DROP TRIGGER fail_sleep",nil,nil,nil)==SQLITE_OK)
sqlite3_close(db)
// Two foreground-hidden songs, plus an unrelated song, arrive unordered.
let recovered=reconcile([sample("BB",2,now-2400),sample("EE",2,now-2600),sample("AA",2,now-3000)])
precondition(recovered.sleepContexts.count==2)
let pending=store.pendingInferredNativeEvents()
precondition(pending.filter{$0.sleepContext==old}.count==2)
precondition(pending.first{$0.title=="EE"}!.sleepContext==nil)
precondition(SleepListeningMode.current()==nil)
precondition(reconcile([sample("AA",2,now-3000),sample("BB",2,now-2400)]).events.isEmpty)
// Repeated AP counter jump is not safely attributable, nor another device.
precondition(reconcile([sample("CC",4,now-1800)]).sleepContexts.isEmpty)
precondition(reconcile([sample("DD",2,now-1200)],device:"mac").sleepContexts.isEmpty)
// Explicit stop retains evidence for completions that happened before it.
_ = SleepListeningMode.configure(enabled:false,queueCount:0)
precondition(SleepListeningMode.current()==nil)
let last=reconcile([sample("DD",3,now-200),sample("CC",5,now-600)])
precondition(last.sleepContexts.count==2)
precondition(store.pendingInferredNativeEvents().filter{$0.sleepContext==old}.count==4)
precondition(SleepListeningMode.current()==nil)
// Session's N completions are exhausted, no further inferred sleep credits.
precondition(reconcile([sample("AA",3,now-50)]).sleepContexts.isEmpty)
let fresh=SleepListeningMode.configure(enabled:true,queueCount:1)!
SleepListeningMode.finishRecovery([old])
precondition(SleepListeningMode.current()==fresh)
SleepListeningMode.finishRecovery([])
precondition(SleepListeningMode.current()==fresh)
precondition(SleepListeningMode.recoveryContexts([.init(eventID:"legacy",persistentID:"AA",completedAt:now)]).isEmpty)
_ = SleepListeningMode.configure(enabled:false,queueCount:0)
print("ok")
`);
 const binary=join(temp,'audit');
 execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',resolve('ios/App/App/PlaylistRosterStore.swift'),join(temp,'CloudPlayStore.swift'),join(temp,'main.swift'),'-o',binary],{stdio:'pipe'});
 assert.equal(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:join(temp,'store.sqlite3')}}).trim(),'ok');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('recovered plays retain durable export receipts and repair legacy orphan shadows only after ACK and mirror',()=>{
 const temp=mkdtempSync(join(tmpdir(),'stats-recovered-export-')),db=join(temp,'test.sqlite3');
 const original=readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
 const isolated=original.replace(/    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
 '    private func databaseURL() -> URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!) }');
 assert.notEqual(isolated,original);
 writeFileSync(join(temp,'CloudPlayStore.swift'),isolated);
 writeFileSync(join(temp,'main.swift'),String.raw`
import Foundation
let store=CloudPlayStore.shared
func sql(_ text:String)->String {
 let p=Process();p.executableURL=URL(fileURLWithPath:"/usr/bin/sqlite3")
 p.arguments=[ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!,text]
 let out=Pipe();p.standardOutput=out;try! p.run();p.waitUntilExit();precondition(p.terminationStatus==0)
 return String(data:out.fileHandleForReading.readDataToEndOfFile(),encoding:.utf8)!.trimmingCharacters(in:.whitespacesAndNewlines)
}
let orphan="apple-music:0000000000c28f53:1797004311909:c:1:1796953046655"
let next="apple-music:0000000000c28f53:1797004613000:c:1:1797004311909"
func event(_ id:String,_ end:Int)->CloudPlayEvent {
 CloudPlayEvent(eventId:id,persistentId:"0000000000C28F53",trackId:"TR03264",title:"In Remembrance",artist:"Xandria",album:"Fire & Ashes",startedAt:end-301,completedAt:end,duration:301,device:"ios")
}
precondition(store.save(event(orphan,1797004312)))
precondition(sql("SELECT count(*) FROM native_play_export WHERE event_id='\(orphan)'")=="1")
// Reproduce the exact old iPhone state: local play + server twin, no receipt.
_ = sql("DELETE FROM native_play_export; INSERT INTO plays(play_id,server_id,track_id,title,artist,album,played_at,completed_at,duration,modified_at,server_managed) VALUES('canonical',17737,'TR03264','In Remembrance','Xandria','Fire & Ashes',1797004311,1797004311,301,1,1); INSERT OR REPLACE INTO local_sync_state(key,value) VALUES('cursor','10');")
precondition(store.save(event(next,1797004613)))
let pending=store.pendingInferredNativeEvents().map{$0.eventId}
precondition(Set(pending)==Set([orphan,next]))
precondition(store.pendingInferredNativeEvents().count==2)
precondition(store.reconcileAcknowledgedNativeExports(manifestCursor:10)["pruned"] as? Int == 0)
precondition(store.acknowledgeInferredNativeEvents([orphan])==1)
precondition(store.reconcileAcknowledgedNativeExports(manifestCursor:11)["ready"] as? Bool == false)
precondition(store.reconcileAcknowledgedNativeExports(manifestCursor:10)["pruned"] as? Int == 1)
precondition(sql("SELECT count(*) FROM plays WHERE deleted_at IS NULL")=="2")
precondition(sql("SELECT count(*) FROM plays WHERE server_id=17737 AND deleted_at IS NULL")=="1")
precondition(store.pendingInferredNativeEvents().map{$0.eventId}==[next])
precondition(store.reconcileAcknowledgedNativeExports(manifestCursor:10)["pruned"] as? Int == 0)
// A restart/JS staging retry must never revive an acknowledged shadow.
// Event constructors give the retry a fresh modifiedAt, so timestamp ordering
// alone cannot protect this exact authoritative tombstone.
let tombstone = sql("SELECT deleted_at FROM plays WHERE play_id='\(orphan)'")
precondition(store.save(event(orphan,1797004312)))
store.importEvents([event(orphan,1797004312)])
precondition(sql("SELECT deleted_at FROM plays WHERE play_id='\(orphan)'")==tombstone)
precondition(sql("SELECT count(*) FROM play_events WHERE event_id='\(orphan)' AND deleted_at IS NULL")=="0")
precondition(sql("SELECT count(*) FROM play_observations WHERE play_id='\(orphan)' AND deleted_at IS NULL")=="0")
precondition(store.pendingInferredNativeEvents().map{$0.eventId}==[next])
precondition(sql("SELECT count(*) FROM plays WHERE server_id=17737 AND deleted_at IS NULL")=="1")
// Failed receipt insertion must roll back the play as well.
_ = sql("CREATE TRIGGER reject_export BEFORE INSERT ON native_play_export WHEN NEW.event_id='apple-music:fail' BEGIN SELECT RAISE(ABORT,'test receipt failure'); END;")
precondition(!store.save(event("apple-music:fail",1797005000)))
precondition(sql("SELECT count(*) FROM plays WHERE play_id='apple-music:fail'")=="0")
precondition(sql("PRAGMA quick_check")=="ok")
print("ok")
`);
 const binary=join(temp,'test');
 execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',resolve('ios/App/App/PlaylistRosterStore.swift'),join(temp,'CloudPlayStore.swift'),join(temp,'main.swift'),'-o',binary],{stdio:'pipe'});
 assert.equal(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:db}}).trim(),'ok');
});

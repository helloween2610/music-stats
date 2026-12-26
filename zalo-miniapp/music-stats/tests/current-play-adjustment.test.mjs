import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('current play estimate uses enabled rules without writing play or bonus records',()=>{
 const temp=mkdtempSync(join(tmpdir(),'stats-adjustment-'));
 let source=readFileSync('ios/App/App/CloudPlayStore.swift','utf8').replace(
 /    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
 '    private func databaseURL() -> URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!) }');
 source=source.replaceAll('UserDefaults.standard','UserDefaults(suiteName: "stats-adjustment-fixture-'+temp.split('/').at(-1)+'")!');
 writeFileSync(join(temp,'CloudPlayStore.swift'),source);
 writeFileSync(join(temp,'main.swift'),String.raw`
import Foundation
import SQLite3
let store=CloudPlayStore.shared
_ = store.localBonusSettings()
var db:OpaquePointer?
precondition(sqlite3_open(ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!, &db)==SQLITE_OK)
func sql(_ text:String) { precondition(sqlite3_exec(db,text,nil,nil,nil)==SQLITE_OK, String(cString:sqlite3_errmsg(db))) }
sql("INSERT INTO tracks(id,title,artist,date_added) VALUES('T','Song','Artist','2020-01-01')")
let now=1797300000
func estimate(_ intentional:Bool=false,_ sleep:SleepListeningContext?=nil)->Int { store.currentPlayAdjustment(trackID:"T",intentional:intentional,startedAt:now,expectedEnd:now+240,sleep:sleep) }
precondition(estimate(true)==0)
sql("INSERT OR REPLACE INTO bonus_rule_settings VALUES('intentional_start',1,'{}',1,1),('consecutive_replay',1,'{}',1,1)")
precondition(estimate(true)==500)
func play(_ id:String,_ track:String,_ at:Int) {sql("INSERT INTO plays(play_id,title,artist,track_id,played_at,completed_at,modified_at) VALUES('\(id)','Song','Artist','\(track)',\(at),\(at),1)")}
play("a","T",now-1000)
precondition(estimate()==300)
play("b","T",now-700)
precondition(estimate()==200)
play("c","T",now-400)
precondition(estimate()==100)
play("d","Other",now-100)
precondition(estimate()==0)
precondition(estimate(true,SleepListeningContext(sessionId:"sleep:test",queueCount:3,activatedAt:now-20)) == -700)
sql("INSERT INTO settings(key,value) VALUES('sleep_enabled_v1','false')")
precondition(estimate(true,SleepListeningContext(sessionId:"sleep:test",queueCount:3,activatedAt:now-20)) == 0)
var statement:OpaquePointer?
precondition(sqlite3_prepare_v2(db,"SELECT (SELECT COUNT(*) FROM plays),(SELECT COUNT(*) FROM bonus_events)",-1,&statement,nil)==SQLITE_OK)
precondition(sqlite3_step(statement)==SQLITE_ROW && sqlite3_column_int(statement,0)==4 && sqlite3_column_int(statement,1)==0)
sqlite3_finalize(statement);sqlite3_close(db)
print("ok")
`);
 const binary=join(temp,'audit');
 execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',resolve('ios/App/App/PlaylistRosterStore.swift'),join(temp,'CloudPlayStore.swift'),join(temp,'main.swift'),'-o',binary],{stdio:'pipe'});
 assert.equal(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:join(temp,'store.sqlite3')}}).trim(),'ok');
});

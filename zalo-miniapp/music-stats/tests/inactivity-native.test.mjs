import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('compiled native ranking and audit share monthly deductions, with durable synced revocation',()=>{
  execFileSync('node',['scripts/generate-inactivity-swift.mjs','--check']);
  const temp=mkdtempSync(join(tmpdir(),'stats-inactivity-'));
  const db=join(temp,'store.sqlite3');
  const source=readFileSync('ios/App/App/CloudPlayStore.swift','utf8').replace(
    /    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
    '    private func databaseURL() -> URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!) }');
  writeFileSync(join(temp,'CloudPlayStore.swift'),source);
  writeFileSync(join(temp,'main.swift'),String.raw`
import Foundation
let store=CloudPlayStore.shared
let entities=["tracks","plays","aliases","rank_snapshots","board_periods","board","settings","notification_events","bonus_events","bonus_rule_settings"]
let track:[String:Any]=["id":"T","title":"Test","artist":"Artist","duration_s":240,"plays_to_12_2024":95,"date_added":"2020-01-01","no_rating":0]
let manifest:[String:Any]=["schemaVersion":2,"checksum":"inactivity-fixture","cursor":1,"lastfmFrom":"2024-12-02","tables":entities.map{["entity":$0,"rows":$0=="tracks" ? 1:0]}]
precondition(store.beginLocalSnapshot(manifest)["ok"] as? Bool == true)
for e in entities { precondition(store.stageLocalSnapshotPage(snapshotID:"inactivity-fixture",entity:e,rows:e=="tracks" ? [track]:[])["ok"] as? Bool == true) }
precondition(store.finalizeLocalSnapshot(manifest)["ok"] as? Bool == true)
func chart()->[String:Any]{store.localAllTime(asOf:"2026-12-07",lastfmFrom:"2024-12-02",mode:"at",limit:10).first!}
let before=chart()
precondition((before["plays"] as! NSNumber).doubleValue==95)
precondition((before["inactivityPlays"] as! NSNumber).doubleValue==3)
precondition((before["rankingPlays"] as! NSNumber).doubleValue==92)
let audit=store.localBonusSong(trackID:"T",from:nil,to:1796662800)
precondition((audit["inactivityPlays"] as! NSNumber).doubleValue==3)
precondition((audit["deductionEvents"] as! [[String:Any]]).count==6)
let value="{\"revokedAt\":\"2026-12-07T00:00:00Z\",\"amountMilli\":500,\"reason\":\"manual_revoke\"}"
let change:[String:Any]=["seq":2,"entity":"settings","key":"inactivity:v1:T:2026-07-01","operation":"upsert","row":["key":"inactivity:v1:T:2026-07-01","value":value]]
let result=store.applyLocalDelta(["schemaVersion":2,"after":1,"next":2,"changes":[change]])
precondition(result["ok"] as? Bool == true)
let after=chart()
precondition((after["rankingPlays"] as! NSNumber).doubleValue==92.5)
precondition((after["plays"] as! NSNumber).doubleValue==95)
let toggle:[String:Any]=["seq":3,"entity":"settings","key":"inactivity_enabled_v1","operation":"upsert","row":["key":"inactivity_enabled_v1","value":"false"]]
precondition(store.applyLocalDelta(["schemaVersion":2,"after":2,"next":3,"changes":[toggle]])["ok"] as? Bool == true)
precondition((chart()["rankingPlays"] as! NSNumber).doubleValue==95)
let off=store.localBonusSong(trackID:"T",from:nil,to:1796662800)
precondition((off["inactivityPlays"] as! NSNumber).doubleValue==0)
precondition((off["inactivityDurationMs"] as! NSNumber).doubleValue==0)
precondition((off["deductionEvents"] as! [[String:Any]]).count==6)
precondition((store.localBonusSettings()["settings"] as! [String:Bool])["inactivity"]==false)
precondition(store.enqueueBonusCommand(commandID:"test-toggle",type:"setting",entityKey:"inactivity",payload:["rule_type":"inactivity","enabled":true])["ok"] as? Bool == true)
precondition((chart()["rankingPlays"] as! NSNumber).doubleValue==92.5)
precondition((store.localBonusSettings()["settings"] as! [String:Bool])["inactivity"]==true)
print("ok")
`);
  const binary=join(temp,'audit');
  execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',resolve('ios/App/App/PlaylistRosterStore.swift'),join(temp,'CloudPlayStore.swift'),join(temp,'main.swift'),'-o',binary],{stdio:'pipe'});
  assert.equal(execFileSync(binary,{encoding:'utf8',env:{...process.env,MUSIC_STATS_TEST_DB:db}}).trim(),'ok');
});

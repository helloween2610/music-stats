import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('native diagnostics coalesce bursts, retain bounded newest health and preserve urgent errors',()=>{
 const folder=mkdtempSync(join(tmpdir(),'stats-diag-'));
 const src=readFileSync('ios/App/App/AppBridgeViewController.swift','utf8');
 const cls=src.slice(src.indexOf('final class StatsPlayerDiagnostics'),src.indexOf('// Aggregated transport'));
 const code='import Foundation\n'+cls.replaceAll('FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first',`Optional(URL(fileURLWithPath: ${JSON.stringify(folder)}))`)+`\nfor i in 0..<400 { StatsPlayerDiagnostics.shared.record("ui-health", ["index":i]) }\nThread.sleep(forTimeInterval:3)\nlet url=URL(fileURLWithPath:${JSON.stringify(folder)}).appendingPathComponent("player-health.json")\nlet rows=try! JSONSerialization.jsonObject(with:Data(contentsOf:url)) as! [[String:Any]]\nprecondition(rows.count==60)\nprecondition((rows.last!["detail"] as! [String:Any])["index"] as! Int==399)\nStatsPlayerDiagnostics.shared.record("webcontent-terminated", ["test":true])\nThread.sleep(forTimeInterval:0.2)\nlet errors=try! Data(contentsOf:URL(fileURLWithPath:${JSON.stringify(folder)}).appendingPathComponent("player-diagnostics.json"))\nprecondition(String(data:errors,encoding:.utf8)!.contains("webcontent-terminated"))\nprint("PASS")`;
 writeFileSync(join(folder,'test.swift'),code);
 execFileSync('swiftc',[join(folder,'test.swift'),'-o',join(folder,'test')]);
 assert.match(execFileSync(join(folder,'test'),{encoding:'utf8'}),/PASS/);
});

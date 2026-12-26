import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('oldest first puts unplayed before dated rows, preserves ties/duplicates and caps ordered prefix',()=>{
 const source=readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
 const helper=source.slice(source.indexOf('enum QueueLastPlayedOrder'),source.indexOf('enum RandomCollectionStart'));
 const dir=mkdtempSync(join(tmpdir(),'queue-oldest-'));
 writeFileSync(join(dir,'main.swift'),`import Foundation
${helper}
struct Song { let id:Int; let date:Date?; let seconds:Double }
let rows=[Song(id:1,date:Date(timeIntervalSince1970:300),seconds:120),Song(id:2,date:nil,seconds:120),Song(id:3,date:Date(timeIntervalSince1970:100),seconds:120),Song(id:4,date:nil,seconds:120),Song(id:3,date:Date(timeIntervalSince1970:100),seconds:120)]
let ordered=QueueLastPlayedOrder.oldestFirst(rows){$0.date}
precondition(ordered.map{$0.id} == [2,4,3,3,1])
let limited=try QueueDurationLimit.select(ordered,minutes:6){$0.seconds}
precondition(limited.map{$0.id} == [2,4,3])
precondition(QueueLastPlayedOrder.oldestFirst([Song]()){$0.date}.isEmpty)
print("ok")
`);
 execFileSync('xcrun',['swiftc',join(dir,'main.swift'),'-o',join(dir,'test')]);
 assert.equal(execFileSync(join(dir,'test'),{encoding:'utf8'}).trim(),'ok');
});

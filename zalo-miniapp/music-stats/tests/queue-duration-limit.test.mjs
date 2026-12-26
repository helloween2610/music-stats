import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('duration cap preserves selected occurrence, exact boundary, duplicates and no-limit behavior',()=>{
 const source=readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
 const helper=source.slice(source.indexOf('enum QueueDurationLimit'),source.indexOf('enum RandomCollectionStart'));
 const dir=mkdtempSync(join(tmpdir(),'queue-duration-'));
 writeFileSync(join(dir,'main.swift'),`import Foundation
${helper}
struct Song { let id:Int; let seconds:Double }
let rows=[Song(id:1,seconds:120),Song(id:2,seconds:180),Song(id:1,seconds:120),Song(id:3,seconds:30)]
func select(_ limit:Double?,_ shuffle:Bool=false) throws -> [Song] { try QueueDurationLimit.select(rows,minutes:limit,shuffle:shuffle){$0.seconds} }
let unlimited=try select(nil); precondition(unlimited.map{$0.id} == [1,2,1,3])
let exact=try select(5); precondition(exact.map{$0.id} == [1,2])
let duplicates=try select(7); precondition(duplicates.map{$0.id} == [1,2,1])
let prefix=try select(4); precondition(prefix.map{$0.id} == [1])
for _ in 0..<100 {
 let result=try select(6,true)
 precondition(result.first!.id == 1 && result.reduce(0){$0+$1.seconds}<=360)
}
for limit in [0.0,1,Double.nan,Double.infinity,1441,2.5] {
 do { _=try select(limit); preconditionFailure("accepted invalid cap") } catch {}
}
do { _=try QueueDurationLimit.select([Song(id:1,seconds:0)],minutes:5){$0.seconds}; preconditionFailure("unknown duration") } catch {}
print("ok")
`);
 execFileSync('xcrun',['swiftc',join(dir,'main.swift'),'-o',join(dir,'test')]);
 assert.equal(execFileSync(join(dir,'test'),{encoding:'utf8'}).trim(),'ok');
});

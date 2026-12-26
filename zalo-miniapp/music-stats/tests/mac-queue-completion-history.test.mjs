import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('durable queue history includes catalog completions, deduplicates retries and bounds memory',()=>{
 const source=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
 const helper=source.slice(source.indexOf('final class MacQueueCompletionHistory'),source.indexOf('private final class MusicController'));
 const dir=mkdtempSync(join(tmpdir(),'queue-history-'));
 try {
 writeFileSync(join(dir,'main.swift'),`import Foundation\n${helper}\n
let history = MacQueueCompletionHistory()
let row: [String:Any] = ["id":"catalog", "title":"Stardust", "inLibrary":false]
history.append(eventID:"one",row:row)
history.append(eventID:"one",row:row)
precondition(history.snapshot().count == 1)
precondition(history.snapshot()[0]["inLibrary"] as? Bool == false)
history.append(eventID:"repeat",row:row)
precondition(history.snapshot().count == 2)
for i in 0..<40 { history.append(eventID:"event-\\(i)",row:["id":"\\(i)"]) }
precondition(history.snapshot().count == 30)
precondition(history.snapshot()[0]["id"] as? String == "10")
history.reset()
precondition(history.snapshot().isEmpty)
let suite = "queue-history-test-" + UUID().uuidString
let defaults = UserDefaults(suiteName: suite)!
defer { defaults.removePersistentDomain(forName: suite) }
let session = MacQueueCompletionHistory(defaults: defaults)
for i in 0..<6 { session.append(eventID:"session-\\(i)", row:["id":"song-\\(i)"]) }
let resumed = MacQueueCompletionHistory(defaults: defaults)
precondition(resumed.snapshot().count == 6)
resumed.append(eventID:"session-5", row:["id":"song-5"])
precondition(resumed.snapshot().count == 6)
resumed.reset()
precondition(MacQueueCompletionHistory(defaults: defaults).snapshot().isEmpty)
print("PASS")`);
 execFileSync('swiftc',[join(dir,'main.swift'),'-o',join(dir,'check')]);
 assert.match(execFileSync(join(dir,'check'),{encoding:'utf8'}),/PASS/);
 assert.match(source,/guard CloudPlayStore.shared.saveMacNativeCompletion\(event\) else \{ return false \}\s*queueCompletionHistory.append/);
 assert.doesNotMatch(source,/wasManagedQueueItem && completedManagedItem/);
 assert.equal((source.match(/startsNewSession: false/g)||[]).length,2);
 const recovery=source.slice(source.indexOf('private func alignManagedQueueWithCurrentTrack'),source.indexOf('private func playManagedItem'));
 assert.doesNotMatch(recovery,/queueCompletionHistory.reset/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

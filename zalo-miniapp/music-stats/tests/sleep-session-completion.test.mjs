import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

test('sleep session ends after N distinct durable completions and preserves final credit',()=>{
 const folder=mkdtempSync(join(tmpdir(),'stats-sleep-count-'));
 try {
  const source=readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
  const helpers=source.slice(source.indexOf('struct SleepListeningContext:'),source.indexOf('struct CloudPlayEvent:'));
  const suite='stats-sleep-count-'+folder.split('/').at(-1);
  writeFileSync(join(folder,'main.swift'),`import Foundation\n${helpers}\n
let defaults = UserDefaults(suiteName: "${suite}")!
defer { defaults.removePersistentDomain(forName: "${suite}") }
let now = Int(Date().timeIntervalSince1970)
let session = SleepListeningMode.configure(enabled:true,queueCount:2)!
SleepListeningMode.completed(eventID:"ignored",context:nil)
precondition(SleepListeningMode.current()==session)
SleepListeningMode.completed(eventID:"one",context:session)
SleepListeningMode.completed(eventID:"one",context:session)
precondition(SleepListeningMode.configure(enabled:true,queueCount:99)==session)
let final = SleepListeningMode.capture(completedAt:now)!
precondition(final.queueCount==2 && final.creditMilli==500)
SleepListeningMode.completed(eventID:"two",context:final)
precondition(SleepListeningMode.current()==nil)
precondition(SleepListeningMode.response()["enabled"] as? Bool == false)
let next=SleepListeningMode.configure(enabled:true,queueCount:1)!
SleepListeningMode.completed(eventID:"old",context:session)
precondition(SleepListeningMode.current()==next)
SleepListeningMode.completed(eventID:"new",context:next)
precondition(SleepListeningMode.current()==nil)
print("PASS")
`.replaceAll('UserDefaults.standard',`UserDefaults(suiteName: "${suite}")!`));
  execFileSync('swiftc',[join(folder,'main.swift'),'-o',join(folder,'check')]);
  assert.match(execFileSync(join(folder,'check'),{encoding:'utf8'}),/PASS/);
 } finally {rmSync(folder,{recursive:true,force:true});}
});

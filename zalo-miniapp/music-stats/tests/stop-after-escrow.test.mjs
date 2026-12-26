import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('native queue escrow survives restart with duplicate occurrences and interrupted preparation intact',()=>{
 const src=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
 const model=src.slice(src.indexOf('private struct StopAfterQueue:'),src.indexOf('@MainActor\nfinal class PebbleMusicBridge'));
 const dir=mkdtempSync(join(tmpdir(),'stats-stop-after-'));
 try{
  const path=join(dir,'test.swift');
  writeFileSync(path,`import Foundation\n${model}\n
let file=URL(fileURLWithPath:CommandLine.arguments[1])
let ids=["0000000000000001","ABCDEF0123456789","0000000000000001"]
private let original=StopAfterQueue(ids:ids,index:1,title:"Queue",preserved:[false,true,false],completed:[true,false,false],elapsed:42.5,preparing:true)
try JSONEncoder().encode(original).write(to:file,options:.atomic)
private let restored=try JSONDecoder().decode(StopAfterQueue.self,from:Data(contentsOf:file))
precondition(restored.ids==ids && restored.index==1 && restored.elapsed==42.5 && restored.preparing)
precondition(restored.preserved==original.preserved && restored.completed==original.completed)
precondition(restored.shuffle == nil)
private var armed=restored;armed.preparing=false;armed.shuffle=true
try JSONEncoder().encode(armed).write(to:file,options:.atomic)
private let final=try JSONDecoder().decode(StopAfterQueue.self,from:Data(contentsOf:file))
precondition(final.ids==ids && !final.preparing && final.shuffle == true)
// Old installed escrow files omit the new key and must remain recoverable.
private var legacy=try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as! [String:Any]
legacy.removeValue(forKey:"shuffle")
private let old=try JSONDecoder().decode(StopAfterQueue.self,from:JSONSerialization.data(withJSONObject:legacy))
precondition(old.shuffle == nil && old.ids == ids)
print("PASS durable escrow")`);
  const binary=join(dir,'test');execFileSync('swiftc',[path,'-o',binary]);
  assert.match(execFileSync(binary,[join(dir,'escrow.json')],{encoding:'utf8'}),/PASS durable escrow/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('completion consumes stop mode even at the final queue occurrence, without resuming playback',()=>{
 const src=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
 const start=src.indexOf('// Completion tracking runs first.');
 const end=src.indexOf('let displayItem =',start);
 const completion=src.slice(start,end);
 assert.match(completion,/if heldSongEnded,/);
 assert.doesNotMatch(completion,/held\.index\s*\+\s*1\s*<\s*held\.ids\.count/);
 assert.match(completion,/restoreStopAfter\(advance: true, play: false\)\) == true/);
 assert.match(completion,/set\("all", forKey: "statsRepeatChoice"\)/);
 const restore=src.slice(src.indexOf('private func restoreStopAfter('),src.indexOf('func controlWithHeldQueue('));
 assert.match(restore,/player\.repeatMode = \.none/);
 assert.match(restore,/try saveStopAfter\(nil\)/);
 assert.match(restore,/play \? player\.play\(\) : player\.pause\(\)/);
});

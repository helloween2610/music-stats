import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const source=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
test('Mac repeat selection persists while off; stop is scoped and consumed without starting playback',()=>{
 const model=source.slice(source.indexOf('private struct MacRepeatSelection:'),source.indexOf('private final class MusicController'));
 const dir=mkdtempSync(join(tmpdir(),'stats-mac-repeat-'));
 try{
  const file=join(dir,'test.swift');
  writeFileSync(file,`import Foundation\n${model}\n
private var state = MacRepeatSelection()
state.choose("one", enabled:false,currentID:"A")
precondition(state.mode == "one" && !state.enabled)
state = try JSONDecoder().decode(MacRepeatSelection.self,from:JSONEncoder().encode(state))
precondition(state.mode == "one" && !state.enabled)
state.choose("stop-after-current",enabled:true,currentID:"A")
state.observe(currentID:"A",stopped:false)
precondition(state.isStopEnabled && !state.onceApplied) // paused: defer native play
state.onceApplied = true
state.observe(currentID:"A",stopped:false)
precondition(state.isStopEnabled) // manual pause does not consume
state.observe(currentID:nil,stopped:true)
precondition(state.mode == "all" && !state.enabled && state.clearOncePending)
state.choose("stop-after-current",enabled:true,currentID:"B")
state.onceApplied = true
state.observe(currentID:"C",stopped:false)
precondition(!state.enabled && state.clearOncePending) // no stop applied to unrelated track
state.choose("stop-after-current",enabled:true,currentID:"C")
state.onceApplied = true
state.choose("one",enabled:false,currentID:"C")
precondition(state.mode == "one" && !state.enabled && state.clearOncePending)
state.choose("stop-after-current",enabled:true,currentID:"D")
state.onceApplied = true;state.clearOncePending = false
state.choose("stop-after-current",enabled:true,currentID:"D")
precondition(state.onceApplied && !state.clearOncePending) // idempotent retry
print("PASS")`);
  execFileSync('swiftc',[file,'-o',join(dir,'test')]);
  assert.match(execFileSync(join(dir,'test'),{encoding:'utf8'}),/PASS/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('Mac routes exact repeat choices once, instead of cycling through Music modes',()=>{
 const bridge=readFileSync('src/lib/ios-bridge.ts','utf8');
 const fn=bridge.slice(bridge.indexOf('export async function repeatModeInNativeApp'),bridge.indexOf('export async function controlNativePlayer'));
 assert.doesNotMatch(fn,/controlNativePlayer|supportsStop:false/);
 assert.match(fn,/nativePlayerRequest\('\/repeat-mode'/);
 assert.match(source,/case "\/repeat-mode"/);
 const native=source.slice(source.indexOf('private func setPlayOnce('),source.indexOf('func repeatSelection('));
 assert.match(native,/player state is not playing then return false/);
 assert.match(native,/persistent ID of current track/);
 assert.doesNotMatch(native,/set player position|play current track|duplicate|delete/);
});

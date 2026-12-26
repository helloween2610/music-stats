import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

test('saved membership preserves occurrences, rejects missing/ambiguous identity and never produces a partial queue',()=>{
 const source=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
 const helper=source.slice(source.indexOf('private struct StatsStoredPlaylistMembership'),source.indexOf('// The bridge size parameter')).replace('private struct','struct');
 const dir=mkdtempSync(join(tmpdir(),'stats-stored-playlist-'));
 try{
 writeFileSync(join(dir,'main.swift'),`import Foundation
${helper}
func decode(_ lists: String, version:Int=2, generation:String="same-device-complete-v1") -> StatsStoredPlaylistMembership {
 let data = "{\\"version\\":\\(version),\\"generation\\":\\"\\(generation)\\",\\"snapshot\\":{\\"playlists\\":\\(lists)}}".data(using:.utf8)!
 return try! JSONDecoder().decode(StatsStoredPlaylistMembership.self,from:data)
}
let roster=decode(#"[{"id":"42","items":["B","A","B"]},{"id":"43","items":[]}]"#)
let library=["A":1,"B":2]
precondition(roster.resolve(playlistID:"42"){library[$0]} == [2,1,2])
precondition(roster.resolve(playlistID:"43"){library[$0]} == [])
precondition(roster.resolve(playlistID:"44"){library[$0]} == nil)
precondition(roster.resolve(playlistID:"42"){["B":2][$0]} == nil)
let ambiguous=decode(#"[{"id":"42","items":["A"]},{"id":"42","items":["B"]}]"#)
precondition(ambiguous.resolve(playlistID:"42"){library[$0]} == nil)
precondition(decode(#"[{"id":"42","items":["A"]}]"#,generation:"other-device").resolve(playlistID:"42"){library[$0]} == nil)
precondition(decode(#"[{"id":"42","items":["A"]}]"#,version:1).resolve(playlistID:"42"){library[$0]} == nil)
print("PASS")
`);
 execFileSync('xcrun',['swiftc',join(dir,'main.swift'),'-o',join(dir,'test')]);
 assert.match(execFileSync(join(dir,'test'),{encoding:'utf8'}),/PASS/);
 assert.doesNotMatch(source,/StatsSafePlaylistItems|nativePlaylistSnapshot|scheduleDeferredPlaylistSync/);
 const sync=source.slice(source.indexOf('    func syncLibraryToStats'),source.indexOf('    func control('));
 assert.match(sync,/playlists: nil/);
 assert.doesNotMatch(sync,/storedPlaylistItems|playlistFingerprint|playlistSnapshot/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

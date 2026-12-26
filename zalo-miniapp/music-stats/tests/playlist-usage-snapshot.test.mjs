import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('cached playlist membership receives current durable usage without changing members',()=>{
 const source=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
 const types=source.slice(source.indexOf('struct NativePlaylistTrack:'),source.indexOf('struct NativeLibrarySyncPayload:'));
 const helper=source.slice(source.indexOf('    private func withCurrentPlaylistUsage'),source.indexOf('    func localPlaylistSnapshot')).replace('private func','func');
 const dir=mkdtempSync(join(tmpdir(),'playlist-usage-snapshot-'));
 writeFileSync(join(dir,'main.swift'),`import Foundation
${types}
struct Metric { let validSessions:Int; var days:[String:Double]=[:]; var trackDays:[String:Int]=[:]; var trackKeysByDay:[String:[String]]=[:]; var activity:[Int]=[]; let depthSum:Double; let lastPlayedAt:Int? }
class CloudPlayStore { static let shared = CloudPlayStore(); var metrics:[String:Metric]=[:]; func playlistUsageMetrics()->[String:Metric]{metrics} }
${helper}
let row=NativePlaylist(id:"26981093",name:"Tender Waves",description:nil,folder:"",favourite:true,path:"",items:["A","B","A"],dateModified:nil,usageSessions:0,usageDepthSum:0,usageLastPlayedAt:nil)
let cached=NativePlaylistSnapshot(exportedAt:nil,folders:[],playlists:[row],tracks:[:],refreshedPlaylistIds:[row.id])
CloudPlayStore.shared.metrics[row.id]=Metric(validSessions:1,trackKeysByDay:["2026-12-10":["track:A","track:B"]],depthSum:0.5,lastPlayedAt:12345)
let fresh=withCurrentPlaylistUsage(cached)!
precondition(fresh.playlists[0].usageLastPlayedAt == 12345)
precondition(fresh.playlists[0].usageSessions == 1)
precondition(fresh.playlists[0].usageTrackKeysByDay == ["2026-12-10":["track:A","track:B"]])
precondition(fresh.playlists[0].items == ["A","B","A"])
precondition(fresh.refreshedPlaylistIds == cached.refreshedPlaylistIds)
precondition(withCurrentPlaylistUsage(nil) == nil)
print("PASS")`);
 execFileSync('xcrun',['swiftc',join(dir,'main.swift'),'-o',join(dir,'test')]);
 assert.match(execFileSync(join(dir,'test'),{encoding:'utf8'}),/PASS/);
});

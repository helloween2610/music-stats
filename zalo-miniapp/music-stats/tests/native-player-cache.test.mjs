import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const source=fs.readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
test('native snapshot survives relaunch and gates identity/rank downloads independently',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stats-native-cache-'));
 const models=source.split('// BEGIN NATIVE PLAYER CACHE MODELS')[1].split('// END NATIVE PLAYER CACHE MODELS')[0].replaceAll('private struct','struct');
 const swift=`import Foundation\n${models}\n
let file=URL(fileURLWithPath:CommandLine.arguments[1]).appendingPathComponent("cache.json")
let version=NativePlayerVersion(day:"2026-11-01",ranks:"rank1",identity:"map1")
let snapshot=NativePlayerSnapshot(schema:3,owner:NativePlayerSnapshot.owner,version:version,
 charts:SongChartResponse(rows:[SongChartRow(track_id:"TR1",rank:2,plays:10,minutes:30)]),
 history:SongHistoryResponse(rows:[SongHistoryRow(track_id:"TR1",best:SongHistoryBest(rank:1,period:"T10/26"),history:[SongHistoryBest(rank:1,period:"T09/26")])]),
 libraryRows:[LibraryTrackRow(id:"TR1",title:"Song",artist:"Artist",album:"Album",apple_pid:"ABC")])
try snapshot.write(to:file)
let saved=NativePlayerSnapshot.read(from:file)!
precondition(saved.charts.rows[0].rank==2 && saved.libraryRows[0].apple_pid=="ABC")
precondition(saved.history.rows[0].best?.period == "T10/26")
precondition(saved.history.rows[0].priorBest(excluding:2)?.period == "T10/26")
let old=NativePlayerSnapshot(schema:1,owner:NativePlayerSnapshot.owner,version:version,charts:saved.charts,history:saved.history,libraryRows:saved.libraryRows)
precondition(old.needsRanks(version) && !old.needsIdentity(version))
precondition(!saved.needsRanks(version) && !saved.needsIdentity(version))
let play=NativePlayerVersion(day:version.day,ranks:"rank2",identity:"map1")
precondition(saved.needsRanks(play) && !saved.needsIdentity(play))
let identity=NativePlayerVersion(day:version.day,ranks:"rank1",identity:"map2")
precondition(!saved.needsRanks(identity) && saved.needsIdentity(identity))
let rising=SongHistoryRow(track_id:"TR2",best:SongHistoryBest(rank:159,period:"T11/26"),history:[SongHistoryBest(rank:160,period:"T09/26"),SongHistoryBest(rank:160,period:"T10/26")])
precondition(rising.priorBest(excluding:159)?.rank==160 && rising.priorBest(excluding:159)?.period=="T10/26")
let bytes=try Data(contentsOf:file)
do { try snapshot.write(to:file.appendingPathComponent("impossible.json")); fatalError("expected error") } catch {}
let after=try Data(contentsOf:file)
precondition(after==bytes)
try Data("corrupt".utf8).write(to:file)
precondition(NativePlayerSnapshot.read(from:file)==nil)
let wrong=NativePlayerSnapshot(schema:1,owner:"other-server",version:version,charts:saved.charts,history:saved.history,libraryRows:saved.libraryRows)
try wrong.write(to:file)
precondition(NativePlayerSnapshot.read(from:file)==nil)
print("passed")
`;
 try{
  fs.writeFileSync(path.join(dir,'test.swift'),swift);
  execFileSync('swiftc',[path.join(dir,'test.swift'),'-o',path.join(dir,'test')]);
  assert.match(execFileSync(path.join(dir,'test'),[dir],{encoding:'utf8'}),/passed/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('native restores before playback, retains stale data and replaces full library paging',()=>{
 assert.ok(source.indexOf('NativePlayerSnapshot.read(from: Self.nativePlayerCacheURL)')<source.indexOf('        refreshNowPlaying()',source.indexOf('    func start()')));
 assert.doesNotMatch(source,/fetchAllLibraryTracks|fetchAPI\(path: "\/library\/tracks/);
 assert.match(source,/history\/songs\?top=5000&months=36&history=v3&asOf=/);
 const load=source.slice(source.indexOf('    private func loadAllTimeRanksIfNeeded()'),source.indexOf('    private func applyNativePlayerSnapshot'));
 assert.match(load,/if needsIdentity/);assert.match(load,/if needsRanks/);
 assert.match(load,/guard after == version/);
 assert.ok(load.indexOf('guard after == version')<load.indexOf('snapshot.write'));
 const sync=source.slice(source.indexOf('if (200..<300).contains(status)'),source.indexOf('if status == 409'));
 assert.doesNotMatch(sync,/allTimeRankByTrackID = \[:\]/);
});

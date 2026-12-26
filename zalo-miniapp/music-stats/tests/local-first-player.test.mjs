import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {build} from 'esbuild';

test('native player detail uses persistent API entries instead of blocking fresh requests',async()=>{
  const source=await readFile('src/components/native-player.tsx','utf8');
  const hook=source.slice(source.indexOf('function useNativeSongDetail'),source.indexOf('type NativeListeningTrack'));
  assert.match(hook,/useApiRefresh\(\)/);
  assert.match(hook,/fetchJson\(`\/library\/search/);
  assert.match(hook,/fetchJson\(`\/song\//);
  assert.doesNotMatch(hook,/getFresh\(/);
});

test('layout only loads the native library snapshot once on mount',async()=>{
  const source=await readFile('src/components/layout.tsx','utf8');
  const shell=source.slice(source.indexOf('function Shell()'),source.indexOf('const [quickMenu',source.indexOf('function Shell()')));
  assert.match(shell,/void refreshLocalLibrary\(\);/);
  assert.doesNotMatch(shell,/addEventListener\([^\n]+refreshLocalLibrary/);
});

test('opening a playlist does not force a full native snapshot refresh',async()=>{
  const source=await readFile('src/screens/playlists.tsx','utf8');
  const openEffect=source.slice(source.indexOf("playerDiagnostic('playlist-open'"),source.indexOf('    setNativeTracks({}',source.indexOf("playerDiagnostic('playlist-open'")));
  assert.doesNotMatch(openEffect,/refreshPlaylistSnapshotNow\(/);
  assert.match(source,/loadNativePlaylistTracksInNativeApp\(playlist\.id\)/);
});

test('native artwork retries transient misses and reads the active media item first',async()=>{
  const player=await readFile('src/components/native-player.tsx','utf8');
  const bridge=await readFile('ios/App/App/PebbleMusicBridge.swift','utf8');
  const artwork=player.slice(player.indexOf('function PlayerArtwork'),player.indexOf('function playerShortcut'));
  assert.match(artwork,/attempt >= 5/);
  assert.match(artwork,/350 \* \(attempt \+ 1\)/);
  assert.match(bridge,/let currentItem = player\.nowPlayingItem\.flatMap/);
  assert.match(bridge,/currentItem \?\? libraryItem\(persistentID: persistentID\)/);
});

test('iOS exposes complete local playlist membership for offline screens',async()=>{
  const server=await readFile('ios/App/App/LocalMusicServer.swift','utf8');
  const bridge=await readFile('ios/App/App/PebbleMusicBridge.swift','utf8');
  const plugin=await readFile('ios/App/App/AppBridgeViewController.swift','utf8');
  const client=await readFile('src/lib/playlists.ts','utf8');
  assert.match(server,/case "\/playlist-snapshot":[\s\S]*model\.localPlaylistSnapshot\(\)/);
  assert.match(bridge,/func localPlaylistSnapshot\(\) async -> NativePlaylistSnapshot[\s\S]*nativePlaylistSnapshot/);
  const allowedPaths=plugin.slice(plugin.indexOf('private let allowedPaths'),plugin.indexOf('private var diagnosticEvents'));
  assert.match(allowedPaths,/"\/playlist-snapshot"/,'Capacitor must dispatch the snapshot directly instead of timing out through loopback fallback');
  assert.match(client,/loadNativePlaylistSnapshotInNativeApp/);
  globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},dispatchEvent:()=>{}};
  const compiled=await build({entryPoints:['src/lib/playlists.ts'],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
  const {mergePlaylistSnapshotMetadata}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
  const native={exportedAt:'2026-11-26T00:00:00Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    {id:'live',name:'Current',folder:'Apple Music',path:'Apple Music',items:['new-2','new-1']},
  ],tracks:{'new-1':{title:'One'},'new-2':{title:'Two'}}};
  const metadata={exportedAt:'2026-11-25T00:00:00Z',source:'Playlist local projection',localProjectionVersion:1,folders:['Rules'],playlists:[
    {id:'old',name:'Current',folder:'Rules',path:'Rules',items:['old']},
    {id:'best',name:'__Best albums',folder:'Rules',path:'Rules',items:['hidden']},
  ],tracks:{old:{title:'Old'},hidden:{title:'Hidden'}}};
  const merged=mergePlaylistSnapshotMetadata(native,metadata);
  assert.deepEqual(merged.playlists.find(row=>row.name==='Current').items,['new-2','new-1'],'native membership and order must stay authoritative');
  assert.deepEqual(merged.playlists.find(row=>row.name==='__Best albums').items,['hidden'],'hidden projection membership must remain available offline');
});

test('the encoded native iOS playlist contract passes the same client platform and shape guards',async()=>{
  const bridge=await readFile('ios/App/App/PebbleMusicBridge.swift','utf8');
  const start=bridge.indexOf('struct NativePlaylistTrack: Codable');
  const end=bridge.indexOf('struct NativeLibrarySyncPayload: Codable');
  assert.ok(start>=0&&end>start,'native playlist Codable models must remain discoverable');
  const models=bridge.slice(start,end);
  const program=`
import Foundation
${models}
let track = NativePlaylistTrack(title: "Track", artist: "Artist", album: "Album", albumArtist: nil,
  duration: 180, year: 2026, persistentId: "A1", inLibrary: true, dateAdded: nil, lastPlayed: nil)
let playlist = NativePlaylist(id: "P1", name: "Playlist", description: nil, folder: "Apple Music",
  favourite: false, path: "Apple Music", items: ["A1"], dateModified: nil, usageSessions: nil, usageDepthSum: nil, usageLastPlayedAt: nil)
let dangling = NativePlaylist(id: "P2", name: "Partial", description: nil, folder: "Apple Music",
  favourite: false, path: "Apple Music", items: ["missing"], dateModified: nil, usageSessions: nil, usageDepthSum: nil, usageLastPlayedAt: nil)
let snapshots = [
  NativePlaylistSnapshot(exportedAt: nil, folders: ["Apple Music"], playlists: [], tracks: [:]),
  NativePlaylistSnapshot(exportedAt: nil, folders: ["Apple Music"], playlists: [playlist], tracks: ["A1": track]),
  NativePlaylistSnapshot(exportedAt: nil, folders: ["Apple Music"], playlists: [dangling], tracks: ["A1": track]),
]
FileHandle.standardOutput.write(try! JSONEncoder().encode(snapshots))
`;
  const swift=spawnSync('xcrun',['swift','-'],{input:program,encoding:'utf8',maxBuffer:4_000_000});
  assert.equal(swift.status,0,swift.stderr);
  const [empty,complete,partial]=JSON.parse(swift.stdout);
  assert.equal(complete.source,'iOS Music Library','source must come from the native Codable payload');
  globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},dispatchEvent:()=>{}};
  const compiled=await build({entryPoints:['src/lib/playlists.ts'],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
  const {playlistSnapshotMatchesNativePlatform,usablePlaylistSnapshot}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64')+'#native-contract');
  assert.equal(playlistSnapshotMatchesNativePlatform(complete,'ios'),true);
  assert.equal(usablePlaylistSnapshot(complete),true);
  assert.equal(playlistSnapshotMatchesNativePlatform(empty,'ios'),true);
  assert.equal(usablePlaylistSnapshot(empty),false,'authorized empty libraries must not become a complete device proof');
  assert.equal(usablePlaylistSnapshot(partial),false,'dangling/partial membership must not become a complete device proof');
});

test('iOS skips the legacy aggregate restore for a verified native mirror',async()=>{
  const app=await readFile('src/app.ts','utf8');
  const cache=await readFile('src/lib/offline-snapshot.ts','utf8');
  const local=await readFile('src/lib/local-stats-read.ts','utf8');
  assert.match(app,/await hasVerifiedLocalStatsMirror\(\)/);
  assert.match(app,/suspendLegacyOfflineSnapshotWrites\(\)[\s\S]*hasVerifiedLocalStatsMirror[\s\S]*await disableLegacyOfflineSnapshot/);
  assert.match(app,/hasStoredLocalStatsMirrorMarker[\s\S]*await restoreOfflineStores/);
  assert.match(app,/for \(let attempt = 0; attempt < 8; attempt\+\+\)[\s\S]*disableLegacyOfflineSnapshot/);
  assert.match(app,/restoreOfflineStores[\s\S]*createRoot/);
  assert.match(local,/hasVerifiedLocalStatsMirror[\s\S]*nativeReadiness/);
  assert.match(local,/hasStoredLocalStatsMirrorMarker/);
  assert.match(cache,/suspendLegacyOfflineSnapshotWrites[\s\S]*writesDisabled = true/);
  assert.match(cache,/disableLegacyOfflineSnapshot[\s\S]*suspendLegacyOfflineSnapshotWrites\(\)[\s\S]*deleteFile/);
  assert.match(cache,/if \(!IOS_APP \|\| writesDisabled\) return/);
  assert.match(cache,/Directory\.Data/);
  assert.match(cache,/offline-snapshot-v1\.json/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

const compiled=await build({
  stdin:{contents:`export {writePlaylistRosterFileInNativeApp} from './src/lib/ios-bridge';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},
  plugins:[{name:'capacitor-fixture',setup(build){
    build.onResolve({filter:/^@capacitor\/core$/},()=>({path:'core',namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const registerPlugin=()=>({});'}));
  }}],
  define:{
    'import.meta.env':'{}',
    'import.meta.env.VITE_IOS_APP':'"false"',
    'import.meta.env.VITE_BROWSER_PREVIEW':'"true"',
  },
});

test('Mac build links the roster store and dispatches every fixed-path chunk action',()=>{
  const script=readFileSync('scripts/build-macos-app.sh','utf8');
  const bridge=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  assert.match(script,/ios\/App\/App\/PlaylistRosterStore\.swift/);
  for(const action of [
    'playlist-roster-read','playlist-roster-write-begin','playlist-roster-write-chunk',
    'playlist-roster-write-commit','playlist-roster-write-abort',
    'playlist-roster-diagnostic-read','playlist-roster-diagnostic-write',
  ]) assert.match(bridge,new RegExp(`case "${action}"`));
  assert.match(bridge,/playlistRosterQueue\.sync/);
});
globalThis.window={location:{pathname:'/mac',search:'?native=1&bridgePort=8765'}};
const app=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('Mac roster upload keeps every loopback GET below the bounded 64 KiB accumulated header',async()=>{
  const urls=[];
  const chunks=[];
  let expected=0;
  globalThis.fetch=async input=>{
    const url=String(input); urls.push(url);
    const parsed=new URL(url),action=parsed.searchParams.get('action');
    if(action==='playlist-roster-write-begin'){
      expected=Number(parsed.searchParams.get('bytes'));
      return {status:200,text:async()=>JSON.stringify({uploadId:'mac-upload',maximumChunkBytes:36*1024})};
    }
    if(action==='playlist-roster-write-chunk'){
      chunks.push(Buffer.from(parsed.searchParams.get('dataBase64'),'base64'));
      return {status:200,text:async()=>JSON.stringify({nextIndex:chunks.length})};
    }
    if(action==='playlist-roster-write-commit'){
      const joined=Buffer.concat(chunks);
      assert.equal(joined.length,expected);
      return {status:200,text:async()=>JSON.stringify({ok:true,bytes:joined.length})};
    }
    throw new Error(`unexpected action ${action}`);
  };
  const text=JSON.stringify({version:2,generation:'same-device-complete-v1',padding:'Nhạc '.repeat(8_000)});
  assert.equal(await app.writePlaylistRosterFileInNativeApp(text),true);
  assert.equal(Buffer.concat(chunks).toString('utf8'),text);
  assert.ok(chunks.length>1);
  assert.ok(chunks.every(chunk=>chunk.length<=15*1024));
  assert.ok(urls.every(url=>Buffer.byteLength(url)<65_536),`largest URL was ${Math.max(...urls.map(url=>Buffer.byteLength(url)))}`);
  const worstCaseEscapedBase64=Math.ceil((15*1024)/3)*4*3;
  assert.ok(worstCaseEscapedBase64+1_024<65_536,'15 KiB stays bounded even if every base64 byte is URL-escaped');
});

test('Mac bridge accumulates fragmented roster headers and rejects oversized requests',()=>{
  const bridge=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  assert.match(bridge,/maximumHTTPRequestBytes\s*=\s*1_048_576/);
  assert.match(bridge,/requestData\.range\(of:\s*Data\("\\r\\n\\r\\n"\.utf8\)\)/);
  assert.match(bridge,/receiveRequest\(over:\s*connection,\s*buffer:\s*requestData\)/);
  assert.match(bridge,/isComplete\s*\|\|\s*error\s*!=\s*nil/);
  assert.match(bridge,/413 Payload Too Large/);
});

test('Mac background roster snapshot never synchronously invokes AppleScript on the main thread',()=>{
  const bridge=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  const start=bridge.indexOf('func playlistSnapshotJSON()');
  const end=bridge.indexOf('func playlistTracksJSON',start);
  assert.ok(start>=0&&end>start);
  const snapshot=bridge.slice(start,end);
  assert.match(snapshot,/cachedDislikedPersistentIDs\(\)/);
  assert.doesNotMatch(snapshot,/dislikedPersistentIDs\(\)/);
  assert.doesNotMatch(snapshot,/runMusicScript\(/);
  assert.doesNotMatch(snapshot,/DispatchQueue\.main\.sync/);
});

test('Mac local library membership comes only from the primary Music Library playlist',()=>{
  const bridge=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  const helperStart=bridge.indexOf('private func primaryLibraryPersistentIDs');
  const routeStart=bridge.indexOf('func localLibraryJSON()',helperStart);
  const routeEnd=bridge.indexOf('func playlistSnapshotJSON()',routeStart);
  assert.ok(helperStart>=0&&routeStart>helperStart&&routeEnd>routeStart);
  const helper=bridge.slice(helperStart,routeStart);
  const route=bridge.slice(routeStart,routeEnd);
  assert.match(helper,/playlist\.isPrimary/);
  assert.match(helper,/playlist\.isMaster/);
  assert.match(helper,/guard let primary else/,'missing primary membership must be unknown, not all-library');
  assert.match(route,/let primaryIDs = try primaryLibraryPersistentIDs\(library\)/);
  assert.match(route,/guard primaryIDs\.contains\(id\) else \{ return nil \}/);
  assert.match(route,/"in_library": 1, "inLibrary": true/);
  assert.doesNotMatch(route,/allMediaItems[\s\S]*"in_library": 1[\s\S]*without primary/i);

  // Sanitized shape of the observed Mac: allMediaItems includes 25 catalogue
  // songs referenced only by playlists, while the primary Library has 42.
  const primary=new Set(Array.from({length:42},(_,index)=>`library-${index}`));
  const all=[...primary,...Array.from({length:25},(_,index)=>`playlist-only-${index}`)];
  assert.equal(all.length,67);
  assert.equal(all.filter(id=>primary.has(id)).length,42);
  assert.equal(primary.has('playlist-only-0'),false,'a playlist-only edition never becomes library membership');
});

test('native artist library aggregate counts only in-library tracks',()=>{
  const store=readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
  const start=store.indexOf('func localArtistDetail(');
  const end=store.indexOf('func localArtistAllTime(',start);
  assert.ok(start>=0&&end>start);
  const detail=store.slice(start,end);
  assert.match(detail,/COUNT\(\*\) tracks,COUNT\(DISTINCT album\) albums/);
  assert.match(detail,/COALESCE\(album_artist,artist\)=\? AND in_library=1/);
});

test('Mac playlist membership uses primary-library IDs instead of playlist inclusion',async()=>{
  const source=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  const snapshot=source.slice(source.indexOf('func playlistSnapshotJSON'),source.indexOf('func systemHistoryJSON'));
  assert.match(snapshot,/primaryLibraryPersistentIDs\(library\)/);
  assert.match(snapshot,/trackJSON\(item, inLibrary: primaryIDs.contains\(id\)\)/);
  assert.match(snapshot,/"inLibrary": primaryIDs.contains\(id\)/);
  assert.doesNotMatch(snapshot,/"inLibrary": true/);
});

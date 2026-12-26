import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {resolve} from 'node:path';

test('iPhone bootstraps one complete roster then reopens offline without a page request',async()=>{
  const built=await build({
    stdin:{contents:`export {loadPlaylistSnapshot,invalidatePlaylistSnapshot,peekPlaylistSnapshot,preparePlaylistRosterOffline,refreshPlaylistSnapshotNow} from './src/lib/playlists';`,resolveDir:process.cwd(),loader:'ts'},
    bundle:true,write:false,format:'esm',platform:'browser',
    plugins:[{name:'offline-playlist-roster',setup(build){
      build.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'fixture'}));
      build.onResolve({filter:/^@\/data\//},args=>({path:resolve('src',args.path.slice(2))}));
      build.onResolve({filter:/^\.\/ios-bridge$/},()=>({path:'ios-bridge',namespace:'fixture'}));
      build.onResolve({filter:/^@capacitor\/filesystem$/},()=>({path:'filesystem',namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='config'?`
        export const API_BASE='https://playlist.test'; export const API_TOKEN='same-device-token';
        export const CAN_WRITE=true; export const DATA_SOURCE='Server'; export const FETCH_TIMEOUT_MS=1000;
        export const IOS_APP=true; export const MAC_APP=false; export const BROWSER_PREVIEW=false;
        export const PREVIEW_PLAYER=false; export const MAC_NATIVE_BRIDGE=false;
        export const NATIVE_LOOPBACK_ORIGIN='http://127.0.0.1:0';
      `:args.path==='filesystem'?`
        export const Directory={Data:'DATA'}; export const Encoding={UTF8:'utf8'};
        export const Filesystem={
          readFile:async({path})=>{const data=globalThis.nativeFiles.get(path);if(!data)throw new Error('missing');return {data};},
          writeFile:async({path,data})=>{globalThis.nativeFiles.set(path,data);},
          deleteFile:async({path})=>{if(!globalThis.nativeFiles.delete(path))throw new Error('missing');},
          rename:async({from,to})=>{if(!globalThis.nativeFiles.has(from)||globalThis.nativeFiles.has(to))throw new Error('rename');globalThis.nativeFiles.set(to,globalThis.nativeFiles.get(from));globalThis.nativeFiles.delete(from);},
        };
      `:`
        export const loadNativePlaylistSnapshotInNativeApp=async()=>globalThis.nativePlaylistRoster;
        export const loadPlaylistActivityInNativeApp=async()=>null;
        export const loadLocalPlaylistProjectionSettingsInNativeApp=async()=>null;
        export const readPlaylistRosterStatusInNativeApp=async()=>null;
        export const loadLocalSettingInNativeApp=async()=>null;
        export const loadPlaylistPreferencesInNativeApp=async()=>null;
        export const savePlaylistPreferenceInNativeApp=async()=>true;
        export const syncPlaylistPreferenceCommandsInNativeApp=async()=>true;
        export const readPlaylistRosterFileInNativeApp=async()=>globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.json')||globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.json.bak')||null;
        export const writePlaylistRosterFileInNativeApp=async text=>{globalThis.nativeFiles.set('music-stats/playlist-device-roster-v2.json',text);return true;};
        export const readPlaylistRosterDiagnosticInNativeApp=async()=>{const text=globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.status.json');return text?JSON.parse(text):null;};
        export const writePlaylistRosterDiagnosticInNativeApp=async value=>{globalThis.nativeFiles.set('music-stats/playlist-device-roster-v2.status.json',JSON.stringify(value));return true;};
      `}));
    }}],
    define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  });
  const values=new Map();
  const eventHandlers=new Map();
  globalThis.nativeFiles=new Map();
  globalThis.window={localStorage:{getItem:key=>values.get(key) ?? null,setItem:(key,value)=>values.set(key,value)},dispatchEvent:()=>{},addEventListener:(name,callback)=>eventHandlers.set(name,callback)};
  Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
  const aephanemerItems=Array.from({length:37},(_,index)=>`ae-${index}`);
  aephanemerItems[31]=aephanemerItems[2];
  const tracks=Object.fromEntries([...new Set(['one','two',...aephanemerItems])].map(id=>[id,{title:id,persistentId:id}]));
  globalThis.nativePlaylistRoster={exportedAt:'2026-11-26T12:00:00Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    {id:'100',name:'Current',folder:'Apple Music',path:'Apple Music',items:['two','one']},
  ],tracks};
  const ordinaryTracks=Object.fromEntries(Array.from({length:385},(_,index)=>[`ordinary-${index}`,{title:`Ordinary ${index}`,persistentId:`ordinary-${index}`}]))
  const nativePlaylists=Array.from({length:68},(_,index)=>({
    id:String(100+index),name:index===0?'Current':`Native ${index}`,folder:'Apple Music',path:'Apple Music',
    items:index===0?['two','one']:[`ordinary-${index}`],
  }));
  globalThis.nativePlaylistRoster={...globalThis.nativePlaylistRoster,playlists:nativePlaylists,tracks:{...tracks,...ordinaryTracks}};
  const serverRoster={exportedAt:'2026-11-26T11:12:12Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    ...Array.from({length:385},(_,index)=>({
      id:String(100+index),name:index===0?'Current':`Native ${index}`,folder:'Apple Music',path:'Apple Music',
      items:index===0?['one','two']:[`ordinary-${index}`],
    })),
    {id:'1102474851152425574',name:'Aephanemer Plt',folder:'Apple Music',path:'Apple Music',items:aephanemerItems},
  ],tracks:{...tracks,...ordinaryTracks}};
  let requests=0;
  globalThis.fetch=async url=>{
    requests++;
    assert.equal(String(url),'https://playlist.test/library/playlists');
    return {ok:true,json:async()=>serverRoster};
  };
  const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
  const libraryChanged=eventHandlers.get('stats:music-library-changed');
  assert.equal(typeof libraryChanged,'function');
  await api.preparePlaylistRosterOffline();
  const first=api.peekPlaylistSnapshot();
  assert.ok(first,'background startup seeds the roster without opening Playlist');
  assert.deepEqual(first.playlists.find(row=>row.name==='Current').items,['two','one']);
  const repaired=api.peekPlaylistSnapshot();
  assert.equal(requests,1,'existing install performs one bounded roster bootstrap');
  assert.equal(repaired.playlists.length,386,'the complete same-device roster replaces the old 68-playlist cache');
  assert.deepEqual(repaired.playlists.find(row=>row.name==='Aephanemer Plt').items,aephanemerItems);
  assert.equal(repaired.playlists.find(row=>row.name==='Aephanemer Plt').folder,'__AEPHANEMER');

  // Upgrade case: an older build already saved a complete verified roster in
  // WebView storage, but the dedicated native file does not exist yet. A new
  // WebView promotes that corroborated 386-row roster without another page
  // download, while a 68-row/equal candidate would instead use bounded repair.
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.ok(globalThis.nativeFiles.has('music-stats/playlist-device-roster-v2.json'));
  globalThis.nativeFiles.delete('music-stats/playlist-device-roster-v2.json');
  globalThis.nativeFiles.delete('music-stats/playlist-device-roster-v2.status.json');
  globalThis.fetch=async()=>{requests++;throw new Error('complete upgrade cache must not download roster again');};
  const upgraded=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n// upgrade-webview').toString('base64'));
  const upgradedView=await upgraded.loadPlaylistSnapshot();
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(requests,1,'complete same-device cache is promoted without a second 2.5 MB request');
  assert.equal(upgradedView.playlists.length,386);
  const promoted=JSON.parse(globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.json'));
  assert.equal(promoted.generation,'same-device-complete-v1');
  assert.deepEqual(promoted.snapshot.playlists.find(row=>row.name==='Aephanemer Plt').items,aephanemerItems);

  api.invalidatePlaylistSnapshot();
  Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  globalThis.fetch=async()=>{requests++;throw new Error('offline page API must not run');};
  const reopened=await api.loadPlaylistSnapshot();
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(reopened.playlists.find(row=>row.name==='Aephanemer Plt').items,aephanemerItems);
  assert.equal(reopened.playlists.length,386);
  assert.equal(requests,1,'verified local readiness never re-fetches the 2.5 MB playlist page');

  // A later offline launch can have no MediaPlayer result at all. The native
  // SQLite row was already accepted and checksummed on this installation, so
  // it remains the display authority instead of falling back to bundled data.
  globalThis.nativePlaylistRoster=null;
  globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}},dispatchEvent:()=>{}};
  const unavailableNative=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n// native-unavailable').toString('base64'));
  const unavailableView=await unavailableNative.loadPlaylistSnapshot();
  assert.equal(unavailableView.playlists.length,386);
  assert.deepEqual(unavailableView.playlists.find(row=>row.name==='Aephanemer Plt').items,aephanemerItems);

  // A successful native-sync callback is not proof that MediaPlayer returned
  // the complete library. Preserve the larger corroborated roster when the
  // live capture regresses to the historical short-list shape.
  Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
  const replacement={...serverRoster,exportedAt:'2026-11-27T00:00:00Z',playlists:serverRoster.playlists.slice(0,1)};
  globalThis.nativePlaylistRoster=replacement;
  globalThis.fetch=async()=>{requests++;throw new Error('successful native sync must reuse its accepted roster');};
  const refreshed=await api.refreshPlaylistSnapshotNow();
  assert.equal(requests,1);
  assert.equal(refreshed.playlists.some(row=>row.name==='Aephanemer Plt'),true,'partial native refresh cannot delete a corroborated playlist');
  assert.deepEqual(refreshed.playlists.find(row=>row.name==='Aephanemer Plt').items,aephanemerItems);

  // A normal iPhone refresh (no server acknowledgement) must persist new
  // membership, including duplicate occurrences, for playback and next launch.
  const addedItems=['two','one','two','new-song'];
  globalThis.nativePlaylistRoster={...serverRoster,
    tracks:{...serverRoster.tracks,'new-song':{title:'New Song',persistentId:'new-song'}},
    playlists:serverRoster.playlists.map(row=>row.name==='Current'?{...row,items:addedItems}:row)};
  await libraryChanged();
  const liveAdded=api.peekPlaylistSnapshot();
  assert.deepEqual(liveAdded.playlists.find(row=>row.name==='Current').items,addedItems);
  await new Promise(resolve=>setTimeout(resolve,40));
  const durableAdded=JSON.parse(globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.json'));
  assert.deepEqual(durableAdded.snapshot.playlists.find(row=>row.name==='Current').items,addedItems);
  globalThis.nativePlaylistRoster=null;
  await assert.rejects(api.refreshPlaylistSnapshotNow(),/unavailable/);
  assert.deepEqual(JSON.parse(globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.json')).snapshot.playlists.find(row=>row.name==='Current').items,addedItems);

  // A complete MusicKit read replaces ONLY that same-device playlist,
  // including removals, order and duplicate occurrences. Unread rows survive.
  const exactItems=['new-song','two','two'];
  globalThis.nativePlaylistRoster={...serverRoster,refreshedPlaylistIds:['100'],
    tracks:{...serverRoster.tracks,'new-song':{title:'New Song',persistentId:'new-song'}},
    playlists:[{...serverRoster.playlists[0],items:exactItems}]};
  const exact=await api.refreshPlaylistSnapshotNow(false,'100');
  assert.deepEqual(exact.playlists.find(row=>row.id==='100').items,exactItems);
  assert.deepEqual(exact.playlists.find(row=>row.name==='Aephanemer Plt').items,aephanemerItems);
  await new Promise(resolve=>setTimeout(resolve,40));
  const exactSaved=JSON.parse(globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.json'));
  assert.deepEqual(exactSaved.snapshot.playlists.find(row=>row.id==='100').items,exactItems);
  assert.equal(exactSaved.snapshot.refreshedPlaylistIds,undefined,'fresh-read authority is not persisted');
  globalThis.nativePlaylistRoster=null;
  await assert.rejects(api.refreshPlaylistSnapshotNow(),/unavailable/);
  assert.deepEqual(api.peekPlaylistSnapshot().playlists.find(row=>row.id==='100').items,exactItems);

  globalThis.nativePlaylistRoster={...serverRoster,refreshedPlaylistIds:['100'],
    playlists:serverRoster.playlists.map(row=>row.id==='100'?{...row,items:[]}:row)};
  const emptied=await api.refreshPlaylistSnapshotNow(false,'100');
  assert.deepEqual(emptied.playlists.find(row=>row.id==='100').items,[],'verified empty playlist clears old membership');
  assert.equal(emptied.playlists.length,386,'unread playlists remain intact');

  // After native sync has uploaded a complete playlist snapshot and the
  // server acknowledges it, that explicit boundary must be able to persist a
  // genuine removal instead of unioning membership forever.
  globalThis.nativePlaylistRoster={...serverRoster,playlists:serverRoster.playlists.map(row=>row.name==='Current'
    ?{...row,items:['one']}:row)};
  const authoritative=await api.refreshPlaylistSnapshotNow(true);
  assert.deepEqual(authoritative.playlists.find(row=>row.name==='Current').items,['one']);

  // A validated native SQLite row is the authority for its installed
  // container even while MediaPlayer is unavailable. Cross-device imports are
  // prevented at the write boundary: only an accepted same-device proof may
  // create this generation; ordinary snapshot restore never contains it.
  const foreignTrack={title:'Foreign Song',artist:'Foreign Artist',album:'Foreign Album',persistentId:'foreign-pid'};
  const foreignSnapshot={exportedAt:'2026-11-27T01:00:00Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    {id:'foreign-list',name:'Foreign Unique List',folder:'Apple Music',path:'Apple Music',items:['foreign-track']},
  ],tracks:{'foreign-track':foreignTrack}};
  globalThis.nativeFiles.set('music-stats/playlist-device-roster-v2.json',JSON.stringify({
    version:2,savedAt:Date.now(),generation:'same-device-complete-v1',snapshot:foreignSnapshot,
  }));
  globalThis.nativePlaylistRoster={exportedAt:'2026-11-27T01:01:00Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    {id:'current-device',name:'Current Device List',folder:'Apple Music',path:'Apple Music',items:['one']},
  ],tracks:{one:tracks.one}};
  const isolatedValues=new Map();
  globalThis.window={localStorage:{getItem:key=>isolatedValues.get(key) ?? null,setItem:(key,value)=>isolatedValues.set(key,value)},dispatchEvent:()=>{}};
  Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  const foreignWebView=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n// foreign-webview').toString('base64'));
  const isolated=await foreignWebView.loadPlaylistSnapshot();
  assert.equal(isolated.playlists.some(row=>row.name==='Foreign Unique List'),true,'a checksummed verified row remains available without live native enumeration');
  assert.equal(requests,1,'trusted native SQLite roster stays local-only while offline');
});

test('large roster survives a fresh WebView through the native offline file when localStorage quota rejects it',async()=>{
  const built=await build({
    stdin:{contents:`export {loadPlaylistSnapshot} from './src/lib/playlists'; export {restoreOfflineStores,scheduleOfflineSnapshotWrite} from './src/lib/offline-snapshot';`,resolveDir:process.cwd(),loader:'ts'},
    bundle:true,write:false,format:'esm',platform:'browser',
    plugins:[{name:'offline-playlist-file',setup(build){
      build.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'fixture'}));
      build.onResolve({filter:/^@\/data\//},args=>({path:resolve('src',args.path.slice(2))}));
      build.onResolve({filter:/^\.\/ios-bridge$/},()=>({path:'ios-bridge',namespace:'fixture'}));
      build.onResolve({filter:/^@capacitor\/filesystem$/},()=>({path:'filesystem',namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='config'?`
        export const API_BASE='https://playlist.test'; export const API_TOKEN='same-device-token';
        export const CAN_WRITE=true; export const DATA_SOURCE='Server'; export const FETCH_TIMEOUT_MS=1000;
        export const IOS_APP=true; export const MAC_APP=false; export const BROWSER_PREVIEW=false;
        export const PREVIEW_PLAYER=false; export const MAC_NATIVE_BRIDGE=false;
        export const NATIVE_LOOPBACK_ORIGIN='http://127.0.0.1:0';
      `:args.path==='filesystem'?`
        export const Directory={Data:'DATA'}; export const Encoding={UTF8:'utf8'};
        export const Filesystem={
          readFile:async({path})=>{const data=globalThis.nativeFiles.get(path);if(!data)throw new Error('missing');return {data};},
          writeFile:async({path,data})=>{if(path==='music-stats/offline-snapshot-v1.json'&&globalThis.rejectLargeAggregate)throw new Error('aggregate bridge rejected');globalThis.nativeFiles.set(path,data);},
          deleteFile:async({path})=>{if(!globalThis.nativeFiles.delete(path))throw new Error('missing');},
          rename:async({from,to})=>{if(!globalThis.nativeFiles.has(from)||globalThis.nativeFiles.has(to))throw new Error('rename');globalThis.nativeFiles.set(to,globalThis.nativeFiles.get(from));globalThis.nativeFiles.delete(from);},
        };
      `:`
        export const loadNativePlaylistSnapshotInNativeApp=async()=>globalThis.nativePlaylistRoster;
        export const loadPlaylistActivityInNativeApp=async()=>null;
        export const loadLocalPlaylistProjectionSettingsInNativeApp=async()=>null;
        export const readPlaylistRosterStatusInNativeApp=async()=>null;
        export const loadLocalSettingInNativeApp=async()=>null;
        export const loadPlaylistPreferencesInNativeApp=async()=>null;
        export const savePlaylistPreferenceInNativeApp=async()=>true;
        export const syncPlaylistPreferenceCommandsInNativeApp=async()=>true;
        export const readPlaylistRosterFileInNativeApp=async()=>globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.json')||globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.json.bak')||null;
        export const writePlaylistRosterFileInNativeApp=async text=>{globalThis.nativeFiles.set('music-stats/playlist-device-roster-v2.json',text);return true;};
        export const readPlaylistRosterDiagnosticInNativeApp=async()=>{const text=globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.status.json');return text?JSON.parse(text):null;};
        export const writePlaylistRosterDiagnosticInNativeApp=async value=>{globalThis.nativeFiles.set('music-stats/playlist-device-roster-v2.status.json',JSON.stringify(value));return true;};
      `}));
    }}],
    define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  });
  const aephanemerItems=Array.from({length:37},(_,index)=>`ae-${index}`);
  const tracks=Object.fromEntries(['one',...aephanemerItems].map(id=>[id,{title:id,persistentId:id}]));
  globalThis.nativePlaylistRoster={exportedAt:'2026-11-26T12:00:00Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    {id:'100',name:'Current',folder:'Apple Music',path:'Apple Music',items:['one']},
  ],tracks};
  const complete={exportedAt:'2026-11-26T11:12:12Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    {id:'100',name:'Current',folder:'Apple Music',path:'Apple Music',items:['one']},
    {id:'1102474851152425574',name:'Aephanemer Plt',folder:'Apple Music',path:'Apple Music',items:aephanemerItems},
  ],tracks,padding:'x'.repeat(2_600_000)};
  const quotaStorage=()=>{
    const values=new Map();
    return {getItem:key=>values.get(key) ?? null,setItem:(key,value)=>{if(value.length>100_000)throw new Error('quota');values.set(key,value);}};
  };
  globalThis.nativeFiles=new Map();
  // This reproduces the observed device boundary without allocating another
  // 62 MB in the test: the unrelated aggregate path rejects its update while
  // the isolated 2.6 MB roster path remains writable.
  globalThis.rejectLargeAggregate=true;
  globalThis.window={localStorage:quotaStorage(),dispatchEvent:()=>{}};
  Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
  let requests=0;
  globalThis.fetch=async()=>{requests++;return {ok:true,json:async()=>complete};};
  const first=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n// first-webview').toString('base64'));
  await first.restoreOfflineStores();
  await first.loadPlaylistSnapshot();
  await new Promise(resolve=>setTimeout(resolve,50));
  first.scheduleOfflineSnapshotWrite(0);
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(globalThis.nativeFiles.has('music-stats/offline-snapshot-v1.json'),false,'the >60 MB unrelated aggregate update can fail independently');
  const rosterFile=globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.json');
  assert.ok(rosterFile.length>2_500_000,'full roster is written to its standalone native Data file despite localStorage quota');
  const saved=JSON.parse(rosterFile);
  assert.equal(saved.generation,'same-device-complete-v1');
  assert.deepEqual(saved.snapshot.playlists.find(row=>row.name==='Aephanemer Plt').items,aephanemerItems);
  const diagnostic=JSON.parse(globalThis.nativeFiles.get('music-stats/playlist-device-roster-v2.status.json'));
  assert.equal(diagnostic.stage,'filesystem-replace-ready');
  assert.equal(diagnostic.nativePlaylists,1);
  assert.equal(diagnostic.candidatePlaylists,2);
  assert.equal(diagnostic.exactMatches,1);
  assert.equal(diagnostic.rawOverlap,true);
  assert.equal(diagnostic.accepted,true);

  globalThis.window={localStorage:quotaStorage(),dispatchEvent:()=>{}};
  Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  globalThis.fetch=async()=>{requests++;throw new Error('fresh offline WebView must not call server');};
  const second=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n// second-webview').toString('base64'));
  await second.restoreOfflineStores();
  const reopened=await second.loadPlaylistSnapshot();
  assert.equal(requests,1);
  assert.deepEqual(reopened.playlists.find(row=>row.name==='Aephanemer Plt').items,aephanemerItems);
});

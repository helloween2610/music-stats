// Exercise the real local-stats-read -> ios-bridge -> loopback contract against
// a private copy of the installed Mac SQLite mirror. No LastGood payloads are seeded.
import {execFileSync,spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const sourceDb=process.env.MUSIC_STATS_ACCEPTANCE_DB_SOURCE;
const native=JSON.parse(execFileSync(process.execPath,[join(root,'scripts/native-offline-acceptance.mjs'),...(sourceDb?[sourceDb]:[])],{
  cwd:root,encoding:'utf8',maxBuffer:64*1024*1024,
}));
const dir=native.fixture.path;
const db=join(dir,'mirror.sqlite3');
const binary=join(dir,'native-acceptance');
const sql=query=>execFileSync('sqlite3',['-json',db,query],{encoding:'utf8'}).trim();
const auditArtist=String(process.env.MUSIC_STATS_AUDIT_ARTIST||'').replaceAll("'","''");
const auditAlbum=String(process.env.MUSIC_STATS_AUDIT_ALBUM||'').replaceAll("'","''");
const samples=JSON.parse(sql(`SELECT id,artist,album,COALESCE(album_artist,artist) album_artist
  FROM tracks WHERE id IN (SELECT track_id FROM plays) AND artist<>'' AND album<>''
  ${auditArtist?`AND artist='${auditArtist}'`:''} ${auditAlbum?`AND album='${auditAlbum}'`:''} LIMIT 1`)||'[]')[0];
if(!samples)throw Error('No played track sample in mirror');

const homeProfileOnly=process.env.MUSIC_STATS_HOME_PROFILE==='1';
const simulateOldHomeOrder=process.env.MUSIC_STATS_HOME_OLD_ORDER==='1';
let nativeRequests=0,essentialServerFetches=0,optionalExternalFetches=0;
const nativeRequestLog=[];
const omittedNativePids=new Set(String(process.env.MUSIC_STATS_NATIVE_LIBRARY_OMIT_PIDS||'').split('|').map(value=>value.trim().toUpperCase()).filter(Boolean));
const nativeLibraryFixture=process.env.MUSIC_STATS_NATIVE_LIBRARY_FIXTURE
  ?JSON.parse(readFileSync(process.env.MUSIC_STATS_NATIVE_LIBRARY_FIXTURE,'utf8')).filter(row=>!omittedNativePids.has(String(row.persistentId||row.apple_pid||row.id||'').toUpperCase())):null;
const playlistRosterFixture=process.env.MUSIC_STATS_PLAYLIST_ROSTER_FIXTURE
  ?JSON.parse(readFileSync(process.env.MUSIC_STATS_PLAYLIST_ROSTER_FIXTURE,'utf8')):null;
if(playlistRosterFixture&&process.env.MUSIC_STATS_ACCEPTANCE_IOS_DATA_ON_MAC==='1')playlistRosterFixture.snapshot.source='macOS Media Library';
const playlistRosterBytes=playlistRosterFixture?Buffer.from(JSON.stringify(playlistRosterFixture)):null;
const playlistRosterChecksum=playlistRosterBytes?createHash('sha256').update(playlistRosterBytes).digest('hex'):'';
const playlistPartialItemLimit=Number(process.env.MUSIC_STATS_PLAYLIST_PARTIAL_ITEMS)||0;
const playlistNativeFixture=playlistRosterFixture?.snapshot||playlistRosterFixture;
const playlistNativeResponse=playlistNativeFixture&&playlistPartialItemLimit>0?{
  ...playlistNativeFixture,
  playlists:playlistNativeFixture.playlists.map(playlist=>({...playlist,items:playlist.items.slice(0,playlistPartialItemLimit)})),
}:playlistNativeFixture;
const server=createServer((request,response)=>{
  const url=new URL(request.url||'','http://127.0.0.1');
  if(url.pathname==='/library-local'&&nativeLibraryFixture){
    nativeRequestLog.push({action:'library-local',path:url.pathname,ms:0});
    response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(nativeLibraryFixture));
    return;
  }
  if(url.pathname==='/playlist-snapshot'&&playlistRosterFixture){
    if(process.env.MUSIC_STATS_PLAYLIST_NATIVE_UNAVAILABLE==='1'){
      response.writeHead(503,{'content-type':'application/json'}).end('{"error":"offline_native_unavailable"}');
      return;
    }
    nativeRequestLog.push({action:'playlist-snapshot',path:url.pathname,ms:0});
    response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(playlistNativeResponse));
    return;
  }
  if(url.pathname!=='/local-stats'){
    response.writeHead(503,{'content-type':'application/json'}).end('{"error":"offline_optional_native_endpoint"}');
    return;
  }
  nativeRequests++;
  const params=Object.fromEntries(url.searchParams);
  const action=params.action||'';
  delete params.action;
  if(action==='playlist-roster-read'&&playlistRosterBytes){
    const offset=Number(params.offset)||0,end=Math.min(playlistRosterBytes.length,offset+36*1024);
    const value={found:true,offset,totalBytes:playlistRosterBytes.length,nextOffset:end,done:end===playlistRosterBytes.length,
      dataBase64:playlistRosterBytes.subarray(offset,end).toString('base64'),checksum:playlistRosterChecksum,
      generation:playlistRosterFixture.generation,playlistCount:playlistRosterFixture.snapshot.playlists.length,
      itemCount:playlistRosterFixture.snapshot.playlists.reduce((sum,playlist)=>sum+playlist.items.length,0),savedAt:playlistRosterFixture.savedAt};
    nativeRequestLog.push({action,path:params.path||'',ms:0});
    response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(value));
    return;
  }
  const started=performance.now();
  const result=spawnSync(binary,[JSON.stringify({action,params,measureTwice:false})],{
    encoding:'utf8',env:{...process.env,MUSIC_STATS_ACCEPTANCE_DB:db},maxBuffer:64*1024*1024,
  });
  nativeRequestLog.push({action,path:params.path||'',ms:+(performance.now()-started).toFixed(2)});
  if(result.status!==0){response.writeHead(500).end(result.stderr||'native failure');return;}
  const envelope=JSON.parse(result.stdout);
  response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(envelope.value));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=server.address().port;

const temp=mkdtempSync(join(tmpdir(),'music-stats-frontend-native-'));
const entry=join(temp,'entry.ts');
writeFileSync(entry,`
  export {readLocalStatsPath} from ${JSON.stringify(join(root,'src/lib/local-stats-read.ts'))};
  export {buildVM} from ${JSON.stringify(join(root,'src/vm.ts'))};
  export {BASE} from ${JSON.stringify(join(root,'src/state.ts'))};
  export {albumId} from ${JSON.stringify(join(root,'src/lib/albums.ts'))};
  export {AlbumScreen} from ${JSON.stringify(join(root,'src/screens/album.tsx'))};
  export {refreshLocalLibrary} from ${JSON.stringify(join(root,'src/lib/local-library.ts'))};
  export {songShortcut} from ${JSON.stringify(join(root,'src/components/shortcuts.tsx'))};
  export {loadPlaylistSnapshot} from ${JSON.stringify(join(root,'src/lib/playlists.ts'))};
  export {playlistAlbums} from ${JSON.stringify(join(root,'src/lib/playlist-albums.ts'))};
  export {createElement} from 'react';
  export {renderToStaticMarkup} from 'react-dom/server';
`);
const bundle=join(temp,'entry.cjs');
await build({entryPoints:[entry],outfile:bundle,bundle:true,platform:'node',format:'cjs',
  absWorkingDir:root,nodePaths:[join(root,'node_modules')],
  alias:{'@':join(root,'src')},
  define:{'import.meta.env':JSON.stringify({VITE_BROWSER_PREVIEW:'true',VITE_IOS_APP:'false',VITE_DATA_SOURCE:'Server'})},
  plugins:simulateOldHomeOrder?[{name:'old-home-order',setup(builder){
    builder.onLoad({filter:/\/src\/vm\.ts$/},args=>{
      const source=readFileSync(args.path,'utf8');
      const start=source.indexOf('  // Today has a small set of visible, local-first inputs.');
      const end=source.indexOf('  // Read-only metadata enrichment against the existing API;',start);
      if(start<0||end<0)throw Error('Today priority block not found');
      return {contents:source.slice(0,start)+source.slice(end),loader:'ts'};
    });
  }}]:[],
  logLevel:'silent',
});

class MemoryStorage {
  #values=new Map();
  getItem(key){return this.#values.get(key)??null;}
  setItem(key,value){this.#values.set(key,String(value));}
  removeItem(key){this.#values.delete(key);}
  clear(){this.#values.clear();}
}
const storage=new MemoryStorage();
storage.setItem('music-stats:local-rank-parity:v1',JSON.stringify({ok:true,lastfmFrom:'2024-12-02',engineVersion:'native-ranking-sql-v1'}));
storage.setItem('music-stats:local-mirror-ready:v1',JSON.stringify({schemaVersion:1,lastfmFrom:'2024-12-02'}));
globalThis.window={location:{pathname:'/mac',search:`?native=1&bridgePort=${port}`},localStorage:storage,
  dispatchEvent(){},addEventListener(){},removeEventListener(){}};
Object.defineProperty(globalThis,'navigator',{value:{onLine:false,userAgent:'Mac',platform:'MacIntel',maxTouchPoints:0},configurable:true});
globalThis.CustomEvent=class {constructor(type,options){this.type=type;this.detail=options?.detail;}};
const fakeElement={dataset:{},style:{setProperty(){}},classList:{add(){},remove(){},toggle(){}},setAttribute(){},removeAttribute(){}};
globalThis.document={visibilityState:'visible',hidden:false,documentElement:fakeElement,body:fakeElement,
  addEventListener(){},removeEventListener(){},querySelector(){return null;},createElement(){return {...fakeElement};}};
globalThis.requestAnimationFrame=callback=>setTimeout(callback,0);
globalThis.cancelAnimationFrame=handle=>clearTimeout(handle);
const realFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url);
  if(url.hostname==='127.0.0.1')return realFetch(input,init);
  if(/\/artwork|apple|lastfm|release/i.test(url.pathname)){optionalExternalFetches++;throw Error('offline optional endpoint');}
  essentialServerFetches++;throw Error(`offline essential page fetch: ${url.pathname}`);
};
const {readLocalStatsPath,buildVM,BASE,albumId,AlbumScreen,refreshLocalLibrary,songShortcut,loadPlaylistSnapshot,playlistAlbums,createElement,renderToStaticMarkup}=await import(pathToFileURL(bundle));
if(nativeLibraryFixture)await refreshLocalLibrary();
const loadedPlaylistSnapshot=playlistRosterFixture?await loadPlaylistSnapshot():null;
const asOf='2026-11-26';
const matrix=homeProfileOnly?[]:[
  ['Today summary',`/summary?asOf=${asOf}`],['Today daily',`/daily?asOf=${asOf}`],
  ['Recent','/recent?limit=25'],['Reconciliation','/plays/reconciliation?limit=100'],
  ['Trend / Star Up',`/star-up?basis=marvis-bounded-v2&asOf=${asOf}`],
  ['Month',`/overview?scope=2026-11&asOf=${asOf}&limit=5000`],
  ['Year',`/overview?scope=2026&asOf=${asOf}&limit=5000`],
  ['All time',`/overview?scope=all&asOf=${asOf}&limit=5000`],
  ['Song rank',`/charts/songs?window=at&asOf=${asOf}&limit=5000`],
  ['Artist rank',`/charts/artists?window=at&asOf=${asOf}&limit=5000`],
  ['Album rank',`/charts/albums?window=at&asOf=${asOf}&limit=5000`],
  ['Song history',`/history/songs?asOf=${asOf}&top=100&months=36`],
  ['Artist history',`/history/artists?asOf=${asOf}&top=50&months=12`],
  ['Album history summary',`/history/albums-summary?asOf=${asOf}&limit=500`],
  ['Song detail',`/song/${encodeURIComponent(samples.id)}?asOf=${asOf}`],
  ['Artist detail',`/artist/${encodeURIComponent(samples.artist)}?asOf=${asOf}`],
  ['Album detail/history',`/history/albums?artist=${encodeURIComponent(samples.album_artist)}&album=${encodeURIComponent(samples.album)}&asOf=${asOf}`],
  ['Library','/library'],['Unmatched','/library/unmatched?limit=50'],
  ['Settings presentation','/settings/presentation'],['Settings gesture','/settings/gesture'],
  ['Settings playlists','/settings/playlist-ranking'],['Settings All time','/settings/alltime-ranking'],
  ['Board','/board?limit=20'],['Notifications','/notifications?limit=50'],
  ['Ratings',`/ratings?asOf=${asOf}`],['Release years','/release-years'],['Title rules','/library/title-rules'],
];

const rows=[];
for(const [screen,path] of matrix){
  const beforeEssential=essentialServerFetches;
  const start=performance.now();
  let value,error='';
  try{const pending=readLocalStatsPath(path);value=pending?await pending:null;}catch(reason){error=String(reason?.message||reason);}
  const firstMs=performance.now()-start;
  const warmStart=performance.now();
  let warm;
  try{const pending=readLocalStatsPath(path);warm=pending?await pending:null;}catch(reason){error ||= String(reason?.message||reason);}
  rows.push({screen,path,ok:value!=null&&!value?.error,warmOk:warm!=null&&!warm?.error,
    firstMs:+firstMs.toFixed(2),warmMs:+(performance.now()-warmStart).toFixed(2),
    essentialServerFetches:essentialServerFetches-beforeEssential,error,
    ...(screen==='Trend / Star Up'?{
      rowCount:Array.isArray(value?.rows)?value.rows.length:0,
      rowPreview:(value?.rows||[]).slice(0,10).map(row=>({
        track_id:row.track_id,current_stars:row.current_stars,target_stars:row.target_stars,
      })),
    }:{}),
  });
}
const failures=rows.filter(row=>!row.ok||!row.warmOk||row.essentialServerFetches);
const expectedStarUpCount=Number(rows.find(row=>row.screen==='Trend / Star Up')?.rowCount)||0;
const noop=()=>{};
const screenMatrix=homeProfileOnly?[
  ['Today cold','today',null,{}],
  ['Recent transition','recent',null,{}],
  ['Today return','today',null,{}],
  ['Today warm','today',null,{}],
]:[
  ['Today','today',null,{}],['Recent','recent',null,{}],['Reconciliation','reconciliation',null,{}],
  ['Trend / Star Up','trend',null,{trendFocus:'Star'}],['Trend / month','trend',null,{trendMode:'Tháng'}],
  ['Month','periodTop',`songs~2026-11~${asOf}`,{}],['Year','periodTop',`artists~2026~${asOf}`,{}],
  ['All time','overview',null,{scope:'All time'}],['Song rank','top100',null,{}],['Artist rank','artistsAll',null,{}],
  ['Song detail','song',samples.id,{}],['Artist detail','artist',samples.artist,{}],
  ['Album detail','album',albumId(samples.album_artist,samples.album),{}],
  ['Settings','settings',null,{}],['Library','library',null,{}],['Unmatched','unmatched',null,{}],
  ['Notifications','notifications',null,{}],['Playlists','playlists',null,{}],
];
const views=[];
let auditAlbumVM=null;
let auditTodayVM=null;
for(const [label,screen,id,overrides] of screenMatrix){
  const beforeEssential=essentialServerFetches;
  const context={screen,id,p:{...BASE,...overrides,sel:{},pick:{},matched:{},pageParents:{}},
    set:noop,go:noop,goTab:noop,back:noop,later:(_ms,fn)=>fn(),ptoast:noop};
  const started=performance.now();
  let vm=buildVM(context);
  const initialBuildMs=performance.now()-started;
  const initialState={ready:!vm?.isLoading&&!vm?.unavailable,isLoading:!!vm?.isLoading,unavailable:vm?.unavailable||'',buildMs:+initialBuildMs.toFixed(2)};
  // Some screens can render immediately from the native library while their
  // SQLite statistics finish asynchronously. Give that first native wave one
  // render turn before evaluating section completeness.
  await new Promise(resolve=>setTimeout(resolve,150));
  vm=buildVM(context);
  const awaitingStarUp=()=>screen==='trend'&&overrides.trendFocus==='Star'&&expectedStarUpCount>0&&!(vm?.starUpRows?.length);
  for(let attempt=0;attempt<80&&(vm?.isLoading||vm?.unavailable||awaitingStarUp());attempt++){
    await new Promise(resolve=>setTimeout(resolve,50));
    vm=buildVM(context);
  }
  if(screen==='album')auditAlbumVM=vm;
  if(screen==='today')auditTodayVM=vm;
  const arrayCounts=Object.fromEntries(Object.entries(vm||{}).filter(([,value])=>Array.isArray(value)).map(([key,value])=>[key,value.length]));
  views.push({screen:label,ok:!vm?.isLoading&&!vm?.unavailable,isLoading:!!vm?.isLoading,
    unavailable:vm?.unavailable||'',sampleChip:!!vm?.sampleChip,
    elapsedMs:+(performance.now()-started).toFixed(2),essentialServerFetches:essentialServerFetches-beforeEssential,
    initialState,arrayCounts,...(screen==='trend'&&overrides.trendFocus==='Star'?{starUpCount:Number(vm?.starUpCount)||0}:{})});
}
const viewFailures=views.filter(view=>!view.ok||view.essentialServerFetches||view.screen==='Trend / Star Up'&&!view.starUpCount);
const immediateViewFailures=views.filter(view=>!view.initialState.ready);
const auditTitles=String(process.env.MUSIC_STATS_AUDIT_TITLES||'').split('|').map(value=>value.trim()).filter(Boolean);
let membershipAudit=null;
if(auditAlbumVM?.album&&auditTitles.length){
  const rows=auditAlbumVM.album.songs.filter(row=>auditTitles.includes(String(row.title||'')));
  const html=renderToStaticMarkup(createElement(AlbumScreen,{vm:{...auditAlbumVM,libraryMembershipReady:true},c:{
    ptoast:noop,go:noop,set:noop,later:noop,
  }}));
  const expected=new Map((nativeLibraryFixture||[]).map(row=>[String(row.title||''),String(row.persistentId||row.apple_pid||'')]));
  const details=rows.map(row=>{
    const shortcut=songShortcut(row);
    return {title:row.title,album:row.album,tid:row.tid,applePid:row.applePid||row.apple_pid||row.persistentId,
      gone:row.gone,in_library:row.in_library,outsideLibrary:shortcut.outsideLibrary,
      expectedNativePid:expected.get(String(row.title||''))||'',renderedTitle:html.includes(String(row.title||'')),
      renderedPid:html.includes(String(row.applePid||row.apple_pid||row.persistentId||''))};
  });
  const roster=loadedPlaylistSnapshot||playlistRosterFixture?.snapshot||playlistRosterFixture;
  const auditPlaylistName=process.env.MUSIC_STATS_AUDIT_PLAYLIST||'M01 In Flames Plt';
  const playlist=(roster?.playlists||[]).find(item=>item.name===auditPlaylistName);
  const bestAlbums=playlistAlbums(roster,auditTodayVM?.playlistLibrary||[],auditTodayVM?.artwork,auditTodayVM?.currentAlbumBadges);
  const todayRows=['recent','top5','top15','todayPlaylistRows','playlistLibrary'].flatMap(key=>Array.isArray(auditTodayVM?.[key])
    ?auditTodayVM[key].map(row=>({section:key,...row})):[]).filter(row=>auditTitles.includes(String(row.title||'')));
  membershipAudit={album:{artist:auditAlbumVM.album.artist,title:auditAlbumVM.album.title,renderedBytes:Buffer.byteLength(html),
      outsideLibraryClassCount:(html.match(/outside-library/g)||[]).length,details},
    today:todayRows.map(row=>{const shortcut=songShortcut(row);return {section:row.section,title:row.title,album:row.album,
      tid:row.tid||row.id,applePid:row.applePid||row.apple_pid||row.persistentId,gone:row.gone,
      in_library:row.in_library,outsideLibrary:shortcut.outsideLibrary};}),
    bestAlbums:{found:bestAlbums.found,count:bestAlbums.albums.length,sourceItemCount:roster?.bestAlbumPlaylist?.items.length||0},
    playlist:playlist?{id:playlist.id,name:playlist.name,itemCount:playlist.items.length,
      orderHash:createHash('sha256').update(playlist.items.join('\u001e')).digest('hex'),
      itemsWithLabels:playlist.items.filter(id=>!!roster.tracks[id]?.title).length,
      cited:playlist.items.filter(pid=>details.some(row=>row.applePid===pid))}:null};
}
await new Promise(resolve=>server.close(resolve));
console.log(JSON.stringify({
  fixture:native.fixture,
  qualification:'actual Mac SQLite copy through current local-stats-read + ios-bridge loopback contract; route and view-model calls, not rendered UI gestures',
  coverage:{routePassed:rows.length-failures.length,routeTotal:rows.length,
    routeFailures:failures.map(row=>({screen:row.screen,error:row.error,serverFetches:row.essentialServerFetches})),
    viewModelPassed:views.length-viewFailures.length,viewModelTotal:views.length,
    viewModelFailures:viewFailures.map(view=>({screen:view.screen,unavailable:view.unavailable,serverFetches:view.essentialServerFetches})),
    immediateViewModels:views.length-immediateViewFailures.length,
    immediateViewModelFailures:immediateViewFailures.map(view=>({screen:view.screen,...view.initialState}))},
  requests:{native:nativeRequests,essentialServerPage:essentialServerFetches,optionalExternal:optionalExternalFetches},
  ...(homeProfileOnly?{nativeRequestLog}:{}),
  timing:{slowestFirst:[...rows].sort((a,b)=>b.firstMs-a.firstMs).slice(0,8).map(({screen,firstMs,warmMs})=>({screen,firstMs,warmMs}))},
  rows,
  views,
  membershipAudit,
  gaps:[
    'This qualifies Mac route transport and screen view-model construction over a private SQLite copy, not rendered click/gesture navigation and not iPhone runtime.',
    'Route timings include a short-lived harness process per bridge call; use native-offline-acceptance.mjs for same-process first/warm calculation timings.',
    'Artwork, Apple Music catalog/opening, Last.fm live discovery and release lookup are optional external endpoints.',
    native.coverage.playlistProjectionReady?'Playlist local projection exists in the mirror.':'Playlist local projection is absent; Star Up uses the local/bundled fallback and playlist offline parity is not proven.',
  ],
},null,2));
if(failures.length||viewFailures.length)process.exitCode=1;

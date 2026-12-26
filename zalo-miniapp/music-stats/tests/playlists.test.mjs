import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {compileString} from 'sass';
Date.now=()=>Date.parse('2026-11-25T12:00:00Z');
const content=(sum,n)=>20*Math.log1p(Math.pow(30,.25)*sum/Math.pow(n+10,.75)/10);
globalThis.window={
  localStorage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},
  dispatchEvent:()=>{},
  addEventListener:()=>{},
  removeEventListener:()=>{},
};
const compiled=await build({entryPoints:['src/lib/playlists.ts'],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
const {PLAYLIST_TILE_TONE_COUNT,configuredFavouritePlaylistMatches,groupPlaylistAuditions,isAuditionPlaylist,isConfiguredFavouritePlaylist,isFavouriteSongsPlaylist,isGloballyHiddenPlaylist,isInternalTemporaryQueuePlaylist,buildPlaylistMetaRows,buildPlaylistPeriodRows,buildPlaylistRankRows,loadLocalStarUpPlaylistSnapshot,lovedPlaylists,mergePlaylistDeviceRoster,mergePlaylistPlaybackDates,mergePlaylistRankHistory,mergePlaylistSnapshotMetadata,normalizePlaylistRankHistory,peekPlaylistSnapshot,playlistMetadataInclusionCounts,playlistDerivedCacheDiagnostics,playlistInclusionCounts,playlistLastPlayedSeconds,playlistLibraryIndex,playlistMetricMode,playlistRosterProof,playlistSnapshotMatchesNativePlatform,playlistSnapshotsShareDeviceRoster,playlistTrackLibraryState,playlistTileToneStyle,playlistsContainingTrack,sortIncludedPlaylists,sortPlaylistRows,sortPlaylistRowsByLastPlayed,sortPlaylistsByRank,usablePlaylistSnapshot}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const playlistScreen=await readFile('src/screens/playlists.tsx','utf8');
const layoutSource=await readFile('src/components/layout.tsx','utf8');
const playlistsSource=await readFile('src/lib/playlists.ts','utf8');
const playlistCover=await readFile('src/components/playlist-menu-cover.tsx','utf8');
const appStyles=await readFile('src/css/app.scss','utf8');
const desktopStyles=await readFile('src/css/desktop.scss','utf8');
const desktopCss=compileString(desktopStyles).css;
const vmSource=await readFile('src/vm.ts','utf8');
const mainSource=await readFile('src/screens/main.tsx','utf8');
const fixedCoverSource=await readFile('src/lib/playlist-cover-artwork.ts','utf8');
const playlistNameSource=await readFile('src/components/playlist-name.tsx','utf8');
const playlistFolders=JSON.parse(await readFile('src/data/playlist-folders.json','utf8'));

test('Dragonforce Plt keeps its Music.app parent folder on every native device',()=>{
  assert.deepEqual(playlistFolders.playlists.find(playlist=>playlist.name==='Dragonforce Plt'),{
    id:'0ED023A5160615FB',name:'Dragonforce Plt',folder:'01_CREATIVE',path:'01_CREATIVE',
  });
});

test('Loved eligibility feeds Home and See all opens the shared playlist directory',()=>{
  const make=(id,name,flags={})=>({id,name,folder:'Folder',path:'Folder',items:[],...flags});
  const snapshot={playlists:[
    make('native','Native',{favourite:true}),
    make('legacy','Legacy',{favorite:true}),
    make('pebble-id','Pebble ID'),
    make('pebble-name','Pebble Name'),
    make('ordinary','Ordinary'),
  ]};
  const ids=new Set(['pebble-id','name:pebble name']);
  assert.deepEqual(lovedPlaylists(snapshot,ids).map(row=>row.id),['native','legacy','pebble-id','pebble-name']);
  assert.match(mainSource,/function useTodayLovedPlaylists\(vm:VM, limit:number\|null=6\)/);
  assert.match(mainSource,/const loved=lovedPlaylists\(snapshot,favoriteIds\)/);
  assert.match(mainSource,/onTap=\{\(\)=>c\.go\('playlists'\)\}/);
  assert.doesNotMatch(mainSource,/export function LovedPlaylistsScreen/);
});
test('Loved playlist covers show the live total track count and ranking score',()=>{
  assert.match(mainSource,/usePlaylistRankRows\(vm,true,1000,true\)/);
  assert.doesNotMatch(mainSource,/usePlaylistRankRows\(vm,true,1000,true,currentPeriodRows\)/);
  assert.match(mainSource,/row=\{r\} playlist=\{playlist\}/);
  assert.match(mainSource,/title:'Số bài trong playlist',text:`\$\{vn\(playlist\?\.items\.length \?\? r\.trackCount\)\}♪`/);
  assert.match(mainSource,/title:'Điểm playlist',text:r\.score\.toLocaleString\('vi-VN',\{maximumFractionDigits:1\}\)\+'đ'/);
  assert.match(mainSource,/\{r\.loved \? <MusicMetadata items=\{lovedMetadata\}\/?> : generatedCover/);
  assert.match(mainSource,/const generatedCoverMetadata=\[[\s\S]*title:'Điểm playlist',text:r\.score\.toLocaleString\('vi-VN',\{maximumFractionDigits:1\}\)\+'đ'/);
  assert.doesNotMatch(mainSource,/const generatedCoverMetadata=\[[\s\S]*?title:'Play Average'/);
});
test('the playlist directory omits the New Music folder served by the dedicated NEW screen',()=>{
  assert.match(playlistScreen,/function hiddenPlaylistDirectoryFolder\(folder:string\)/);
  assert.match(playlistScreen,/\^_new music\$\/i\.test\(folder\.trim\(\)\)/);
  assert.match(playlistScreen,/const directoryRows=rows\.filter\(playlist=>!hiddenPlaylistDirectoryFolder\(playlist\.folder\)\)/);
  assert.match(playlistScreen,/const groupNames = visibleFolders\.filter\(name=>directoryRows\.some/);
});
test('playlist folders are single-column, icon-labelled and grouped by the imported Marvis rules',()=>{
  assert.match(appStyles,/\.playlist-folder-grid \{[^}]*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(desktopStyles,/\.mac-ipad-content \.playlist-folder-grid \{\s*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(playlistScreen,/className="playlist-folder-icon"/);
  assert.match(playlistScreen,/\(\['Collections','Playlists','Bands','Archive'\] as PlaylistRuleGroup\[\]\)/);
  assert.match(playlistScreen,/playlistRuleGroup\(playlist\.name\)===ruleGroup/);
  assert.match(playlistNameSource,/if\(\/\\b\(\?:spl\|plt\)\\b\/i\.test\(value\)\)return 'Bands'/);
  assert.match(playlistNameSource,/if\(\/collect\/i\.test\(value\)/);
  assert.match(appStyles,/\.playlist-folder-toggle \{[^}]*min-height:52px;[^}]*border:0;/);
  assert.match(appStyles,/\.playlist-rule-group > \.playlist-grid \{ grid-template-columns:minmax\(0,1fr\);/);
  assert.match(appStyles,/\.playlist-folder-toggle\[aria-expanded="true"\] \{ background:transparent; color:var\(--text\); \}/);
  assert.match(appStyles,/\.playlist-rule-group \.folder-playlist-tile \{[^}]*background:transparent!important;/);
  assert.match(appStyles,/\.playlist-rule-group \.folder-playlist-tile\.has-folder-artwork \{[^}]*grid-template-columns:48px minmax\(0,1fr\)/);
  assert.match(appStyles,/\.playlist-rule-group \.folder-playlist-tile \.music-metadata \{[^}]*flex-wrap:nowrap/);
  assert.match(appStyles,/\.playlist-rule-group \.folder-playlist-tile \.music-metadata \[data-meta-key="lastPlayed"\] \{ margin-left:auto; \}/);
  assert.match(appStyles,/\.playlist-rule-group-title \{[^}]*border:0; background:transparent/);
  assert.match(appStyles,/\.folder-playlist-artwork-placeholder \{ background:linear-gradient\(145deg,#393a42,#202127\); opacity:\.62; \}/);
  assert.match(appStyles,/\.folder-playlist-artwork-wrap \.playlist-rank-badge \{ top:2px; right:2px; background:rgba\(8,9,13,\.75\); \}/);
  assert.match(appStyles,/\.playlist-folder-content \{[^}]*grid-template-rows:0fr;[^}]*transition:grid-template-rows \.22s ease/);
  assert.match(appStyles,/\.playlist-folder-content\.is-open \{ grid-template-rows:1fr; opacity:1;/);
  assert.match(appStyles,/\.playlist-rule-group \.folder-playlist-tile \{[^}]*min-height:52px!important; height:52px; padding:2px 10px;/);
  assert.match(playlistScreen,/const toggleFolder=\(name:string,expanded:boolean,toggle:HTMLButtonElement\)=>/);
  assert.match(playlistScreen,/toggle\.closest<HTMLElement>\('\.zaui-page'\)/);
  assert.match(playlistScreen,/page\.scrollTo\(\{top:Math\.max\(0,top\),behavior:'smooth'\}\)/);
  assert.match(playlistScreen,/const generatedCover=fixedPlaylistCover\(playlist\)/);
  assert.match(playlistScreen,/folder-playlist-artwork-placeholder/);
  assert.doesNotMatch(playlistScreen,/playlist-period-badge|periodRankById/);
  assert.match(playlistScreen,/folderMetadata=\['Số bài','Level ranking','Điểm ranking','Điểm tham khảo','Lần nghe cuối'\]/);
});
test('playlist title colours are shared across tiles, detail, menus and Included playlists',()=>{
  assert.match(playlistNameSource,/collect\\b\/i\.test\(value\)\)return 'yellow'/);
  assert.match(playlistNameSource,/return 'cyan'/);
  assert.match(playlistNameSource,/return 'sage'/);
  assert.match(playlistNameSource,/Number\(average\)>80\)return 'purple'/);
  assert.match(playlistScreen,/<PlaylistName className="playlist-tile-name"/);
  assert.match(mainSource,/<PlaylistName className="playlist-tile-name"/);
  assert.match(appStyles,/\.playlist-name-yellow \{ color:#fee4a8; \}/);
});
test('playlist ranking levels use the requested strongest-to-weakest palette without changing score semantics',()=>{
  assert.match(playlistsSource,/if\(level===1\)return '#fee4a8'/);
  assert.match(playlistsSource,/if\(level===2\)return '#cde8b5'/);
  assert.match(playlistsSource,/if\(level===3\)return '#93e3fd'/);
  assert.match(playlistsSource,/if\(level===4\)return 'var\(--meta-white\)'/);
  assert.match(playlistsSource,/if\(level===5\)return 'var\(--meta-gray\)'/);
  assert.match(playlistsSource,/Level \$\{r\.level\} chỉ dùng để phân loại và kiểm tra đủ điều kiện, không nhân vào điểm/);
});
test('all eleven iPhone Loved playlists have generated cover assets',async()=>{
  const covers=[
    ['670495259403444178','01-instru-metal-collect-v1.jpg'],
    ['5423522079908054541','01-2-instru-melodeath-metal-v1.jpg'],
    ['15943323372359249375','m01-atavistia-v1.jpg'],
    ['16881905157672714145','m01-in-flames-v1.jpg'],
    ['18393980904464906316','m01-old-melodeath-metal-v1.jpg'],
    ['7801372571263160719','m09-melodeath-metal-v1.jpg'],
    ['2254862495284280931','04-dark-folk-collect-v1.jpg'],
    ['16378440675204905236','mono-best-v1.jpg'],
    ['16666748559032352823','01-7-journey-v1.jpg'],
    ['6577964635818223654','01-2-aep-instru-v1.jpg'],
    ['9603423666145234379','03-5-wts-melodeath-metal-v1.jpg'],
  ];
  for(const [id,file] of covers){
    assert.match(fixedCoverSource,new RegExp(`['\"]${id}['\"]\\s*:\\s*['\"]${file}['\"]`));
    const stat=await import('node:fs/promises').then(fs=>fs.stat(`public/playlist-covers/${file}`));
    assert.ok(stat.size>20_000&&stat.size<500_000,`${file} is a compressed production asset`);
  }
  assert.match(mainSource,/loading="lazy" decoding="async"/);
});
test('the current canonical Top 10 playlists all resolve to fixed generated covers',async()=>{
  const covers=[
    ['1102474851152425574','aephanemer-plt-v1.jpg'],
    ['9098034683234148526','no-clear-mind-v1.jpg'],
    ['3479940263296112354','04-sad-bal-collect-v1.jpg'],
    ['12269993976524347875','02-post-r-collect-v1.jpg'],
    ['13640568555076915696','02-symp-goth-bal-collect-v1.jpg'],
    ['4777081261659436257','01-melodeath-metal-collect-v1.jpg'],
    ['6505937382104731725','06-1-wts-silver-leaves-v1.jpg'],
    ['6577964635818223654','01-2-aep-instru-v1.jpg'],
    ['14214062419088603865','mono-everlasting-light-v1.jpg'],
    ['1246328149749815365','04-3-sweet-vocal-v1.jpg'],
  ];
  for(const [id,file] of covers){
    assert.match(fixedCoverSource,new RegExp(`['"]${id}['"]\\s*:\\s*['"]${file}['"]`));
    const [square,tile]=await Promise.all([
      import('node:fs/promises').then(fs=>fs.stat(`public/playlist-covers/${file}`)),
      import('node:fs/promises').then(fs=>fs.stat(`public/playlist-covers/${file.replace(/\.jpg$/,'-tile.jpg')}`)),
    ]);
    assert.ok(square.size>20_000&&square.size<500_000,`${file} is optimized`);
    assert.ok(tile.size>20_000&&tile.size<500_000,`${file} tile is optimized`);
  }
});
test('the current canonical ranks 11 through 20 all resolve to fixed generated covers on Mac and iPhone',async()=>{
  const covers=[
    ['12EDFB0634781E80','16666748559032352823','01-7-journey-v1.jpg'],
    ['645FEE07E58A9171','12773733100184938074','m09-melodeath-neo-folk-metal-v1.jpg'],
    ['7915F0BBCCBA3FE1','6435168855043359101','02-metal-bal-collect-v1.jpg'],
    ['799E5845AB5F2C63','16881905157672714145','m01-in-flames-v1.jpg'],
    ['BC05A40934DA95C3','5930146842861006565','mono-stars-v1.jpg'],
    ['679B9663C93FDC8A','9603855872365013101','02-3-wts-melodeath-ballad-v1.jpg'],
    ['448B0F40386DF2D1','1245074062611951587','01-7-melodic-riffs-v1.jpg'],
    ['BC039064D7B6C89A','10683666652116806935','epica-plt-v1.jpg'],
    ['58E332CF28CC8274','9603423666145234379','03-5-wts-melodeath-metal-v1.jpg'],
    ['977056A79AA2F401','16666386245666584043','tyr-plt-v1.jpg'],
  ];
  for(const [macId,iosId,file] of covers){
    assert.match(fixedCoverSource,new RegExp(`['"]${macId}['"]\\s*:\\s*['"]${file}['"]`));
    assert.match(fixedCoverSource,new RegExp(`['"]${iosId}['"]\\s*:\\s*['"]${file}['"]`));
    const [square,tile]=await Promise.all([
      import('node:fs/promises').then(fs=>fs.stat(`public/playlist-covers/${file}`)),
      import('node:fs/promises').then(fs=>fs.stat(`public/playlist-covers/${file.replace(/\.jpg$/,'-tile.jpg')}`)),
    ]);
    assert.ok(square.size>20_000&&square.size<500_000,`${file} is optimized`);
    assert.ok(tile.size>20_000&&tile.size<500_000,`${file} tile is optimized`);
  }
});
test('Today Loved playlists and Best album span the full content width',()=>{
  assert.match(appStyles,/today-custom-section\[data-today-section="playlists"\] \.overview-playlist-grid \{[^}]*margin-inline:0;/);
  assert.match(appStyles,/today-custom-section\[data-today-section="playlists"\] \.overview-playlist-tile\.has-generated-artwork \{ padding-bottom:5px; \}/);
  assert.match(appStyles,/today-custom-section\[data-today-section="albums"\] \.playlist-album-pages \{[^}]*margin-inline:0;/);
});
test('the full Loved playlists screen also spans the full content width',()=>{
  assert.match(appStyles,/\.screen-loved-playlists \.overview-playlist-grid \{ margin-inline:0; \}/);
});
test('the phone Top playlist page is a full-width two-column Top 20 without a duplicate body heading',()=>{
  assert.match(mainSource,/const MOBILE_PLAYLIST_ALL_TIME_LIMIT = 20/);
  assert.match(mainSource,/DESKTOP_WEB \? WEB_PLAYLIST_ALL_TIME_LIMIT : MOBILE_PLAYLIST_ALL_TIME_LIMIT/);
  assert.match(mainSource,/\{DESKTOP_SHELL&&<Sec>\{`Top \$\{limit\} Playlists All time`\}<\/Sec>\}/);
  assert.match(layoutSource,/const MOBILE_TOP_PLAYLIST_LIMIT=20/);
  assert.match(layoutSource,/kind==='playlists'[\s\S]*?MOBILE_TOP_PLAYLIST_LIMIT/);
  assert.match(appStyles,/body:not\(\.browser-desktop\) \.screen-topPlaylists \.overview-playlist-grid \{ margin-inline:0; \}/);
  assert.match(appStyles,/\.overview-playlist-grid \{ grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});
test('Today labels its rolling song ranking as a 15-day chart',()=>{
  assert.match(mainSource,/`\$\{section\('topSongs'\)\.label\} · 15 ngày`/);
  assert.match(vmSource,/pull\("rollingSongs", "\/charts\/songs\?window=15d&limit=5000", true\)/);
});
test('playlist detail prefers its fixed generated cover and falls back to the song artwork stack',()=>{
  assert.match(playlistScreen,/const playlistCoverItems=rows\.map\(\(\{track\}\)=>findTrack\(track\)\?\.id \|\| track\.persistentId \|\| ''\)\.filter\(Boolean\)/);
  assert.match(playlistScreen,/const playlistFixedCover=playlist\?fixedPlaylistCover\(playlist\):''/);
  assert.match(playlistScreen,/className="playlist-detail-header"[\s\S]*?<PlaylistMenuCover className="playlist-detail-cover" name=\{playlist\.name\} items=\{playlistCoverItems\} artwork=\{vm\.playlistArtwork\|\|\{\}\} cover=\{playlistFixedCover\}\/>[\s\S]*?className="playlist-detail-copy"/);
  assert.match(playlistCover,/cover\?<img src=\{cover\}/);
  assert.match(playlistCover,/:covers\.length\?covers\.map/);
  assert.match(playlistCover,/const identities=new Set<string>\(\)/);
  assert.match(playlistCover,/key=url\.origin\+url\.pathname/);
  assert.match(playlistCover,/Array\.from\(\{length:4\},\(_,index\)=>unique\[index%unique\.length\]\)/);
  assert.match(appStyles,/\.playlist-detail-header \{[^}]*padding:16px var\(--screen-gutter\) 14px; \}/);
  assert.match(appStyles,/\.playlist-menu-cover\.playlist-detail-cover \{ width:112px; height:112px; border-radius:0!important; \}/);
  assert.match(appStyles,/\.playlist-menu-cover\.playlist-detail-cover img \{ border-radius:0!important; \}/);
  assert.match(appStyles,/\.playlist-info \{ margin-top:16px; \}/);
  assert.match(appStyles,/\.playlist-info \.album-info-row \{ padding-left:0; \}/);
  assert.match(desktopCss,/\.mac-ipad-content \.screen-playlist \.playlist-detail-header \{[\s\S]*?width: 100%;[\s\S]*?margin-left: 0;[\s\S]*?padding: 16px 0 !important/);
  assert.match(desktopCss,/\.mac-ipad-content \.screen-playlist \.playlist-detail-cover \{[\s\S]*?width: 180px;[\s\S]*?height: 180px;[\s\S]*?margin-left: 0/);
});

test('playlist Top Song sorting uses listening metrics while other sorts keep Last played',()=>{
  assert.match(playlistScreen,/right=\{trackSort==='topSong'\?undefined:<div className="song-metrics num playlist-last-played">/);
  assert.match(playlistScreen,/<ListSectionScope sectionKey="details\.playlist\.tracks" songVariant=\{trackSort==='topSong'\?'3':'1'\} forceSongVariant=\{trackSort==='topSong'\}>/);
});

test('global search loads saved artwork for artist avatars, album covers and playlist collages',()=>{
  assert.match(playlistScreen,/fetchJson\('\/artwork',true\)\.data/);
  assert.match(playlistScreen,/artwork\?\.artists\?\.\[name\]/);
  assert.match(playlistScreen,/artwork\?\.albums\?\.\[.*canonicalAlbum\(artist,album\)/);
  assert.match(playlistScreen,/MAC_APP \? nativePlayerArtworkUrl\(String\(row\.persistentId \|\| row\.apple_pid \|\| ''\)\) : ''/);
  assert.match(playlistScreen,/MAC_APP&&nativePlayerArtworkUrl\(String\(track\.persistentId \|\| id\)\)/);
  assert.match(playlistScreen,/className=\{`global-search-cover\$\{item\.images\.length>1\?' is-collage':''\}`\}/);
  assert.match(appStyles,/\.global-search-cover \{[^}]*width:40px;[^}]*height:40px/);
  assert.match(appStyles,/\.global-search-cover img \{[^}]*object-fit:cover;[^}]*border-radius:0!important/);
});
test('global search presents primary text first and orders songs by album track position',()=>{
  assert.match(playlistScreen,/className="global-search-copy"><strong[^>]*>\{item\.title\}[\s\S]*?<\/strong>\{item\.subtitle&&<small>\{item\.subtitle\}<\/small>/);
  assert.match(playlistScreen,/subtitle:\[artist,year\]\.filter\(Boolean\)\.join\(' · '\)/);
  assert.match(playlistScreen,/subtitle:\[artist,searchYear\(row\)\]\.filter\(Boolean\)\.join\(' · '\)/);
  assert.match(playlistScreen,/subtitle:\[row\.artist,row\.year\]\.filter\(Boolean\)\.join\(' · '\)/);
  assert.match(playlistScreen,/const compareSearchSongs=[\s\S]*?searchKey\(a\.sortAlbum\)[\s\S]*?a\.sortDisc[\s\S]*?a\.sortTrack/);
  assert.match(playlistScreen,/sort\(kind==='Bài hát'\?compareSearchSongs:compareSearchTitle\)/);
  assert.match(playlistScreen,/const libraryAlbumKeys=new Set\(\(library \|\| \[\]\)\.flatMap/);
  assert.match(playlistScreen,/const snapshotAlbumLibrary=new Map<string,boolean>\(\)/);
  assert.match(playlistScreen,/typeof track\?\.inLibrary!=='boolean'/);
  assert.match(playlistScreen,/const explicitLibraryMembership=/);
  assert.match(playlistScreen,/membership===true \|\| \(membership===undefined && snapshotAlbumLibrary\.get\(key\)===true\)/);
  assert.match(playlistScreen,/buildGlobalSearchItems\(query,data,localLibrary,artwork/);
  assert.match(playlistsSource,/scopePlaylistSnapshot\(next,bundled,true\)/);
  assert.match(playlistScreen,/in_library:track\.inLibrary===true\?1:track\.inLibrary===false\?0:undefined/);
  assert.match(playlistScreen,/titleTone:inLibrary\?row\.albumTone:'outside-library'/);
  assert.match(playlistScreen,/albumTone:inLibrary\?row\.albumTone:'outside-library'/);
  assert.match(playlistScreen,/const searchRelevance=[\s\S]*?if\(titleArtist===q\|\|artistTitle===q\)return 0/);
  assert.match(playlistScreen,/sortRelevance:searchRelevance\(query,row\.title,row\.artist,row\.album\)/);
  assert.match(playlistScreen,/sort\(kind==='Bài hát'\?compareAppleSearchSongs:compareSearchTitle\)/);
  assert.match(playlistScreen,/!appleArtistMatches\(query,row\.name,exactWord\)/);
  assert.match(playlistScreen,/open:\(\)=>open\('Nghệ sĩ',\{name:row\.name,url:row\.url,external:!local\}\)/);
  assert.match(playlistScreen,/if\(value\.external&&value\.url\)[\s\S]*?openAppleMusicInNativeApp\(value\.url\)/);
  assert.match(playlistScreen,/else \{\s*const entity=songShortcut\(value\);\s*if\(openShortcut\)openShortcut\(entity\)/);
  assert.doesNotMatch(playlistScreen,/else if\(value\.url\)void/);
});
test('global search can switch between substring and exact word matching',()=>{
  assert.match(playlistScreen,/const SEARCH_MATCH_MODE_KEY='music-stats:search-match-mode:v1'/);
  assert.match(playlistScreen,/const searchTextMatches=[\s\S]*?if\(!exactWord\)return haystack\.includes\(needle\)[\s\S]*?\\p\{L\}[\s\S]*?\\p\{N\}/);
  assert.match(playlistScreen,/role="switch" aria-checked=\{exactWord\}/);
  assert.match(playlistScreen,/exactWord\?'Đúng từ':'Trong từ'/);
  assert.match(playlistScreen,/localStorage\.setItem\(SEARCH_MATCH_MODE_KEY,next\?'exact':'contains'\)/);
  assert.match(playlistScreen,/buildGlobalSearchItems\(query,data,localLibrary,artwork,exactWord/);
  assert.match(playlistScreen,/buildAppleSearchItems\(query,data,appleResult,exactWord/);
  assert.match(playlistScreen,/searchTextMatches\(`\$\{row\.title\} \$\{row\.artist\} \$\{row\.album\}`,q,exactWord\)/);
  assert.match(appStyles,/\.search-match-switch \{[^}]*height:38px/);
  assert.match(appStyles,/\.search-match-switch\.on \.search-match-switch-track i \{ transform:translateX\(10px\); \}/);
});
test('global search shows Apple Music before the default library source',()=>{
  const sourceTabs=playlistScreen.match(/<div className="search-source-tabs"[\s\S]*?<\/div>/)?.[0] || '';
  assert.ok(sourceTabs.indexOf('aria-label="Apple Music"')<sourceTabs.indexOf('aria-label="Thư viện"'));
  assert.match(playlistScreen,/const source=c\.p\.searchSource/);
});
test('audition sections apply only to N_ and M_ playlist prefixes',()=>{
  for(const name of ['N_New','M_Metal',' N_Test ','m_music'])assert.equal(isAuditionPlaylist(name),true);
  for(const name of ['M01 In Flames Plt','A_Recommend songs','N Music','Other N_New'])assert.equal(isAuditionPlaylist(name),false);
});
test('playlist tiles randomly distribute exactly nine tones derived from the current backdrop',()=>{
  const first=playlistTileToneStyle('playlist-one');
  assert.deepEqual(playlistTileToneStyle('playlist-one'),first);
  assert.equal(PLAYLIST_TILE_TONE_COUNT,9);
  assert.match(first.backgroundColor,/^var\(--playlist-tone-\d,var\(--surface2\)\)$/);
  assert.equal('background' in first,false);
  assert.equal('backdropFilter' in first,false);
  const styles=new Set(Array.from({length:256},(_,index)=>playlistTileToneStyle(`playlist-${index}`).backgroundColor));
  assert.equal(styles.size,PLAYLIST_TILE_TONE_COUNT);
});
test('playlist rank history merges periods and rows from multiple devices',()=>{
  const iphone=[
    {period:'T09/26',rows:[{id:'p1',name:'One',rank:3}]},
    {period:'T10/26',rows:[{id:'p1',name:'One',rank:2},{id:'p2',name:'Two',rank:5}]},
  ];
  const ipad=[
    {period:'T10/26',rows:[{id:'p3',name:'Three',rank:8}]},
    {period:'T11/26',rows:[{id:'p1',name:'One',rank:1}]},
  ];
  assert.deepEqual(mergePlaylistRankHistory(iphone,ipad),[
    iphone[0],
    {period:'T10/26',rows:[...iphone[1].rows,...ipad[0].rows]},
    ipad[1],
  ]);
  assert.deepEqual(normalizePlaylistRankHistory([{period:'',rows:[]},{period:'T11/26',rows:[{id:'',name:'Bad',rank:1},{id:'p1',name:'One',rank:0}]}]),[]);
});
test('playlist last-played timestamps treat unzoned Apple Music values as Vietnam local time',()=>{
  const expected=Date.parse('2026-10-28T12:34:00+07:00')/1000;
  assert.equal(playlistLastPlayedSeconds('2026-10-28T12:34'),expected);
  assert.equal(playlistLastPlayedSeconds('2026-10-28T05:34:00Z'),expected);
  assert.equal(playlistLastPlayedSeconds(expected),expected);
  const snapshot={exportedAt:null,folders:['Folder'],playlists:[{id:'p1',name:'Playlist',folder:'Folder',path:'Folder',items:['a']}],tracks:{a:{title:'Song',artist:'Artist',album:'Album',persistentId:'AA'}}};
  const [meta]=buildPlaylistMetaRows(snapshot,[{id:'TR1',apple_pid:'AA',title:'Song',artist:'Artist',album:'Album',in_library:1,last_played:'2026-10-28T12:34'}]);
  assert.ok(Number.isNaN(meta.lastPlayedMs),'member playback must not become playlist LP');
  assert.equal(meta.metadata.find(item=>item.title==='Lần nghe cuối')?.text,'-'); 
  const sessionPlayedAt=Date.parse('2026-10-29T08:15:00Z')/1000;
  const sessionSnapshot={...snapshot,playlists:[{...snapshot.playlists[0],usageSessions:1,usageDepthSum:0.2,usageLastPlayedAt:sessionPlayedAt}]};
  const [sessionMeta]=buildPlaylistMetaRows(sessionSnapshot,[{id:'TR1',apple_pid:'AA',title:'Song',artist:'Artist',album:'Album',in_library:1,last_played:'2026-11-01T00:00:00Z'}]);
  assert.equal(sessionMeta.lastPlayedMs,sessionPlayedAt*1000,'playlist session timestamp wins over a newer play of a member from another source');
});
test('Loved playlists sort by newest last play and keep undated rows stable at the end',()=>{
  const rows=[
    {id:'undated-a',lastPlayedMs:0},
    {id:'older',lastPlayedMs:100},
    {id:'newest',lastPlayedMs:300},
    {id:'undated-b',lastPlayedMs:NaN},
    {id:'middle',lastPlayedMs:200},
  ];
  assert.deepEqual(sortPlaylistRowsByLastPlayed(rows).map(row=>row.id),['newest','middle','older','undated-a','undated-b']);
});
test('the Apple Music Favourite Songs playlist is recognized and hidden globally',()=>{
  for(const name of ['Favourite Songs','Favorite Songs','Bài Hát Yêu Thích','Bai Hat Yeu Thich']) {
    assert.equal(isFavouriteSongsPlaylist({name}),true);
    assert.equal(isGloballyHiddenPlaylist({name}),true);
  }
  assert.equal(isFavouriteSongsPlaylist({name:'Favourite Albums'}),false);
  assert.equal(isGloballyHiddenPlaylist({name:'Favourite Albums'}),false);
  const native={exportedAt:null,folders:['Apple Music'],playlists:[
    {id:'fav',name:'Bài Hát Yêu Thích',folder:'Apple Music',path:'Apple Music',favourite:false,items:['live']},
  ],tracks:{live:{title:'Live membership'}}};
  const merged=mergePlaylistSnapshotMetadata(native,{exportedAt:null,folders:[],playlists:[],tracks:{}});
  assert.equal(merged.playlists[0].favourite,true);
});
test('internal Music queue playlists never enter Loved playlist or global display',()=>{
  for(const playlist of [
    {id:'queue-a',name:'Sổ Nghe Nhạc Queue',description:'',favourite:true},
    {id:'queue-b',name:'Renamed queue',description:'com.minlab.musicstats.queue.b',favourite:true},
  ]) {
    assert.equal(isInternalTemporaryQueuePlaylist(playlist),true);
    assert.equal(isGloballyHiddenPlaylist(playlist),true);
    assert.deepEqual(lovedPlaylists({playlists:[playlist]}),[]);
  }
  assert.equal(isInternalTemporaryQueuePlaylist({name:'Sổ Nghe Nhạc'}),false);
});
test('configured Favourite playlists are recognized across web and native snapshots',()=>{
  assert.equal(isConfiguredFavouritePlaylist({id:'89F83E8D89566637'}),true);
  assert.equal(isConfiguredFavouritePlaylist({id:'18393980904464906316'}),true);
  assert.equal(isConfiguredFavouritePlaylist({id:'unrelated'}),false);
  const unique=[{id:'new-device-id',name:'  M01 old  melodeath metal '}];
  assert.deepEqual([...configuredFavouritePlaylistMatches(unique)],['NEW-DEVICE-ID'],'one folded-name candidate bridges a new device id');
  assert.equal(configuredFavouritePlaylistMatches([{id:'a',name:'M01 OLD MELODEATH METAL'},{id:'b',name:'m01 old melodeath metal'}]).size,0,'ambiguous fallback names are refused');
  assert.deepEqual([...configuredFavouritePlaylistMatches([{id:'89F83E8D89566637',name:'M01 OLD MELODEATH METAL'},{id:'other',name:'M01 OLD MELODEATH METAL'}])],['89F83E8D89566637'],'an exact configured id wins before name fallback');
  const iphone={id:'18393980904464906316',name:'M01 OLD MELODEATH METAL',folder:'03_SCREAM',path:'03_SCREAM',items:[],favourite:true,lastPlayedMs:Date.parse('2026-11-24T09:00:54Z')};
  const roster=[iphone,...Array.from({length:6},(_,index)=>({id:`p${index}`,name:`P${index}`,folder:'F',path:'F',items:[],favourite:true,lastPlayedMs:index+1}))];
  assert.equal(sortPlaylistRowsByLastPlayed(lovedPlaylists({playlists:roster})).slice(0,6)[0].id,iphone.id,'the iPhone alias participates in ordinary recency ordering without a special score');
  assert.match(playlistsSource,/filterHiddenPlaylistsForDisplay\(data\.playlists\.filter\(playlist => !hiddenPlaylist\(playlist\)\),preferences\)/,'hidden filtering remains upstream of Loved eligibility');
  assert.equal(lovedPlaylists({playlists:[{id:'active-only',name:'Frequently played',folder:'F',path:'F',items:[],lastPlayedMs:Date.now()}]}).length,0,'play activity alone never grants Loved eligibility');
});
test('native playlist snapshots never cross from iPhone to Mac',()=>{
  assert.equal(playlistSnapshotMatchesNativePlatform({source:'macOS Media Library'},'mac'),true);
  assert.equal(playlistSnapshotMatchesNativePlatform({source:'iOS Music Library'},'mac'),false);
  assert.equal(playlistSnapshotMatchesNativePlatform({source:'iOS Music Library'},'ios'),true);
  assert.equal(playlistSnapshotMatchesNativePlatform({source:'macOS Media Library'},'ios'),false);
  assert.match(playlistsSource,/if\(!playlistSnapshotMatchesNativePlatform\(saved\)\)return undefined/);
  assert.match(playlistsSource,/playlistRosterStore\.set\(PLAYLIST_ROSTER_CACHE_KEY,sanitized/);
  assert.match(playlistsSource,/if\(generation===PLAYLIST_ROSTER_VERIFIED\)playlistSnapshotStore\.removeWhere/);
});

test('ranked playlist tiles resolve device-specific IDs by unique playlist name',()=>{
  assert.match(mainSource,/const playlistByName=useMemo/);
  assert.match(mainSource,/playlistId=\{playlist\?\.id \|\| r\.id\}/);
  assert.match(mainSource,/c\.go\('playlist',playlistId\)/);
});
test('playlist metadata uses fresher native queue playback dates across Apple ID formats',()=>{
  const library=[
    {id:'TR1',apple_pid:'STALE-PID',last_played:'2026-10-20T00:00:00Z',in_library:1},
    {id:'TR2',apple_pid:'BB',in_library:1},
  ];
  const merged=mergePlaylistPlaybackDates(library,[
    {id:'170',trackID:'TR1',lastPlayed:'2026-10-31T01:00:00Z'},
    {persistentID:'00000000000000BB',lastPlayed:'2026-10-30T01:00:00Z'},
  ]);
  assert.notEqual(merged,library);
  assert.equal(merged[0].last_played,'2026-10-31T01:00:00Z');
  assert.equal(merged[1].last_played,'2026-10-30T01:00:00Z');
  assert.equal(mergePlaylistPlaybackDates(library,[]),library);
});
test('unchanged queue dates reuse the library even when its date uses lastPlayed',()=>{
  const date='2026-12-07T10:00:00Z';
  const library=[{id:'TR1',lastPlayed:date},{id:'TR2',last_played:date,lastPlayed:'2026-12-07T11:00:00Z'}];
  const queue=[{trackID:'TR1',lastPlayed:date},{trackID:'TR2',lastPlayed:'2026-12-07T10:30:00Z'}];
  for(let i=0;i<1000;i++)assert.equal(mergePlaylistPlaybackDates(library,queue),library);
  const changed=mergePlaylistPlaybackDates(library,[{trackID:'TR1',lastPlayed:'2026-12-07T12:00:00Z'}]);
  assert.notEqual(changed,library);
  assert.equal(changed[0].last_played,'2026-12-07T12:00:00Z');
  assert.equal(changed[1],library[1]);
});
test('audition groups preserve original indices and Added overrides listening status',()=>{
  const rows=[{index:0,added:false,auditionState:'played'},{index:1,added:true,auditionState:'skipped'},
    {index:2,added:false},{index:3,added:false,auditionState:'skipped'},{index:4,added:false,auditionState:'unplayed'}];
  const groups=groupPlaylistAuditions(rows,row=>row);
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([key,items])=>[key,items.map(row=>row.index)])),{added:[1],unplayed:[2,4],played:[0],skipped:[3]});
  assert.deepEqual(groupPlaylistAuditions([],row=>row),{added:[],unplayed:[],played:[],skipped:[]});
  rows[3].auditionState='played';
  assert.deepEqual(groupPlaylistAuditions(rows,row=>row).played.map(row=>row.index),[0,3]);
  rows[3].added=true;
  assert.deepEqual(groupPlaylistAuditions(rows,row=>row).added.map(row=>row.index),[1,3]);
});
test('outside-library playlist songs always use community counts, including Collection',()=>{
  const track={title:'Song'};
  for(const folder of ['_New Music','00_COLLECTION']) {
    assert.equal(playlistMetricMode(folder,track,true,false),'community');
    assert.equal(playlistMetricMode(folder,track,false,false),'waiting');
  }
  assert.equal(playlistMetricMode('_New Music',track,true,true),'community');
  assert.equal(playlistMetricMode('00_COLLECTION',track,true,true),'local');
});

test('outside-library playlist song titles use their distinct presentation tone',()=>{
  assert.match(playlistScreen,/tone=\{outsideLibrary\?'outside-library':'gray'\}/);
  assert.match(playlistScreen,/titleTone:'outside-library'/);
  assert.match(playlistScreen,/<AppleMusicArtwork rowActions tapMenu className=/);
});
test('playlist library state trusts only current native or complete-roster removal evidence',()=>{
  const track={title:'Outside',inLibrary:false};
  assert.equal(playlistTrackLibraryState(track,undefined,{id:'live-match'},true),true);
  assert.equal(playlistTrackLibraryState(track,undefined,{id:'stale-match'},true,true),false);
  assert.equal(playlistTrackLibraryState({title:'Native'}, {inLibrary:false},{id:'stale-match'},true),false);
  assert.equal(playlistTrackLibraryState({title:'Stale snapshot',inLibrary:false},{inLibrary:true},undefined,true,true),true);
  assert.equal(playlistTrackLibraryState({title:'Owned'},undefined,{id:'live-match'},true),true);
  assert.equal(playlistTrackLibraryState({title:'Mac playlist item'},{inLibrary:true},undefined,true),true);
  assert.equal(playlistTrackLibraryState({title:'Mac snapshot item',inLibrary:true},undefined,undefined,true,true),true);
  assert.equal(playlistTrackLibraryState({title:'Stale web snapshot',inLibrary:true},undefined,undefined,true),true);
  assert.equal(playlistTrackLibraryState({title:'Partial native snapshot'},undefined,undefined,true),undefined);
  assert.equal(playlistTrackLibraryState({title:'Native pending'},{inLibrary:true},undefined,false),true);
  assert.equal(playlistTrackLibraryState({title:'Pending'},undefined,undefined,false),undefined);
  assert.match(playlistScreen,/const outsideLibrary=inLibrary===false \|\| \(inLibrary!==true && libraryReady && !owned\)/);
});
test('playlist tracks resolve current library IDs by persistent ID, exact identity, then unique title and artist',()=>{
  const rows=[{id:'TR1',apple_pid:'PID1',title:'Renamed',artist:'Artist',album:'Album',in_library:1},
    {id:'TR2',apple_pid:'PID2',title:'Removed',artist:'Artist',album:'Album',in_library:0},
    {id:'TR3',title:'Online',artist:'Artist',album:'Album',in_library:1}];
  const find=playlistLibraryIndex(rows);
  assert.equal(find({persistentId:'PID1',title:'Old name'})?.id,'TR1');
  assert.equal(playlistLibraryIndex([{id:'TRHEX',apple_pid:'00000000000000BB',title:'Hex',in_library:1}])({persistentId:'187',title:'Old name'})?.id,'TRHEX');
  assert.equal(find({persistentId:'PID2',title:'Removed',artist:'Artist',album:'Album'}),undefined);
  assert.equal(find({title:'Online',artist:'ARTIST',album:'Album',inLibrary:false})?.id,'TR3');
  assert.equal(find({title:'Online',artist:'Artist',album:'Different album'})?.id,'TR3');
  assert.equal(playlistLibraryIndex([{id:'TR5',title:'The Jester Race',artist:'In Flames',album_artist:'In Flames',album:'The Jester Race (Black Ash-Inheritance Version)',in_library:1}])({title:'The Jester Race',artist:'In Flames',album:'The Jester Race'})?.id,'TR5');
  assert.equal(playlistLibraryIndex([...rows,{...rows[2],id:'TR4'}])({title:'Online',artist:'Artist',album:'Album'}),undefined);
});

test('playlist view model reconciles server rows with the current native library identity',()=>{
  assert.match(vmSource,/const playlistLibrary = o\.playlistLibrary\?\.map\(\(row: Any\) => \{[\s\S]*?const t = withNativeState\(index\.tracks\[row\.id\] \|\| row\)/);
});

test('live Mac library membership overrides stale removed flags before every detail aggregate',()=>{
  assert.match(vmSource,/const withNativeState = \(track: Any\) => \{[\s\S]*?in_library: 1,[\s\S]*?gone: false,[\s\S]*?outsideLibrary: false,[\s\S]*?unmatched: false/);
  assert.match(vmSource,/const metadataRows = D\.metadataRows\.map\(withNativeState\);[\s\S]*?metadataIndex\(metadataRows/);
  assert.match(vmSource,/const t = withNativeState\(index\.tracks\[r\.tid\]\);[\s\S]*?r\.gone = t\.in_library === 0/);
  assert.match(vmSource,/last_played: latestLastPlayed\(track\.last_played, track\.lastPlayed, native\.last_played/);
  assert.match(vmSource,/D\.detailSongHistory\?\.rows[\s\S]*?rememberPlay\(r\.track_id, r\.lastPlayedAt\)/);
  assert.match(vmSource,/const artistTracks=Object\.values\(index\.tracks\)/);
});

test('song menu finds each containing playlist by persistent ID or exact metadata',()=>{
  const snapshot={exportedAt:null,folders:['Folder'],playlists:[
    {id:'p1',name:'By PID',folder:'Folder',path:'Folder',items:['a','a']},
    {id:'p2',name:'By metadata',folder:'Folder',path:'Folder',items:['b']},
    {id:'p2-duplicate',name:'By metadata',folder:'Folder',path:'Folder',items:['b']},
    {id:'p3',name:'Different album',folder:'Folder',path:'Folder',items:['c']},
    {id:'n',name:'N_Sad melodic death metal',folder:'Folder',path:'Folder',items:['b']},
    {id:'m',name:'M_Artist',folder:'Folder',path:'Folder',items:['b']},
    {id:'test',name:'Test',folder:'Folder',path:'Folder',items:['b']},
    {id:'plt',name:'M01 Artist Plt',folder:'Folder',path:'Folder',items:['b']},
    {id:'spl',name:'Morning SPL Mix',folder:'Folder',path:'Folder',items:['b']},
  ],tracks:{
    a:{title:'Renamed',artist:'Artist',album:'Album',persistentId:'PID1'},
    b:{title:'Song',artist:'ARTIST',album:'Album'},
    c:{title:'Song',artist:'Artist',album:'Other'},
  }};
  assert.deepEqual(playlistsContainingTrack(snapshot,{title:'Song',artist:'Artist',album:'Album',persistentId:'pid1'}).map(playlist=>playlist.id),['p1','p2','n','m','test','plt','spl']);
  assert.deepEqual(playlistsContainingTrack(snapshot,{title:'Song',artist:'Artist',album:'Album'}).map(playlist=>playlist.id),['p2','n','m','test','plt','spl']);
  assert.deepEqual(playlistsContainingTrack(snapshot,{title:'Song',artist:'Artist'}).map(playlist=>playlist.id),['p2','p3','n','m','test','plt','spl']);
});

test('playlist detail counts inclusion in one roster pass while excluding Plt, Spl, Test, N_ and M_ names',()=>{
  const snapshot={exportedAt:null,folders:['Folder'],playlists:[
    {id:'ordinary',name:'Metal Collection',folder:'Folder',path:'Folder',items:['a','a']},
    {id:'pid',name:'Journey',folder:'Folder',path:'Folder',items:['b']},
    {id:'sad-a',name:'N_Sad melodic death metal',folder:'Folder',path:'Folder',items:['a']},
    {id:'sad-b',name:'N_Sad melodic death metal',folder:'Folder',path:'Folder',items:['a']},
    {id:'test',name:'Test',folder:'Folder',path:'Folder',items:['a']},
    {id:'plt',name:'M01 In Flames Plt',folder:'Folder',path:'Folder',items:['a']},
    {id:'spl',name:'Morning SPL Mix',folder:'Folder',path:'Folder',items:['a']},
    {id:'other',name:'Other',folder:'Folder',path:'Folder',items:['c']},
  ],tracks:{
    a:{title:'Song',artist:'Artist',album:'Album',persistentId:'PID1'},
    b:{title:'Renamed',artist:'Artist',album:'Album',persistentId:'PID1'},
    c:{title:'Song',artist:'Artist',album:'Other'},
  }};
  assert.deepEqual(playlistInclusionCounts(snapshot,[
    {title:'Song',artist:'Artist',album:'Album',persistentId:'pid1'},
    {title:'Song',artist:'Artist'},
    {title:'Unknown',artist:'Artist'},
  ],['plt','spl'],['test'],['n_','m_']),[2,2,0]);
  assert.match(playlistScreen,/const playlistCountMetadata=buildPlaylistCountMetadata\(includedPlaylistCount\)!/);
  assert.match(playlistScreen,/findIndex\(\(item:any\)=>item\.title==='Thêm vào thư viện'\)[\s\S]*?if\(includedPlaylistCount>0\)sourceMetadata\.splice\(addedIndex\+1,0,playlistCountMetadata\)/);
  assert.match(playlistScreen,/const visibleMetadata=includedPlaylistCount>0\?\[\.\.\.metadata,playlistCountMetadata\]:metadata/);
});

test('Included playlists sort numeric names first, then natural Vietnamese name and id without rank influence',()=>{
  const playlists=[
    {id:'m',name:'M01',folder:'Folder',path:'Folder',items:[]},
    {id:'ten',name:'10',folder:'Folder',path:'Folder',items:[]},
    {id:'best-z',name:'_Best',folder:'Folder',path:'Folder',items:[]},
    {id:'two',name:'2',folder:'Folder',path:'Folder',items:[]},
    {id:'n',name:'N_',folder:'Folder',path:'Folder',items:[]},
    {id:'one',name:'01',folder:'Folder',path:'Folder',items:[]},
    {id:'best-a',name:'Best',folder:'Folder',path:'Folder',items:[]},
  ];
  assert.deepEqual(sortIncludedPlaylists(playlists).map(playlist=>playlist.id),['one','two','ten','best-a','best-z','m','n']);
});

test('playlist sorting preserves duplicates, source order and puts missing years last',()=>{
  const rows=[{index:0,track:{title:'Z',year:2001}},{index:1,track:{title:'A',year:2024}},{index:2,track:{title:'A'}},{index:3,track:{title:'A',year:2024}}];
  assert.deepEqual(sortPlaylistRows(rows,'Tên bài').map(x=>x.index),[1,2,3,0]);
  assert.deepEqual(sortPlaylistRows(rows,'Năm mới nhất').map(x=>x.index),[1,3,0,2]);
  assert.deepEqual(sortPlaylistRows(rows,'Thứ tự gốc').map(x=>x.index),[0,1,2,3]);
  assert.deepEqual(rows.map(x=>x.index),[0,1,2,3]);
});

test('all-time playlist Content uses calibrated power .75 with plus ten',()=>{
  const make=(id,count)=>({id,name:`Playlist ${count}`,folder:'00_COLLECTION',path:'00_COLLECTION',items:Array.from({length:count},(_,i)=>`${id}-${i}`)});
  const playlists=[make('p4',4),make('p20',20)];
  const tracks={},library=[];
  for(const playlist of playlists)for(const item of playlist.items){
    tracks[item]={title:item,artist:'Artist',album:'Album',persistentId:item};
    library.push({id:item,apple_pid:item,title:item,artist:'Artist',album:'Album',in_library:1,plays:31,last_played:new Date().toISOString(),duration_s:180});
  }
  const rows=buildPlaylistRankRows({exportedAt:null,folders:['00_COLLECTION'],playlists,tracks},library,10);
  const four=rows.find(row=>row.id==='p4'),twenty=rows.find(row=>row.id==='p20');
  assert.ok(four&&twenty);
  assert.ok(Math.abs(four.referenceScore-Math.pow(30,.25)*124/Math.pow(14,.75))<1e-9);
  assert.ok(Math.abs(twenty.referenceScore-620/Math.sqrt(30))<1e-9);
  assert.deepEqual([twenty.score,four.score],[content(620,20)*.5,content(124,4)*.5]);
  assert.match(four.explanation,/Điểm 50\/50/);
  assert.match(four.explanation,/50% Usage \+ 50% chất lượng nội dung/);
  assert.doesNotMatch(four.explanation,/recency\^1,5/);
  assert.equal(four.metadata.some(item=>item.title==='Recency ranking'),false);
  assert.equal(four.explanation.includes('(số bài + 10)^0,75'),true);
});

test('all-time ranking deduplicates playlist membership by canonical track identity',()=>{
  const items=['a','a-copy','b','c','d','e'];
  const snapshot={exportedAt:null,folders:['Folder'],playlists:[
    {id:'dedupe',name:'Dedupe',folder:'Folder',path:'Folder',items},
  ],tracks:{
    a:{title:'Same',artist:'Artist',album:'Album',persistentId:'PIDA'},
    'a-copy':{title:'Same',artist:'Artist',album:'Album',persistentId:'PIDA'},
    b:{title:'B',artist:'Artist',album:'Album',persistentId:'PIDB'},
    c:{title:'C',artist:'Artist',album:'Album',persistentId:'PIDC'},
    d:{title:'D',artist:'Artist',album:'Album',persistentId:'PIDD'},
    e:{title:'E',artist:'Artist',album:'Album',persistentId:'PIDE'},
  }};
  const library=['PIDA','PIDB','PIDC','PIDD','PIDE'].map((pid,index)=>({
    id:`TR${index}`,apple_pid:pid,title:index?'BCDE'[index-1]:'Same',artist:'Artist',album:'Album',in_library:1,plays:60,duration_s:180,
  }));
  const [row]=buildPlaylistRankRows(snapshot,library,10);
  assert.equal(row.trackCount,5);
  assert.equal(row.effectivePlays,300);
  assert.equal(row.avg,60);
});

test('equal all-time ranks use normalized playlist name then stable id, never roster order',()=>{
  const make=(id,name)=>({id,name,folder:'Folder',path:'Folder',items:Array.from({length:5},(_,index)=>`${id}-${index}`)});
  const playlists=[make('z','Zulu'),make('a','Alpha')];
  const tracks={},library=[];
  for(const playlist of playlists)for(const item of playlist.items){
    tracks[item]={title:item,artist:'Artist',album:'Album',persistentId:item};
    library.push({id:item,apple_pid:item,in_library:1,plays:60,duration_s:180});
  }
  const snapshot={exportedAt:null,folders:['Folder'],playlists,tracks};
  assert.deepEqual(buildPlaylistRankRows(snapshot,library,10).map(row=>row.name),['Alpha','Zulu']);
  assert.deepEqual(buildPlaylistRankRows({...snapshot,playlists:[...playlists].reverse()},library,10).map(row=>row.name),['Alpha','Zulu']);
});

test('all-time rank is unaffected by last played while 15-day rank stays based on plays',()=>{
  const playlists=['old','recent'].map(id=>({id,name:id,folder:'Folder',path:'Folder',items:Array.from({length:20},(_,i)=>`${id}-${i}`)}));
  const tracks={},library=[],period=[];
  for(const playlist of playlists)for(const item of playlist.items){
    tracks[item]={title:item,artist:'Artist',album:'Album',persistentId:item};
    library.push({id:item,apple_pid:item,in_library:1,plays:playlist.id==='old'?60:31,duration_s:180,last_played:playlist.id==='old'?'2020-01-01T00:00:00Z':new Date().toISOString()});
    period.push({track_id:item,plays:playlist.id==='old'?1:2});
  }
  const snapshot={exportedAt:null,folders:['Folder'],playlists,tracks};
  const allTime=buildPlaylistRankRows(snapshot,library);
  assert.deepEqual(allTime.map(row=>[row.id,row.score]),[['old',100],['recent',0]]);
  assert.deepEqual(allTime.map(row=>row.allTimeRank),[1,2]);
  assert.deepEqual(buildPlaylistRankRows(snapshot,library.map(row=>({...row,last_played:undefined}))).map(row=>[row.id,row.score]),[['old',100],['recent',0]]);
  const recent=buildPlaylistPeriodRows(snapshot,library,period);
  assert.deepEqual(recent.map(row=>[row.id,row.score]),[['recent',40],['old',20]]);
  assert.deepEqual(recent.map(row=>[row.rank,row.allTimeRank]),[[1,2],[2,1]]);
  assert.equal(buildPlaylistPeriodRows(snapshot,library,period,1)[0].allTimeRank,2);
  assert.ok(recent.every(row=>row.metadata.some(item=>item.title==='Recency ranking')));
});

test('playlist rank uses fixed fifty-fifty weights immediately without a day ramp',()=>{
  const make=(id,name,plays,usageSessions,usageDepthSum)=>({id,name,folder:'Folder',path:'Folder',usageSessions,usageDepthSum,usageActivity:[...Array.from({length:usageSessions},(_,i)=>Date.parse(`2026-11-${String(i+1).padStart(2,'0')}T12:00:00Z`)/1000),Date.now()/1000],usageTrackDays:Object.fromEntries(Array.from({length:usageSessions},(_,i)=>[`2026-11-${String(i+1).padStart(2,'0')}`,Math.max(2,Math.round(5*usageDepthSum/usageSessions))])),usageDays:Object.fromEntries(Array.from({length:usageSessions},(_,i)=>[`2026-11-${String(i+1).padStart(2,'0')}`,usageDepthSum/usageSessions])),
    items:Array.from({length:5},(_,index)=>`${id}-${index}`),plays});
  const rank=(sessions)=>{
    const playlists=[make('strong','Strong content',100,sessions,sessions*.2),make('used','Actually used',50,sessions,sessions)];
    const tracks={},library=[];
    for(const playlist of playlists)for(const item of playlist.items){
      tracks[item]={title:item,artist:'Artist',album:'Album',persistentId:item};
      library.push({id:item,apple_pid:item,in_library:1,plays:playlist.plays,duration_s:180});
    }
    return buildPlaylistRankRows({exportedAt:null,folders:['Folder'],playlists,tracks},library,10);
  };
  const early=rank(1);
  assert.equal(early[0].id,'strong');
  assert.match(early.find(row=>row.id==='used').explanation,/50% Usage/);
  assert.ok(early[0].score>content(500,5)*.5);
  assert.ok(Math.abs(early[1].score-(content(250,5)*.5+10*Math.log1p(.1)))<1e-9);
  const mature=rank(12);
  assert.equal(mature.length,2);
  assert.ok(Math.abs(mature.find(r=>r.id==='used').score-(content(250,5)*.5+10*Math.log1p(1.2)))<1e-9);
});

test('playlist ranks use effective bonus metrics while preserving raw audit values and cache invalidation',()=>{
  const playlists=['raw','bonus'].map(id=>({id,name:id,folder:'Folder',path:'Folder',items:Array.from({length:20},(_,i)=>`${id}-${i}`)}));
  const tracks={},library=[];
  for(const playlist of playlists)for(const item of playlist.items){
    tracks[item]={title:item,artist:'Artist',album:'Album',persistentId:item,duration:180};
    const bonus=playlist.id==='bonus';
    library.push({id:item,apple_pid:item,in_library:1,rawPlays:bonus?10:20,bonusPlays:bonus?20:0,effectivePlays:bonus?30:20,duration_s:180,
      rawDurationMs:(bonus?10:20)*180_000,effectiveDurationMs:bonus?60_000:20*180_000});
  }
  const snapshot={exportedAt:null,folders:['Folder'],playlists,tracks};
  const allTime=buildPlaylistRankRows(snapshot,library);
  assert.deepEqual(allTime.map(row=>row.id),['bonus','raw']);
  assert.deepEqual([allTime[0].rawPlays,allTime[0].effectivePlays],[200,600]);
  assert.equal(allTime[0].effectiveHours,20/60,'supplied effective duration is aggregated once, not multiplied by plays');

  const period=library.map((row,index)=>({track_id:row.id,rawPlays:index<20?3:2,bonusPlays:index<20?0:2,effectivePlays:index<20?3:4,
    duration_s:180,rawDurationMs:(index<20?3:2)*180_000,effectiveDurationMs:index<20?3*180_000:60_000}));
  const periodRank=buildPlaylistPeriodRows(snapshot,library,period);
  assert.deepEqual(periodRank.map(row=>row.id),['bonus','raw']);
  assert.equal(periodRank[0].effectiveHours,20/60);
  assert.equal(periodRank[0].rawPlays,40);

  for(const row of library)if(row.id.startsWith('bonus-'))row.effectivePlays=row.rawPlays;
  for(const row of period)if(row.track_id.startsWith('bonus-'))row.effectivePlays=row.rawPlays;
  assert.equal(buildPlaylistRankRows(snapshot,library)[0].id,'raw','disabled awards remain auditable but no longer affect effective rank');
  assert.equal(buildPlaylistPeriodRows(snapshot,library,period)[0].id,'raw','period cache invalidates when effective contribution changes');
});

test('playlist derived cache shares full-roster scans and invalidates same-object content edits',()=>{
  const snapshot={exportedAt:'2026-11-27T00:00:00Z',folders:['Folder'],playlists:[
    {id:'p1',name:'First',folder:'Folder',path:'Folder',items:['a','b','c']},
  ],tracks:{
    a:{title:'A',artist:'Artist',album:'Album',persistentId:'A'},
    b:{title:'B',artist:'Artist',album:'Album',persistentId:'B'},
    c:{title:'C',artist:'Artist',album:'Album',persistentId:'C'},
    d:{title:'D',artist:'Artist',album:'Album',persistentId:'D'},
  }};
  const library=[
    {id:'a',apple_pid:'A',title:'A',artist:'Artist',album:'Album',in_library:1,plays:60,duration_s:180,last_played:'2026-11-26T00:00:00Z'},
    {id:'b',apple_pid:'B',title:'B',artist:'Artist',album:'Album',in_library:1,plays:40,duration_s:180,last_played:'2026-11-26T00:00:00Z'},
    {id:'c',apple_pid:'C',title:'C',artist:'Artist',album:'Album',in_library:1,plays:40,duration_s:180,last_played:'2026-11-26T00:00:00Z'},
    {id:'d',apple_pid:'D',title:'D',artist:'Artist',album:'Album',in_library:1,plays:20,duration_s:180,last_played:'2026-11-26T00:00:00Z'},
  ];
  const period=[{track_id:'a',plays:2},{track_id:'b',plays:1},{track_id:'c',plays:1}];
  const before=playlistDerivedCacheDiagnostics();
  const firstRank=buildPlaylistRankRows(snapshot,library,1000);
  buildPlaylistMetaRows(snapshot,library);
  buildPlaylistPeriodRows(snapshot,library,period,1000);
  const shared=playlistDerivedCacheDiagnostics();
  assert.equal(shared.statsBuilds-before.statsBuilds,1,'recency and all-time stats share one membership scan');
  assert.ok(shared.statsHits-before.statsHits>=2,'meta/period reuse the shared stats');
  const rankEntries=playlistDerivedCacheDiagnostics().rankEntries;
  assert.deepEqual(buildPlaylistRankRows(structuredClone(snapshot),structuredClone(library),1000)[0],firstRank[0],
    'equal content preserves the derived rank when transport creates new objects');
  assert.equal(playlistDerivedCacheDiagnostics().rankEntries,rankEntries,'equal content reuses the cached base ranking');
  library[0].plays=10;
  const editedMetric=buildPlaylistRankRows(snapshot,library,1000)[0];
  assert.notEqual(editedMetric.avg,firstRank[0].avg,'same-array metric edits invalidate');
  snapshot.playlists[0].items[0]='d';
  assert.notEqual(buildPlaylistRankRows(snapshot,library,1000)[0].avg,editedMetric.avg,'same-count membership edits are re-derived');
  assert.equal(buildPlaylistRankRows(snapshot,library,1000,new Set(['p1'])).length,0,'exclude edits invalidate ranks');
  const previousStorage=window.localStorage;
  window.localStorage={getItem:key=>key==='music-stats:playlist-rank-keywords:v1'
    ?JSON.stringify([{keyword:'First',enabled:true,match:'exact'}]):null,setItem:()=>{},removeItem:()=>{}};
  try { assert.equal(buildPlaylistRankRows(snapshot,library,1000).length,0,'keyword edits invalidate ranks'); }
  finally { window.localStorage=previousStorage; }
});

test('15-day playlist ranking aggregates listened library tracks and ignores duplicate playlist items',()=>{
  const snapshot={exportedAt:null,folders:['00_COLLECTION'],playlists:[
    {id:'p1',name:'First',folder:'00_COLLECTION',path:'00_COLLECTION',items:['a','a','b']},
    {id:'p2',name:'Second',folder:'00_COLLECTION',path:'00_COLLECTION',items:['c']},
  ],tracks:{
    a:{title:'A',artist:'Artist',album:'Album',persistentId:'PIDA'},
    b:{title:'B',artist:'Artist',album:'Album',persistentId:'PIDB'},
    c:{title:'C',artist:'Artist',album:'Album',persistentId:'PIDC'},
  }};
  const library=[
    {id:'TRA',apple_pid:'PIDA',title:'A',artist:'Artist',album:'Album',in_library:1,plays:4,duration_s:180},
    {id:'TRB',apple_pid:'PIDB',title:'B',artist:'Artist',album:'Album',in_library:1,plays:2,duration_s:240},
    {id:'TRC',apple_pid:'PIDC',title:'C',artist:'Artist',album:'Album',in_library:1,plays:3,duration_s:300},
  ];
  const rows=buildPlaylistPeriodRows(snapshot,library,[{track_id:'TRA',plays:4},{track_id:'TRB',plays:2},{track_id:'TRC',plays:3}],10);
  assert.deepEqual(rows.map(row=>[row.id,row.rank,row.v,row.trackCount]),[['p1',1,'6x',2],['p2',2,'3x',1]]);
  assert.ok(rows.every(row=>row.allTimeRank===undefined));
  assert.deepEqual(rows[0].metadata.slice(0,5).map(item=>item.title),['Level ranking','Điểm ranking','Recency ranking','Số bài','Play Average']);
  assert.equal(rows[0].metadata[0].text,'L0');
  assert.equal(rows[0].metadata[4].text,'3x');
});

test('all-time history starts a separate scoring generation without deleting old ranks',()=>{
  const oldKey='music-stats:playlist-rank-history:v1',newKey='music-stats:playlist-rank-history:v2';
  const oldHistory=JSON.stringify([{period:'T01/20',rows:[{id:'p1',name:'Playlist',rank:5}]}]);
  const store=new Map([[oldKey,oldHistory]]);
  const previous=window.localStorage;
  window.localStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
  try {
    const items=Array.from({length:20},(_,i)=>`t${i}`);
    const tracks=Object.fromEntries(items.map(id=>[id,{title:id,persistentId:id}]));
    const snapshot={exportedAt:null,folders:['Folder'],playlists:[{id:'p1',name:'Playlist',folder:'Folder',path:'Folder',items}],tracks};
    const library=items.map(id=>({id,apple_pid:id,in_library:1,plays:31}));
    const [row]=buildPlaylistRankRows(snapshot,library,10,undefined,true);
    assert.equal(row.change,undefined);
    assert.equal(row.bestRank,undefined);
    assert.equal(store.get(oldKey),oldHistory);
    assert.equal(JSON.parse(store.get(newKey))[0].rows[0].rank,1);
  } finally { window.localStorage=previous; }
});

test('period playlist rows persist and expose all-time rank movement',()=>{
  const key='music-stats:playlist-rank-history:v2';
  const store=new Map();
  const previous=window.localStorage;
  window.localStorage={getItem:name=>store.get(name)||null,setItem:(name,value)=>store.set(name,value),removeItem:name=>store.delete(name)};
  try {
    const ids=Array.from({length:10},(_,index)=>`t${index}`);
    const tracks=Object.fromEntries(ids.map(id=>[id,{title:id,persistentId:id}]));
    const playlists=[
      {id:'p1',name:'First',folder:'Folder',path:'Folder',items:ids.slice(0,5)},
      {id:'p2',name:'Second',folder:'Folder',path:'Folder',items:ids.slice(5)},
    ];
    const library=(firstPlays,secondPlays)=>ids.map((id,index)=>({id,apple_pid:id,in_library:1,plays:index<5?firstPlays:secondPlays}));
    const period=ids.map(id=>({track_id:id,plays:1}));
    buildPlaylistPeriodRows({exportedAt:'2026-10-31T00:00:00Z',folders:['Folder'],playlists,tracks},library(80,60),period,10,undefined,true);
    const rows=buildPlaylistPeriodRows({exportedAt:'2026-11-03T00:00:00Z',folders:['Folder'],playlists,tracks},library(60,90),period,10,undefined,true);
    const first=rows.find(row=>row.id==='p1');
    assert.equal(first.allTimeRank,2);
    assert.equal(first.bestRank,1);
    assert.equal(first.change,-1);
    assert.equal(JSON.parse(store.get(key)).length,2);
  } finally { window.localStorage=previous; }
});

test('playlist rank movement compares with the latest prior period instead of the historical best',()=>{
  const key='music-stats:playlist-rank-history:v2';
  const store=new Map([[key,JSON.stringify([
    {period:'T09/26',rows:[{id:'p1',name:'Playlist',rank:7}]},
    {period:'T10/26',rows:[{id:'p1',name:'Playlist',rank:23}]},
  ])]]);
  const previous=window.localStorage;
  window.localStorage={getItem:name=>store.get(name)||null,setItem:(name,value)=>store.set(name,value),removeItem:name=>store.delete(name)};
  try {
    const items=Array.from({length:20},(_,index)=>`t${index}`);
    const tracks=Object.fromEntries(items.map(id=>[id,{title:id,persistentId:id}]));
    const snapshot={exportedAt:'2026-11-05T00:00:00Z',folders:['Folder'],playlists:[{id:'p1',name:'Playlist',folder:'Folder',path:'Folder',items}],tracks};
    const [row]=buildPlaylistRankRows(snapshot,items.map(id=>({id,apple_pid:id,in_library:1,plays:31})),10);
    assert.equal(row.rank,1);
    assert.equal(row.bestRank,23);
    assert.equal(row.change,22);
    assert.equal(row.comparison,'T10/26');
  } finally { window.localStorage=previous; }
});

test('playlist detail keeps its last snapshot and uses the newest Stats or Apple Music last played value',()=>{
  assert.equal(peekPlaylistSnapshot(),null);
  assert.match(playlistScreen,/useState<PlaylistSnapshot\|null>\(\(\)=>peekPlaylistSnapshot\(\)\)/);
  assert.match(playlistScreen,/\[owned\.last_played,nativeLibraryPlayedAt\][\s\S]*\.map\(playlistLastPlayedSeconds\)[\s\S]*\.sort\(\(a,b\)=>b-a\)\[0\]/);
  const [merged]=mergePlaylistPlaybackDates(
    [{id:'TR1',apple_pid:'PID1',last_played:'2026-11-01T00:00:00Z'}],
    [{trackID:'TR1',persistentID:'PID1',lastPlayed:'2026-11-02T00:00:00Z'}],
  );
  assert.equal(merged.last_played,'2026-11-02T00:00:00Z');
  assert.doesNotMatch(playlistScreen,/recentPlayStarts\?\.\[persistentId\]/);
  assert.match(playlistScreen,/shortcut-heading shortcut-heading-link/);
  assert.match(playlistScreen,/c\.go\('playlist',playlist\.id\)/);
  assert.match(playlistScreen,/lastPlayed=library-v2/);
  assert.match(playlistScreen,/fetchJson\(historyPath\)\.data/);
  assert.doesNotMatch(playlistScreen,/fetchJson\(historyPath,true\)/);
});

test('playlist snapshots reject empty or incomplete responses before replacing good data',()=>{
  const valid={exportedAt:'2026-10-22T00:00:00Z',folders:['Folder'],playlists:[{id:'p1',name:'Playlist',folder:'Folder',path:'Folder',items:['t1']}],tracks:{t1:{title:'Song'}}};
  assert.equal(usablePlaylistSnapshot(valid),true);
  assert.equal(usablePlaylistSnapshot({...valid,playlists:[]}),false);
  assert.equal(usablePlaylistSnapshot({...valid,tracks:{}}),false);
  assert.equal(usablePlaylistSnapshot({...valid,playlists:[{...valid.playlists[0],items:['missing']}]}),false);
  assert.match(playlistScreen,/playlist\?\.items\.flatMap\(\(id,index\)=>data\?\.tracks\[id\]&&!isArchivedSong\(data.tracks\[id\]\)\?/);
  assert.match(playlistScreen,/history\/song-ranks\?ids=/);
  assert.match(playlistScreen,/sort\(\)\.slice\(0,80\)/);
});

test('native playlist metadata keeps an explicit unfavourite authoritative after relaunch',()=>{
  const bundled={exportedAt:'2026-10-02T00:00:00Z',folders:['03_SCREAM'],playlists:[
    {id:'799E5845AB5F2C63',name:'M01 In Flames Plt',folder:'03_SCREAM',path:'03_SCREAM',favourite:true,items:['old']},
    {id:'24E655506779E2E3',name:'M01 Atavistia Plt',folder:'03_SCREAM',path:'03_SCREAM',favourite:true,items:['old-2']},
  ],tracks:{old:{title:'Old'},'old-2':{title:'Old 2'}}};
  const native={exportedAt:'2026-10-31T00:00:00Z',folders:['Apple Music'],playlists:[
    {id:BigInt('0x799E5845AB5F2C63').toString(),name:'M01 In Flames Plt',folder:'Apple Music',path:'Apple Music',favourite:false,items:['live']},
  ],tracks:{live:{title:'Live membership'}}};
  const metadata=mergePlaylistSnapshotMetadata(native,bundled);
  const matched=metadata.playlists.find(playlist=>playlist.name==='M01 In Flames Plt');
  assert.equal(matched.favourite,false);
  assert.deepEqual(matched.items,['live']);
  assert.ok(metadata.playlists.some(playlist=>playlist.name==='M01 Atavistia Plt'&&playlist.favourite));
});

test('playlist metadata restores only missing track library flags from the bundled snapshot',()=>{
  const bundled={exportedAt:'2026-10-02T00:00:00Z',folders:[],playlists:[],tracks:{
    battles:{title:'The End',artist:'In Flames',album:'Battles',persistentId:'AA',inLibrary:false},
    clayman:{title:'Only for the Weak',artist:'In Flames',album:'Clayman',persistentId:'BB',inLibrary:true},
  }};
  const current={exportedAt:'2026-11-18T00:00:00Z',folders:[],playlists:[],tracks:{
    renamed:{title:'The End',artist:'In Flames',album:'Battles',persistentId:'AA'},
    explicit:{title:'Only for the Weak',artist:'In Flames',album:'Clayman',persistentId:'BB',inLibrary:false},
  }};
  const metadata=mergePlaylistSnapshotMetadata(current,bundled);
  assert.equal(metadata.tracks.renamed.inLibrary,false);
  assert.equal(metadata.tracks.explicit.inLibrary,false,'current explicit membership must remain authoritative');
});

test('native playlist metadata retains hidden Best album tracks from the fallback snapshot',()=>{
  const bundled={exportedAt:'2026-10-02T00:00:00Z',folders:['99_ARCHIVE'],playlists:[],bestAlbumPlaylist:{id:'best',name:'__Best albums',folder:'99_ARCHIVE',path:'99_ARCHIVE',items:['best-track']},tracks:{
    'best-track':{title:'Album opener',artist:'Band',albumArtist:'Band',album:'Best record',persistentId:'OLD'},
  }};
  const native={exportedAt:'2026-11-25T00:00:00Z',folders:['Apple Music'],playlists:[{id:'live',name:'Visible',folder:'Apple Music',path:'Apple Music',items:['live-track']}],tracks:{
    'live-track':{title:'Visible song',artist:'Band',album:'Other record',persistentId:'NEW'},
  }};
  const metadata=mergePlaylistSnapshotMetadata(native,bundled);
  assert.equal(metadata.bestAlbumPlaylist.name,'__Best albums');
  assert.equal(metadata.tracks['best-track'].album,'Best record');
});

test('native playlist loading renders local data before an optional server metadata repair',async()=>{
  const originalFetch=globalThis.fetch;
  globalThis.fetch=()=>{throw new Error('remote HTTP must not be used by local Star Up playlists');};
  try {
    const local=await loadLocalStarUpPlaylistSnapshot();
    // This unit imports the browser build without a native bridge. A missing
    // verified rule projection must defer Star Up instead of using bundled,
    // potentially stale Rating/Best-album membership.
    assert.equal(local,null);
  } finally { globalThis.fetch=originalFetch; }
  assert.match(playlistsSource,/export async function loadLocalStarUpPlaylistSnapshot/);
  assert.match(playlistsSource,/const saved=savedPlaylistSnapshot\(\)/);
  assert.match(playlistsSource,/mirroredPlaylistProjection\(\)/);
  assert.match(playlistsSource,/if\(saved\)[\s\S]*?return initial/);
  assert.match(playlistsSource,/void bootstrapPlaylistRoster\(local,bundled\)/);
  assert.doesNotMatch(playlistsSource,/Promise\.all\(\[\s*bundledPlaylistSnapshot\(\),[\s\S]*?serverPlaylistSnapshot/);
});

test('native membership order wins while hidden rule playlists restore from the local projection',()=>{
  const native={exportedAt:'2026-11-26T00:00:00Z',folders:['Apple Music'],source:'iOS Music Library',playlists:[
    {id:'live',name:'Live playlist',folder:'Apple Music',path:'Apple Music',items:['b','a']},
  ],tracks:{a:{title:'A',persistentId:'A'},b:{title:'B',persistentId:'B'}}};
  const projection={exportedAt:'2026-11-26T00:00:00Z',folders:['Rules'],source:'Playlist local projection',localProjectionVersion:1,playlists:[
    {id:'stale',name:'Removed ordinary playlist',folder:'Rules',path:'Rules',items:['x']},
    {id:'rating',name:'Rating: STOP RATING',folder:'Rules',path:'Rules',items:['s']},
    {id:'best',name:'__Best albums',folder:'Rules',path:'Rules',items:['best-track']},
  ],tracks:{x:{title:'Stale'},s:{title:'Stop',persistentId:'STOP-PID'},'best-track':{title:'Best opener',persistentId:'BEST-PID'}}};
  const merged=mergePlaylistSnapshotMetadata(native,projection,false);
  assert.deepEqual(merged.playlists.map(row=>row.name),['Live playlist','Rating: STOP RATING','__Best albums']);
  assert.deepEqual(merged.playlists[0].items,['b','a']);
  assert.equal(merged.tracks.s.persistentId,'STOP-PID');
  assert.equal(merged.localProjectionVersion,1);
});

test('a partial iPhone read preserves the complete same-device roster and Aephanemer order',()=>{
  const aephanemerItems=Array.from({length:37},(_,index)=>`a-${index}`);
  // Duplicate occurrences are meaningful playlist membership and must remain.
  aephanemerItems[20]=aephanemerItems[3];
  const tracks=Object.fromEntries([...new Set(['current-1','current-2',...aephanemerItems])].map(id=>[id,{title:id,persistentId:id}]));
  const complete={exportedAt:'2026-11-26T11:12:12Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    {id:'100',name:'Current playlist',folder:'Apple Music',path:'Apple Music',items:['current-1','current-2']},
    {id:'1102474851152425574',name:'Aephanemer Plt',folder:'Apple Music',path:'Apple Music',items:aephanemerItems},
  ],tracks};
  const partial={exportedAt:'2026-11-26T12:00:00Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    {id:'100',name:'Current playlist',folder:'Apple Music',path:'Apple Music',items:['current-2','current-1']},
  ],tracks};
  assert.equal(playlistSnapshotsShareDeviceRoster(partial,complete),true);
  const merged=mergePlaylistDeviceRoster(partial,complete);
  assert.deepEqual(merged.playlists[0].items,['current-2','current-1'],'current native order wins');
  const restored=merged.playlists.find(row=>row.name==='Aephanemer Plt');
  assert.equal(restored.items.length,37);
  assert.deepEqual(restored.items,aephanemerItems,'saved order and duplicate occurrences survive offline reopen');
});

test('a partial native match cannot shrink committed playlist or Best-album membership',()=>{
  const bestItems=Array.from({length:146},(_,index)=>`best-${index}`);
  bestItems[145]=bestItems[4];
  const completeItems=['one','two','two','three'];
  const tracks=Object.fromEntries([...new Set([...bestItems,...completeItems,'new'])].map(id=>[id,{title:id,persistentId:id}]));
  const complete={exportedAt:'2026-11-27T00:00:00Z',source:'iOS Music Library',folders:['Apple Music'],playlists:[
    {id:'ordinary',name:'Ordinary',folder:'Apple Music',path:'Apple Music',items:completeItems},
  ],bestAlbumPlaylist:{id:'best',name:'__Best albums',folder:'Rules',path:'Rules',items:bestItems},tracks};
  const partial={...complete,exportedAt:'2026-11-27T01:00:00Z',playlists:[
    {id:'ordinary',name:'Ordinary',folder:'Apple Music',path:'Apple Music',items:['two','new']},
  ],bestAlbumPlaylist:{...complete.bestAlbumPlaylist,items:bestItems.slice(0,12)}};
  const merged=mergePlaylistDeviceRoster(partial,complete);
  assert.deepEqual(merged.playlists[0].items,[...completeItems,'new'],'missing live members do not erase committed order or duplicate occurrences');
  assert.equal(merged.bestAlbumPlaylist.items.length,146);
  assert.deepEqual(merged.bestAlbumPlaylist.items,bestItems,'partial native Best-album data cannot shrink the saved 146 occurrences');
});

test('a complete native roster may refresh playlist order while retaining duplicate occurrences',()=>{
  const tracks={a:{title:'A',persistentId:'A'},b:{title:'B',persistentId:'B'},c:{title:'C',persistentId:'C'}};
  const complete={exportedAt:null,source:'iOS Music Library',folders:[],playlists:[
    {id:'list',name:'List',folder:'',path:'',items:['a','b','b']},
  ],tracks};
  const current={...complete,playlists:[{...complete.playlists[0],items:['b','a','b','c']}]};
  assert.deepEqual(mergePlaylistDeviceRoster(current,complete).playlists[0].items,['b','a','b','c']);
});

test('playlist roster proof rejects platform-only and projection-only matches',()=>{
  const native={exportedAt:null,source:'iOS Music Library',folders:[],playlists:[
    {id:'1',name:'One',folder:'',path:'',items:['a']},
  ],tracks:{a:{title:'A'}}};
  const otherDevice={...native,playlists:[{id:'9',name:'One',folder:'',path:'',items:['a']}]};
  const projection={...native,source:'Playlist local projection',localProjectionVersion:1,playlists:[
    {id:'1',name:'Rating: STOP RATING',folder:'',path:'',items:['a']},
  ]};
  assert.equal(playlistSnapshotsShareDeviceRoster(native,otherDevice),false);
  assert.equal(playlistSnapshotsShareDeviceRoster(native,projection),false);
});

test('playlist roster proof canonicalizes persistent IDs without JS number precision loss',()=>{
  const decimal='1311768467294899695';
  const native={exportedAt:null,source:'iOS Music Library',folders:[],playlists:[
    {id:'18446744073709551601',name:'Collection Alpha',folder:'',path:'',items:['native-a']},
    {id:'18446744073709551602',name:'Collection Beta',folder:'',path:'',items:['native-b']},
  ],tracks:{
    'native-a':{title:'A',persistentId:decimal},
    'native-b':{title:'B',persistentId:'1311768467294899696'},
  }};
  const candidate={...native,playlists:[
    {id:BigInt('18446744073709551601').toString(16),name:'Collection Alpha',folder:'',path:'',items:['server-a']},
    {id:BigInt('18446744073709551602').toString(16),name:'Collection Beta',folder:'',path:'',items:['server-b']},
  ],tracks:{
    'server-a':{title:'A',persistentId:'1234567890ABCDEF'},
    'server-b':{title:'B',persistentId:BigInt('1311768467294899696').toString(16)},
  }};
  const proof=playlistRosterProof(native,candidate);
  assert.equal(proof.rawOverlap,false);
  assert.equal(proof.canonicalOverlap,true);
  assert.equal(proof.branch,'stable-id');
  assert.equal(proof.accepted,true);
});

test('strong content proof accepts real-shaped disjoint namespaces and rejects weak or ambiguous matches',()=>{
  const makeTrack=(playlist,index,prefix)=>({
    title:`Song ${playlist}-${index}`,artist:`Artist ${index%3}`,albumArtist:`Artist ${index%3}`,
    album:`Album ${playlist}`,persistentId:`${prefix}-${playlist}-${index}`,
  });
  const nativeTracks={},candidateTracks={};
  const nativePlaylists=[];
  const candidatePlaylists=[];
  for(let playlist=0;playlist<64;playlist++){
    const nativeItems=[];
    const candidateItems=[];
    for(let index=0;index<5;index++){
      const nativeId=`native-${playlist}-${index}`;
      const candidateId=`server-${playlist}-${index}`;
      nativeItems.push(nativeId);
      candidateItems.push(candidateId);
      nativeTracks[nativeId]=makeTrack(playlist,index,'1844674407370955');
      candidateTracks[candidateId]=makeTrack(playlist,index,'ABCDEF');
    }
    nativePlaylists.push({id:`native-list-${playlist}`,name:`Road Set ${playlist}`,folder:'Apple Music',path:'Apple Music',items:nativeItems});
    if(playlist<59)candidatePlaylists.push({id:`server-list-${playlist}`,name:`Road Set ${playlist}`,folder:'Apple Music',path:'Apple Music',items:candidateItems});
  }
  for(let playlist=59;playlist<386;playlist++)candidatePlaylists.push({
    id:`server-extra-${playlist}`,name:`Server Set ${playlist}`,folder:'Apple Music',path:'Apple Music',items:[],
  });
  const native={exportedAt:null,source:'iOS Music Library',folders:['Apple Music'],playlists:nativePlaylists,tracks:nativeTracks};
  const candidate={exportedAt:null,source:'iOS Music Library',folders:['Apple Music'],playlists:candidatePlaylists,tracks:candidateTracks};
  const proof=playlistRosterProof(native,candidate);
  assert.equal(proof.exactMatches,0);
  assert.equal(proof.rawOverlap,false);
  assert.equal(proof.canonicalOverlap,false);
  assert.equal(proof.nameMatches,59);
  assert.equal(proof.contentPlaylistMatches,59);
  assert.equal(proof.contentIdentityOverlap,295);
  assert.equal(proof.contentIdentityCoverage,1);
  assert.equal(proof.branch,'strong-content');
  assert.equal(proof.accepted,true);

  const weak={...candidate,playlists:candidate.playlists.map((row,index)=>index<59?{...row,items:row.items.slice(0,1)}:row)};
  assert.equal(playlistRosterProof(native,weak).accepted,false,'shared names with one member each are insufficient');
  const ambiguous={...candidate,playlists:[...candidate.playlists,
    ...candidate.playlists.slice(0,59).map((row,index)=>({...row,id:`duplicate-name-${index}`}))]};
  assert.equal(playlistRosterProof(native,ambiguous).accepted,false,'ambiguous duplicate names cannot establish ownership');
  assert.equal(playlistRosterProof(native,{...candidate,source:'macOS Media Library'}).accepted,false,'platform/source isolation remains mandatory');
});

test('verified local roster avoids routine full playlist page refreshes',()=>{
  assert.match(playlistsSource,/playlist-device-roster:v2/);
  assert.match(playlistsSource,/if\(!requireRuleProjection&&!playlistRosterFileVerified&&!promoteCachedRoster\)void bootstrapPlaylistRoster/);
  assert.doesNotMatch(playlistsSource,/savedPlaylistRosterEntry\(\)\?\.generation===PLAYLIST_ROSTER_VERIFIED\)return playlistRosterBootstrap/);
  assert.doesNotMatch(playlistsSource,/if\(!hasLocalPlaylistProjection\(saved\)\)void refreshPlaylistSnapshot/);
  assert.doesNotMatch(playlistsSource,/if\(!hasLocalPlaylistProjection\(local\)\)void refreshPlaylistSnapshot/);
  assert.match(playlistsSource,/const verified=local&&playlistSnapshotsShareDeviceRoster\(local,raw\)/);
});

test('different visible playlist limits persist the same complete history without repeated events',()=>{
 const store=new Map();let events=0;
 const previous=window.localStorage,dispatch=window.dispatchEvent;
 window.localStorage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 window.dispatchEvent=()=>{events++;};
 try {
  const items=Array.from({length:20},(_,i)=>`t${i}`);
  const snapshot={exportedAt:'2026-11-04',folders:[],tracks:Object.fromEntries(items.map(id=>[id,{title:id,persistentId:id}])),playlists:Array.from({length:25},(_,i)=>({id:`p${i}`,name:`Music ${i}`,folder:'',path:'',items}))};
  const library=items.map(id=>({id,apple_pid:id,in_library:1,plays:31}));
  for(const limit of [10,25,10,25,6,25])assert.equal(buildPlaylistRankRows(snapshot,library,limit,undefined,true).length,limit);
  assert.equal(JSON.parse(store.get('music-stats:playlist-rank-history:v2'))[0].rows.length,25);
  assert.equal(events,1,'display-only limit changes must not save or broadcast history');
 } finally {window.localStorage=previous;window.dispatchEvent=dispatch;}
});

test('Content shares by metadata rules except Collect while metadata still counts Collect',()=>{
 const tracks={hot:{title:'Hot',artist:'Artist',album:'Album',persistentId:'HOT'},a:{title:'A',artist:'Artist',persistentId:'A'},b:{title:'B',artist:'Artist',persistentId:'B'}};
 const library=[{id:'hot',apple_pid:'HOT',title:'Hot',artist:'Artist',album:'Album',plays:280,rawPlays:280,effectivePlays:300,in_library:1,duration_s:180},...['a','b'].map(id=>({id,apple_pid:id.toUpperCase(),title:id.toUpperCase(),artist:'Artist',plays:0,in_library:1,duration_s:180}))];
 const list=(id,name,items=['hot'])=>({id,name,items,folder:'',path:''});
 const snapshot={exportedAt:null,folders:[],tracks,playlists:[list('target','Mix A',['hot','hot','a','b']),list('b','Mix B'),list('c','Mix C'),list('d','Mix D'),list('duplicate',' MIX B '),...['Artist Plt','My Spl','Test','N_Listen','M_Listen','01 CoLlEcT','Other Collect'].map((name,i)=>list('excluded'+i,name))]};
 assert.equal(playlistMetadataInclusionCounts(snapshot,[tracks.hot])[0],6,'display metadata excludes Plt/Spl but keeps both Collect playlists');
 const target=buildPlaylistRankRows(snapshot,library,50).find(r=>r.id==='target');
 assert.equal(target.trackCount,3,'duplicate row counts once');
 assert.equal(target.rawPlays,280);assert.equal(target.effectivePlays,300);
 assert.ok(Math.abs(target.referenceScore-Math.pow(30,.25)*300/Math.sqrt(5)/Math.pow(13,.75))<1e-10);
 const changed={...snapshot,playlists:snapshot.playlists.filter(p=>p.id!=='c'&&p.id!=='d')};
 const next=buildPlaylistRankRows(changed,library,50).find(r=>r.id==='target');
 assert.ok(Math.abs(next.referenceScore-Math.pow(30,.25)*300/Math.sqrt(3)/Math.pow(13,.75))<1e-10,'membership updates invalidate ranking calculation');
 const zero={...snapshot,playlists:[list('zero','Artist Spl',['hot','a','b'])]};
 assert.equal(playlistMetadataInclusionCounts(zero,[tracks.hot])[0],0);
 assert.ok(Number.isFinite(buildPlaylistMetaRows(zero,library)[0].referenceScore),'metadata count zero never divides by zero');
});


test('Plt ranking uses forty-sixty weights and matching explanation',()=>{
 const tracks={},library=[];
 const playlists=['Artist pLt','Ordinary'].map((name,i)=>({id:String(i),name,folder:'F',path:'F',items:[0,1,2].map(n=>`${i}-${n}`)}));
 for(const p of playlists)for(const id of p.items){tracks[id]={title:id,artist:'A',album:'B',persistentId:id};library.push({id,apple_pid:id,in_library:1,plays:20,duration_s:180});}
 const rows=buildPlaylistRankRows({exportedAt:null,folders:['F'],playlists,tracks},library,10);
 assert.equal(rows.find(r=>r.id==='0').score,content(60,3)*.4);
 assert.equal(rows.find(r=>r.id==='1').score,content(60,3)*.5);
 assert.match(rows.find(r=>r.id==='0').explanation,/40% chất lượng nội dung/);
 assert.match(rows.find(r=>r.id==='0').explanation,/60% Usage/);
});


test('playlist-detail metadata counts only other eligible playlists',()=>{
 const track={title:'Song',artist:'Artist',persistentId:'AA'};
 const list=(id,name)=>({id,name,items:['a'],folder:'',path:''});
 const snapshot={folders:[],tracks:{a:track},playlists:[list('current','Mix'),list('duplicate',' MIX '),list('other','Other'),list('artist','Artist Plt'),list('special','Artist Spl')]};
 assert.deepEqual(playlistMetadataInclusionCounts(snapshot,[track]),[2]);
 assert.deepEqual(playlistMetadataInclusionCounts(snapshot,[track],'current'),[1]);
 assert.deepEqual(playlistMetadataInclusionCounts(snapshot,[track],'artist'),[2],'already excluded Plt must not subtract another playlist');
 assert.deepEqual(playlistMetadataInclusionCounts(snapshot,[track],'missing'),[2]);
 assert.deepEqual(playlistMetadataInclusionCounts({...snapshot,playlists:[list('current','Mix')]},[track],'current'),[0]);
 assert.deepEqual(playlistMetadataInclusionCounts(snapshot,[track]),[2],'detail context does not contaminate other screens');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';

const entries=new Map();
const listeners=new Map();
globalThis.window={
  localStorage:{getItem:key=>entries.get(key)??null,setItem:(key,value)=>entries.set(key,String(value)),removeItem:key=>entries.delete(key)},
  addEventListener:(type,listener)=>listeners.set(type,[...(listeners.get(type)||[]),listener]),
  removeEventListener:()=>{},dispatchEvent:event=>{for(const listener of listeners.get(event.type)||[])listener(event);return true},
};
let fetchResponse=()=>Response.json({ok:true,settings:{preferences:[]}});
globalThis.fetch=async(...args)=>fetchResponse(...args);
const compiled=await build({entryPoints:['src/lib/playlists.ts'],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

const stamp=(value,updatedAt,deviceId='device-a',commandId=`command-${updatedAt}`)=>({value,updatedAt,deviceId,commandId});

test('playlist visibility prefers exact normalized IDs then uses one unambiguous folded-name bridge',()=>{
  const records=[{ids:['abc-123'],name:'M01 In Flames',nameKey:'m01 in flames',hidden:stamp(true,1)}];
  assert.equal(api.playlistPreferenceIdentity({id:' ABC-123 ',name:'Renamed'}).key,'id:abc-123');
  assert.equal(api.isPlaylistHidden({id:'ABC-123',name:'Renamed'},records),true);
  assert.equal(api.isPlaylistHidden({id:'different',name:'M01 In Flames'},records),true,'a unique folded name bridges device-specific IDs');
  assert.equal(api.isPlaylistHidden({id:'different',name:'M01 In Flames'},[
    ...records,{ids:['other'],name:'M01 In Flames',nameKey:'m01 in flames',hidden:stamp(false,2)},
  ]),false,'ambiguous folded names must not guess a record');
  const nameOnly=[{ids:[],name:'Bài Hát Mới',nameKey:'bai hat moi',hidden:stamp(true,2)}];
  assert.equal(api.isPlaylistHidden({id:'',name:'Bài-Hát Mới'},nameOnly),true);
  assert.deepEqual(api.filterHiddenPlaylistsForDisplay([
    {id:'ABC-123',name:'Renamed'},{id:'visible',name:'Visible'},
  ],records).map(row=>row.id),['visible']);
});

test('playlist preference merge is field-wise LWW and keeps false tombstones',()=>{
  const merged=api.mergePlaylistPreferences(
    [{ids:['p1'],name:'Playlist',nameKey:'playlist',hidden:stamp(true,10),rankExcluded:stamp(false,20)}],
    [{ids:['p1'],name:'Playlist',nameKey:'playlist',hidden:stamp(false,30),rankExcluded:stamp(true,15)}],
  );
  assert.equal(merged.length,1);
  assert.equal(merged[0].hidden.value,false);
  assert.equal(merged[0].rankExcluded.value,false);
});

test('playlist preference merge coalesces transitive server ID bridges and unique cross-device names',()=>{
  const merged=api.mergePlaylistPreferences(
    [{ids:['mac-a'],name:'Shared',nameKey:'shared',hidden:stamp(true,10)}],
    [{ids:['ios-b'],name:'Shared',nameKey:'shared',hidden:stamp(false,20)}],
    [{ids:['mac-a','ios-b'],name:'Shared',nameKey:'shared',rankExcluded:stamp(true,30)}],
  );
  assert.equal(merged.length,1);
  assert.deepEqual(new Set(merged[0].ids),new Set(['mac-a','ios-b']));
  assert.equal(merged[0].hidden.value,false,'the newer server unhide wins after ID bridge coalescing');
  assert.equal(api.isPlaylistHidden({id:'ios-b',name:'Shared'},merged),false);
  const ambiguous=api.mergePlaylistPreferences(
    [{ids:['a'],name:'Duplicate',nameKey:'duplicate',hidden:stamp(true,1)}],
    [{ids:['b'],name:'Duplicate',nameKey:'duplicate',hidden:stamp(false,2)}],
    [{ids:['c'],name:'Duplicate',nameKey:'duplicate',hidden:stamp(true,3)}],
  );
  assert.equal(ambiguous.length,3,'three same-name identities remain isolated without an ID bridge');
});

test('authoritative native projection drops failed optimism while retaining projected pending state',()=>{
  entries.clear();
  const playlist={id:'P1',name:'Native preference'};
  api.togglePlaylistHidden(playlist);
  assert.equal(api.isPlaylistHidden(playlist),true);
  const pending=api.readPlaylistPreferences();
  api.reconcilePlaylistPreferencesFromNative({settings:{preferences:pending},commands:[{state:'uncertain'}]});
  assert.equal(api.isPlaylistHidden(playlist),true,'native projected uncertain commands remain visible');
  api.reconcilePlaylistPreferencesFromNative({settings:{preferences:[]},commands:[{state:'failed'}]});
  assert.equal(api.isPlaylistHidden(playlist),false,'failed commands absent from authoritative projection are removed');
});

test('web definite rejection rolls back, while an uncertain response retains the offline preference',async()=>{
  entries.clear();
  const playlist={id:'WEB',name:'Web preference'};
  fetchResponse=()=>new Response(JSON.stringify({ok:false,error:'invalid'}),{status:400,headers:{'content-type':'application/json'}});
  api.togglePlaylistHidden(playlist);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(api.isPlaylistHidden(playlist),false);
  fetchResponse=()=>new Response('',{status:503});
  api.togglePlaylistHidden(playlist);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(api.isPlaylistHidden(playlist),true,'transport/5xx uncertainty keeps the local intent');
  fetchResponse=()=>Response.json({ok:true,settings:{preferences:[]}});
});

test('hide, restore and rank-exclude toggles update independently and reversibly',()=>{
  entries.clear();
  const playlist={id:'P-LIST',name:'Visible Playlist'};
  assert.equal(api.togglePlaylistHidden(playlist),true);
  assert.equal(api.isPlaylistHidden(playlist),true);
  assert.equal(api.togglePlaylistRankExclude(playlist),true);
  assert.equal(api.isPlaylistRankExcluded(playlist),true);
  assert.equal(api.togglePlaylistRankExclude(playlist),false);
  assert.equal(api.isPlaylistHidden(playlist),true,'ranking state cannot restore a hidden playlist');
  assert.equal(api.togglePlaylistHidden(playlist),false);
  assert.equal(api.isPlaylistHidden(playlist),false);
  const record=api.readPlaylistPreferences()[0];
  assert.equal(record.hidden.value,false);
  assert.equal(record.rankExcluded.value,false);
});

test('app Favorite overrides the bundled Loved baseline and syncs as its own stamped field',()=>{
  entries.clear();
  const baseline={id:'799E5845AB5F2C63',name:'M01 In Flames Plt'};
  assert.equal(api.isPlaylistFavorite(baseline),true,'configured baseline starts active');
  assert.equal(api.togglePlaylistFavorite(baseline),false,'first tap can remove a baseline favorite');
  assert.equal(api.isLovedPlaylist({...baseline,folder:'03_SCREAM',path:'03_SCREAM',items:[]}),false);
  assert.equal(api.togglePlaylistFavorite(baseline),true);
  assert.equal(api.isLovedPlaylist({...baseline,folder:'03_SCREAM',path:'03_SCREAM',items:[]}),true);
  const record=api.readPlaylistPreferences()[0];
  assert.equal(record.favorite.value,true);
  assert.equal(record.hidden,undefined);
  assert.equal(record.rankExcluded,undefined);
});

test('rapid same-millisecond toggles advance only their own field timestamp',()=>{
  entries.clear();
  const playlist={id:'P-RAPID',name:'Rapid preference'},originalNow=Date.now;
  Date.now=()=>1000;
  try{
    assert.equal(api.togglePlaylistRankExclude(playlist),true);
    const first=api.readPlaylistPreferences()[0].rankExcluded;
    assert.equal(api.togglePlaylistRankExclude(playlist),false);
    let record=api.readPlaylistPreferences()[0];
    assert.equal(first.updatedAt,1000);
    assert.equal(record.rankExcluded.updatedAt,1001,'the second rank command must win even when Date.now is unchanged');
    assert.equal(record.rankExcluded.value,false);
    assert.equal(api.togglePlaylistHidden(playlist),true);
    record=api.readPlaylistPreferences()[0];
    assert.equal(record.hidden.updatedAt,1000,'hidden owns an independent field clock');
    assert.equal(record.rankExcluded.updatedAt,1001);
    const remote=api.mergePlaylistPreferences([record],[{...record,hidden:stamp(false,1002,'remote','remote-newer')}])[0];
    assert.equal(remote.hidden.value,false,'a genuinely newer remote field still wins');
    assert.equal(remote.rankExcluded.value,false);
  }finally{Date.now=originalNow;}
});

test('all playlist menus merge Pebble/Loved into one heart and keep the requested action order',async()=>{
  const [shortcuts,main,playlists,detail,icons,styles]=await Promise.all([
    readFile('src/components/shortcuts.tsx','utf8'),readFile('src/screens/main.tsx','utf8'),readFile('src/screens/playlists.tsx','utf8'),
    readFile('src/screens/detail.tsx','utf8'),readFile('src/components/shortcut-action-icon.tsx','utf8'),readFile('src/css/app.scss','utf8'),
  ]);
  for(const source of [shortcuts,main,playlists]){
    assert.match(source,/playlist-rank-exclude-action[\s\S]*?kind="top"[\s\S]*?kind="music"[\s\S]*?playlist-hide-action[\s\S]*?playlist-favorite-action/);
    assert.match(source,/togglePlaylistFavorite\(playlist\)[\s\S]*?setPlaylistPebbleFavoriteInNativeApp\(playlist\.id,next\)/);
    assert.match(source,/kind="favorite"/);
    assert.doesNotMatch(source,/shortcut-pebble-label/);
    assert.match(source,/aria-label=\{rankExcluded\?'Đưa lại vào ranking':'Loại khỏi ranking'\}/);
    assert.match(source,/kind="rankExclude"/);
    assert.match(source,/aria-label="Ẩn playlist"/);
    assert.match(source,/togglePlaylistHidden\(playlist\)/);
    assert.match(source,/className="shortcut-icon-action playlist-hide-action"/);
  }
  assert.match(icons,/kind==='rankExclude'[\s\S]*?M4 4l16 16/);
  assert.match(icons,/kind==='favorite'[\s\S]*?M12 20\.2/);
  assert.match(styles,/\.playlist-favorite-action\.is-active \{ color:var\(--accent\)!important; \}/);
  assert.match(styles,/\.playlist-rank-exclude-action\.is-active \{ color:var\(--text\)!important; \}/);
  assert.match(styles,/\.playlist-rank-exclude-action \{ color:var\(--text3\)!important; \}/);
  assert.match(styles,/\.playlist-hide-action \{ color:var\(--down\)!important; \}/);
  assert.match(detail,/function HiddenPlaylistSettings/);
  assert.match(detail,/Hiện lại playlist/);
  assert.match(detail,/không xóa playlist hoặc bài hát trong Apple Music/);
  assert.match(playlists,/if\(!playlist\)return <EmptyState[^>]*title="Không tìm thấy playlist trong dữ liệu hiện tại"/);
});

test('Playlist Included owns the tap before shortcut gesture capture and still keeps nested long press',async()=>{
  const [shortcuts,styles]=await Promise.all([readFile('src/components/shortcuts.tsx','utf8'),readFile('src/css/app.scss','utf8')]);
  assert.match(shortcuts,/data-shortcut-action="playlist-included"[\s\S]*?onPointerDown=\{event=>event\.stopPropagation\(\)\}[\s\S]*?event\.preventDefault\(\);event\.stopPropagation\(\);[\s\S]*?setShowIncludedOnly\(true\)/);
  assert.doesNotMatch(shortcuts,/data-shortcut-action="playlist-included"[\s\S]{0,600}viewPlaylists\(e\)/);
  assert.doesNotMatch(shortcuts,/data-shortcut-action="playlist-included"[\s\S]{0,600}setShowIncludedPlaylists/);
  assert.match(shortcuts,/setPlaylistDialog\(\{mode:'included',entity:item\}\)/);
  assert.match(shortcuts,/IncludedPlaylistRow key=\{playlist\.id\} playlist=\{playlist\} onMenu=\{\(\)=>setPlaylistMenu\(playlist\)\} onOpen=\{\(\)=>openPlaylist\(playlist\)\}/);
  assert.match(shortcuts,/className=\{`shortcut-sheet\$\{showIncludedOnly\?' is-included-playlists':''\}`\}/);
  assert.match(shortcuts,/ShortcutSheetNav canBack=\{!showIncludedOnly&&canBack\} back=\{back\}/);
  assert.match(shortcuts,/ShortcutEntityHeader[\s\S]*?nativeControls&&<div className="shortcut-native-group"[\s\S]*?showIncludedOnly&&<div className="shortcut-included-only">[\s\S]*?includedPlaylists\.map\(playlist=><IncludedPlaylistRow/);
  assert.match(shortcuts,/const cover=fixedPlaylistCover\(playlist\),rank=playlist\.rankRow/);
  assert.match(shortcuts,/shortcut-playlist-included-artwork[\s\S]*?PlaylistRankBadge rank=\{rank\}/);
  assert.match(shortcuts,/const visibleMetadata=\[count,\.\.\.\(score\?\[score\]:\[\]\)\]/);
  assert.match(shortcuts,/shortcut-playlist-included-last[\s\S]*?MusicMetadata items=\{\[lastPlayed\]\}/);
  assert.match(styles,/\.included-playlists-list \{[^}]*min-height:min\(174px,calc\(72svh - 104px\)\);[^}]*overflow-y:auto/);
  assert.match(styles,/\.included-playlists-dialog \{[^}]*overflow:hidden;[^}]*display:flex/);
  assert.match(styles,/\.shortcut-sheet\.is-included-playlists > :not\(\.shortcut-sheet-nav\):not\(\.shortcut-song-card\):not\(\.shortcut-native-group\):not\(\.shortcut-included-only\) \{ display:none!important; \}/);
  assert.match(shortcuts,/const \[lockedSheetHeight,setLockedSheetHeight\]=useState<number\|null>\(null\)/);
  assert.match(shortcuts,/const height=panel\.current\?\.getBoundingClientRect\(\)\.height;[\s\S]*if\(height\)setLockedSheetHeight\(height\);[\s\S]*setShowIncludedOnly\(true\)/);
  assert.match(shortcuts,/lockedSheetHeight\?\{height:lockedSheetHeight,maxHeight:lockedSheetHeight\}/);
  assert.match(styles,/\.shortcut-sheet\.is-included-playlists \{[^}]*overflow:hidden;[^}]*display:flex;[^}]*flex-direction:column/);
  assert.match(styles,/\.included-playlists-row \{[^}]*min-height:52px;[^}]*height:52px;[^}]*border:0/);
});

test('hidden visibility is applied to the shared UI snapshot and live consumers refresh it',async()=>{
  const [library,discovery,widget,add]=await Promise.all([
    readFile('src/lib/playlists.ts','utf8'),readFile('src/screens/discovery.tsx','utf8'),readFile('src/screens/widget-preview.tsx','utf8'),readFile('src/components/add-to-playlist.tsx','utf8'),
  ]);
  assert.match(library,/filterHiddenPlaylistsForDisplay\(data\.playlists\.filter\(playlist => !hiddenPlaylist\(playlist\)\),preferences\)/);
  assert.match(library,/bestAlbumCandidate&&!isPlaylistHidden\(bestAlbumCandidate,preferences\)\?bestAlbumCandidate:undefined/);
  assert.match(discovery,/addEventListener\(PLAYLIST_SNAPSHOT_EVENT,refresh\)/);
  assert.match(widget,/addEventListener\(PLAYLIST_SNAPSHOT_EVENT,refresh\)/);
  assert.match(add,/addEventListener\(PLAYLIST_SNAPSHOT_EVENT,refresh\)/);
});

test('normal full-app preview starts with Best album visible and no injected hidden preference',async()=>{
  const preview=await readFile('offline-download-preview.html','utf8');
  assert.match(preview,/record\?\.hidden\?\.value===true\?\{\.\.\.record,hidden:\{\.\.\.record\.hidden,value:false\}\}/);
  assert.match(preview,/url\.pathname==='\/library\/playlists'[\s\S]*?name:'_Best album'/);
  assert.match(preview,/id:'preview-best-album'/);
  assert.doesNotMatch(preview,/hidden:\{[^}]*value:true/);
});

test('song placeholder keeps glass feathering with a clearer centre while album placeholders stay separate',async()=>{
  const css=await readFile('src/css/app.scss','utf8');
  const songPlaceholder=css.slice(css.indexOf('.song-row .song-artwork > .thumb:not(.has-image)::before'),css.indexOf('.bonus-event-row'));
  assert.match(songPlaceholder,/filter:saturate\(\.82\)/);
  assert.doesNotMatch(songPlaceholder,/\n\s*filter:blur\(/);
  assert.match(songPlaceholder,/backdrop-filter:blur\(2px\) saturate\(1\.05\)/);
  assert.match(css,/transparent 8%,#000 24%,#000 76%,transparent 92%/);
  assert.doesNotMatch(css,/\.album[^\n,{]*\.thumb-fallback-label[^\{]*\{[^}]*display:none/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path)=>readFileSync(new URL(path,import.meta.url),'utf8');
const config=read('../src/config.ts');
const app=read('../src/app.ts');
const layout=read('../src/components/layout.tsx');
const main=read('../src/screens/main.tsx');
const playlists=read('../src/screens/playlists.tsx');
const vm=read('../src/vm.ts');
const nativePlayer=read('../src/components/native-player.tsx');
const styles=read('../src/css/app.scss');
const plist=read('../ios/App/App/Info.plist');
const controller=read('../ios/App/App/AppBridgeViewController.swift');
const scene=read('../ios/App/App/SceneDelegate.swift');

test('iPad layout is native-only with an explicit browser preview escape hatch',()=>{
  assert.match(config,/navigatorLike\.platform === "MacIntel" && navigatorLike\.maxTouchPoints > 1/);
  assert.match(config,/IOS_APP && isIPadDevice/);
  assert.match(config,/get\("ipad"\) === "1"/);
  assert.match(app,/IPAD_LAYOUT\) document\.body\.classList\.add\("ipad-app"\)/);
});

test('iPad is locked to landscape while iPhone remains portrait',()=>{
  const iPadOrientations=plist.match(/<key>UISupportedInterfaceOrientations~ipad<\/key>[\s\S]*?<\/array>/)?.[0] || '';
  assert.match(iPadOrientations,/UIInterfaceOrientationLandscapeLeft/);
  assert.match(iPadOrientations,/UIInterfaceOrientationLandscapeRight/);
  assert.doesNotMatch(iPadOrientations,/UIInterfaceOrientationPortrait/);
  assert.match(controller,/userInterfaceIdiom == \.pad \? \[\.landscapeLeft, \.landscapeRight\] : \.portrait/);
  assert.match(scene,/requestGeometryUpdate/);
  assert.match(scene,/interfaceOrientations: \[\.landscapeLeft, \.landscapeRight\]/);
});

test('iPad left pane defaults to player and owns its own playlist navigation',()=>{
  assert.match(layout,/const IPAD_LEFT_SCREENS = new Set<Screen>\(\['playlists','playlist','player'\]\)/);
  assert.match(layout,/const IPAD_LEFT_ROUTE_SCREENS = new Set<Screen>\(\['playlists','player'\]\)/);
  assert.match(layout,/useState<IPadLeftTarget\[]>\(\(\)=>initialScreen==='playlists'/);
  assert.match(layout,/: \[\{screen:'playlists',id:null\},\{screen:'player',id:null\}\]\)/);
  assert.match(layout,/function IPadLeftPane/);
  assert.match(layout,/<PlaylistsScreen/);
  assert.match(layout,/<PlaylistScreen/);
  assert.match(layout,/<NowPlayingScreen/);
  assert.match(layout,/<NativeMiniPlayer hidden=\{target\.screen==='player'\}/);
  assert.match(layout,/IPAD_LAYOUT&&<IPadLeftPane notify=\{notify\}/);
});

test('iPad right pane keeps search and right-origin playlist detail without duplicate player surfaces',()=>{
  assert.match(layout,/const searchButton=<button[^>]*className="playlist-search-toggle"/);
  assert.match(layout,/!MAC_DESKTOP&&!immersive&&searchButton/);
  assert.match(layout,/if\(IPAD_LEFT_ROUTE_SCREENS\.has\(screen\)\)/);
  assert.match(layout,/!IPAD_LAYOUT && !MAC_DESKTOP && <ShortcutProvider[\s\S]*?<NativeMiniPlayer/);
  assert.match(layout,/hidePlaylist=\{IPAD_LAYOUT\}/);
  assert.match(styles,/\.ipad-split-shell \{[\s\S]*?grid-template-columns:minmax\(0,7fr\) minmax\(0,13fr\)/);
  assert.match(styles,/\.ipad-right-pane \{[\s\S]*?--mini-player-h:0px/);
});

test('iPad Today aligns its weekly chart and summary cards in one compact row',()=>{
  assert.match(main,/const weekSummaries = <div className="today-week-pair"/);
  assert.match(main,/className="today-overview-row"[\s\S]*?<ChartCard>[\s\S]*?!MAC_DESKTOP && weekSummaries/);
  assert.match(styles,/\.ipad-right-pane \.screen-today \.today-overview-row \{[\s\S]*?display:grid;[\s\S]*?grid-template-columns:minmax\(0,58fr\) minmax\(0,42fr\)/);
  assert.match(styles,/\.ipad-right-pane \.screen-today \.weekly-grouped-chart \{[\s\S]*?width:100%;[\s\S]*?margin:0;[\s\S]*?--chart-font-size:10px/);
  assert.match(styles,/\.ipad-right-pane \.screen-today \.today-overview-row \.today-summary-card \{[\s\S]*?grid-template-columns:max-content;[\s\S]*?justify-content:center;[\s\S]*?align-content:center/);
  assert.match(main,/className="card today-artist-table"/);
  assert.match(styles,/\.screen-today \.today-overview-row > \.card\.pad,[\s\S]*?\.today-summary-card,[\s\S]*?\.today-artist-table \{[\s\S]*?background:transparent;[\s\S]*?border-radius:0;[\s\S]*?box-shadow:none;[\s\S]*?backdrop-filter:none/);
  assert.match(main,/const artistColumns = MAC_DESKTOP[\s\S]*?: IPAD_CONTENT_LAYOUT[\s\S]*?minmax\(190px,3\.6fr\) repeat\(7,minmax\(0,\.72fr\)\)/);
  assert.match(main,/const artistAvatarSize = IPAD_CONTENT_LAYOUT \? 60 : 44/);
  assert.match(styles,/\.screen-today \.today-overview-row > \.card\.pad \.weekly-grouped-chart/);
});

test('iPad shortcut history charts use a wider viewBox so labels and strokes stay compact',()=>{
  assert.match(read('../src/components/shortcuts.tsx'),/w:MAC_DESKTOP\?342:IPAD_CONTENT_LAYOUT\?680:342,[\s\S]*?h:MAC_DESKTOP\?168:IPAD_CONTENT_LAYOUT\?190:156/);
  assert.match(styles,/\.ipad-right-pane \.shortcut-history-body \{[\s\S]*?aspect-ratio:680 \/ 190;[\s\S]*?--chart-font-size:10px/);
});

test('iPad uses denser right-pane grids and keeps the player history affordance on the right',()=>{
  assert.match(styles,/\.ipad-left-pane \.native-history-divider \{ justify-content:flex-end; \}/);
  assert.match(styles,/\.ipad-right-pane \.overview-playlist-grid \{ grid-template-columns:repeat\(3,minmax\(0,1fr\)\); \}/);
  assert.match(styles,/\.ipad-right-pane \.playlist-album-page \{[\s\S]*?grid-template-columns:repeat\(4,minmax\(0,1fr\)\);[\s\S]*?grid-template-rows:repeat\(2,auto\)/);
  assert.match(styles,/\.ipad-right-pane \.song-list \{ column-gap:16px; \}/);
  assert.match(styles,/\.ipad-right-pane \.screen-playlist \.playlist-song-list \{[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[\s\S]*?column-gap:16px/);
  assert.match(styles,/\.ipad-right-pane \.screen-artist \.artist-song-list \{[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[\s\S]*?column-gap:16px/);
  assert.match(styles,/\.ipad-right-pane \.screen-artist \.album-grid \{[\s\S]*?grid-template-columns:repeat\(5,minmax\(0,1fr\)\);[\s\S]*?grid-auto-flow:row;[\s\S]*?overflow-x:visible/);
  assert.doesNotMatch(layout,/aria-label="Mở Đang phát"/);
  assert.match(layout,/className="ipad-pane-leading"[\s\S]*?stack\.length>1[\s\S]*?className="ipad-pane-back"/);
  assert.match(styles,/\.ipad-pane-header \{[\s\S]*?padding:4px 8px 0/);
  assert.match(styles,/\.ipad-pane-header button \{[\s\S]*?border:0;[\s\S]*?border-radius:50%;[\s\S]*?background:rgba\(20,20,23,\.3\);[\s\S]*?backdrop-filter:blur\(18px\)/);
});

test('iPad Today shows a 3 by 3 playlist grid and a 4 by 2 album preview',()=>{
  assert.match(main,/const playlistLimit=MAC_DESKTOP\?10:\(playlistOverride\?\.count \|\| 9\)/);
  assert.match(main,/const displayAlbums=albumOverride\?\.count\?albums:MAC_DESKTOP\?albums\.slice\(0,12\):IPAD_CONTENT_LAYOUT\?albums\.slice\(0,8\):albums/);
  assert.match(styles,/\.ipad-right-pane \.overview-playlist-grid \{ grid-template-columns:repeat\(3,minmax\(0,1fr\)\); \}/);
  assert.match(styles,/\.ipad-right-pane \.playlist-album-page \{[\s\S]*?grid-template-columns:repeat\(4,minmax\(0,1fr\)\);[\s\S]*?grid-template-rows:repeat\(2,auto\)/);
});

test('iPad Today shows six songs in both two-column song sections',()=>{
  assert.match(vm,/const recentLimit = DESKTOP_WEB \? 25 : IPAD_CONTENT_LAYOUT \? 6 : 5/);
  assert.match(vm,/\.slice\(0, IPAD_CONTENT_LAYOUT \? 6 : 5\)/);
});

test('iPad removes right-header controls and keeps Now Playing clear of history',()=>{
  assert.match(styles,/\.ipad-right-pane \.app-header\.zaui-header::before,[\s\S]*?\.ipad-right-pane \.app-header\.zaui-header::after \{ display:none; \}/);
  assert.match(styles,/\.ipad-right-pane \.app-header \.zaui-header-left,[\s\S]*?\.ipad-right-pane \.notification-bell \{[\s\S]*?display:none/);
  assert.match(styles,/\.ipad-left-pane \.native-player-scroll \{ position:absolute; scroll-padding-top:var\(--ipad-pane-header-h\); \}/);
  assert.match(styles,/\.ipad-left-pane \.native-player-scroll > \.native-player-current-flow \{[\s\S]*?padding-top:var\(--ipad-pane-header-h\)/);
  assert.match(styles,/\.ipad-left-pane \.native-player-scroll > \.native-queue-history \+ \.native-player-current-flow \{[\s\S]*?padding-top:4px/);
  assert.match(nativePlayer,/getComputedStyle\(container\)\.scrollPaddingTop[\s\S]*?anchor\.offsetTop-topInset/);
});

test('iPad panes share the ambient background and scope sheets to their source pane',()=>{
  assert.match(layout,/<PanePortalProvider target=\{portalTarget\}>/);
  assert.match(layout,/<PanePortalProvider target=\{IPAD_LAYOUT\?rightPortalTarget:null\}>/);
  assert.match(layout,/className="ipad-pane-portals"/);
  assert.match(styles,/--ipad-pane-header-h:36px/);
  assert.match(styles,/--ipad-pane-header-bg:rgba\(20,20,23,\.38\)/);
  assert.doesNotMatch(styles,/\.ipad-left-pane::before/);
  assert.match(styles,/\.ipad-pane-header \{[\s\S]*?background:var\(--ipad-pane-header-bg\);[\s\S]*?backdrop-filter:blur\(18px\) saturate\(1\.12\)/);
  assert.match(styles,/\.ipad-pane-scroll \{[\s\S]*?inset:0;[\s\S]*?padding:calc\(var\(--ipad-pane-header-h\) \+ 10px\) 0 calc\(var\(--mini-player-h\) \+ 16px\)/);
  assert.match(styles,/\.ipad-pane-header > strong \{ visibility:hidden/);
  assert.doesNotMatch(styles,/\.ipad-left-pane\.mode-player \.native-player-scroll \{ inset:var\(--ipad-pane-header-h\) 0 0; \}/);
  assert.match(styles,/body\[zaui-theme="dark"\] \.ipad-right-pane \.app-header\.zaui-header \{[\s\S]*?background:var\(--ipad-pane-header-bg\)!important[\s\S]*?backdrop-filter:blur\(18px\) saturate\(1\.12\)/);
  assert.doesNotMatch(styles,/\.ipad-left-pane \{[\s\S]*?background:rgba\(12,13,16,\.3\)/);
  assert.match(styles,/\.ipad-left-pane \.native-player-backdrop \{ display:none; \}/);
  assert.match(styles,/\.ipad-left-pane \.native-queue-tools \{ padding-left:0; \}/);
  assert.match(styles,/\.ipad-right-pane \.app-header\.zaui-header,[\s\S]*?height:var\(--ipad-pane-header-h\);[\s\S]*?min-height:var\(--ipad-pane-header-h\)/);
  assert.match(styles,/\.ipad-right-pane \{[\s\S]*?--header-h:var\(--ipad-pane-header-h\)/);
  assert.match(styles,/\.ipad-right-pane \.app-header \.zaui-header-title \{ visibility:hidden; \}/);
  assert.match(styles,/\.ipad-right-pane \.app-header \.zaui-header-left,[\s\S]*?\.ipad-right-pane \.notification-bell \{[\s\S]*?display:none/);
  assert.match(styles,/\.ipad-pane-portals \{ position:absolute; inset:0; z-index:1000; pointer-events:none; \}/);
});

test('iPad gesture feedback stays inside the shared header strip',()=>{
  assert.match(styles,/\.ipad-right-pane \.toast \{[\s\S]*?position:absolute;[\s\S]*?top:0;[\s\S]*?height:var\(--ipad-pane-header-h\);[\s\S]*?z-index:1001/);
});

test('Last played Play Next targets blend into song lists without a separate icon',()=>{
  assert.match(styles,/\.song-play-next-metric \{[^}]*background:transparent;[^}]*color:inherit/);
  assert.match(styles,/\.song-play-next-metric > \.song-metrics \{ width:100%; \}/);
  assert.doesNotMatch(styles,/\.song-play-next \{/);
});

test('playlist 15-day badges are limited to the top ten',()=>{
  assert.match(playlists,/periodRows\.filter\(row=>row\.rank<=10\)\.map\(row=>\[row\.id,row\.rank\]\)/);
});

test('iPad keeps one global recognizer while player or playlist actions route left',()=>{
  assert.match(layout,/<GlobalGestureHandler onAction=\{handleGestureAction\}/);
  assert.match(layout,/if\(IPAD_LAYOUT&&target==='playlists'\)return openIPadLeft\('playlists'\)/);
  assert.match(layout,/if\(IPAD_LAYOUT\)return openIPadLeft\('player'\)/);
  assert.doesNotMatch(styles,/border-right:\.5px solid rgba\(255,255,255,\.2\)/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path)=>readFileSync(new URL(path,import.meta.url),'utf8');
const app=read('../src/app.ts');
const layout=read('../src/components/layout.tsx');
const desktopShell=read('../src/components/desktop-shell.tsx');
const player=read('../src/components/native-player.tsx');
const playerStore=read('../src/lib/native-player.ts');
const desktop=read('../src/css/desktop.scss');
const appStyles=read('../src/css/app.scss');
const charts=read('../src/lib/charts.ts');
const vm=read('../src/vm.ts');
const musicBridge=read('../macos/StatsMac/MusicBridge.swift');
const buildMac=read('../scripts/build-macos-app.sh');
const installMac=read('../scripts/install-macos-app.sh');
const macMain=read('../macos/StatsMac/main.swift');
const shortcuts=read('../src/components/shortcuts.tsx');
const main=read('../src/screens/main.tsx');
const desktopScreen=read('../src/screens/desktop.tsx');
const playlists=read('../src/screens/playlists.tsx');
const detail=read('../src/screens/detail.tsx');
const albumScreen=read('../src/screens/album.tsx');
const albums=read('../src/lib/albums.ts');
const discovery=read('../src/lib/discovery.ts');
const config=read('../src/config.ts');
const trackpadPreferences=read('../src/lib/mac-trackpad-preferences.ts');
const trackpadHandler=read('../src/components/mac-trackpad-handler.tsx');
const gestureSettings=read('../src/components/gesture-settings.tsx');

test('Mac keeps primary pages left and mounts one persistent Now Playing pane right',()=>{
  assert.match(app,/if \(\/\\\/mac\(\?:\\\.html\)\?\\\/\?\$\/\.test\(window\.location\.pathname\)\)/);
  assert.match(app,/document\.body\.classList\.add\("browser-preview", "browser-desktop", "mac-ipad-desktop"\)/);
  assert.match(app,/if \(MAC_APP\) document\.body\.classList\.add\("mac-native-app"\)/);
  assert.match(app,/if \(MAC_DESKTOP\) await import\("@\/css\/desktop\.scss"\)/);
  assert.match(layout,/if \(MAC_DESKTOP\) ROUTES\.push\(\["\/mac\.html", "today"\], \["\/mac", "today"\]\)/);
  assert.match(layout,/function MacNowPlayingPane\(\{navigation\}:\{navigation:Ctx\}\)/);
  assert.match(layout,/className="ipad-left-pane mac-now-playing-pane mode-player"/);
  assert.match(layout,/<NowPlayingScreen c=\{c\} persistent\/>/);
  assert.match(layout,/MAC_DESKTOP&&<MacNowPlayingPane navigation=\{notificationContext\}\/>/);
  assert.match(layout,/!IPAD_LAYOUT && !MAC_DESKTOP && <ShortcutProvider[\s\S]*?<NativeMiniPlayer/);
  assert.match(layout,/if\(MAC_DESKTOP\)return;/);
});

test('Album shortcut places artist below the album title',()=>{
  const label=shortcuts.indexOf('className="shortcut-song-label"');
  const title=shortcuts.indexOf('shortcut-song-title tone-',label);
  const artist=shortcuts.indexOf("e.kind==='album'&&showArtist&&!artistInMetadata&&<div className={`shortcut-song-artist",title);
  assert.ok(label>=0&&title>label&&artist>title);
});

test('Phone Today places month before week while iPad retains week before month',()=>{
  assert.match(appStyles,/\.screen-today \.today-overview-row \.today-month-summary \{ order:1; \}[\s\S]*?\.screen-today \.today-overview-row \.today-week-summary \{ order:2; \}/);
  assert.match(appStyles,/\.ipad-right-pane \.screen-today \.today-overview-row \.today-week-summary \{ order:1; \}[\s\S]*?\.ipad-right-pane \.screen-today \.today-overview-row \.today-month-summary \{ order:2; \}/);
});

test('Mac artist detail enlarges the header avatar without changing the phone size',()=>{
  assert.match(detail,/<Thumb ini=\{a\.ini\} img=\{a\.img\} round size=\{112\}/);
  assert.match(desktop,/\.artist-detail-header \.thumb \{ width: 129px !important; height: 129px !important; \}/);
});

test('Mac playlist folder contents use exactly three columns',()=>{
  assert.match(desktop,/\.mac-ipad-content \.playlist-rule-group > \.playlist-grid \{\s*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
});

test('Mac reserves the right column from page, header, and global controls',()=>{
  assert.match(desktop,/--mac-player-pane: clamp\(390px, 34vw, 480px\)/);
  assert.match(layout,/MAC_DESKTOP&&!immersive&&<DesktopHeader[\s\S]*?<div className=\{`app-content/);
  assert.match(layout,/actions=\{<>\{searchButton\}\{notificationButton\}<\/>\}/);
  assert.match(desktopShell,/actions\?:ReactNode/);
  assert.match(desktopShell,/className="web-header-actions"/);
  assert.match(desktop,/\.web-header \{[\s\S]*?right: 0;[\s\S]*?z-index:20;[\s\S]*?background:rgba\(20,20,23,\.28\)/);
  assert.match(desktop,/width: calc\(100% - var\(--web-sidebar\) - var\(--mac-player-pane\)\)/);
  assert.match(desktop,/\.mac-now-playing-pane \{[\s\S]*?position:fixed;[\s\S]*?inset:0 0 0 auto;[\s\S]*?width:var\(--mac-player-pane\)/);
  assert.match(desktop,/\.notification-bell \{ right:10px; \}/);
  assert.match(desktop,/\.playlist-search-toggle \{ right:42px; \}/);
});

test('Mac Now Playing divider resizes and opens an artwork-led full-screen player',()=>{
  assert.match(layout,/MAC_PLAYER_WIDTH_KEY='music-stats:mac-player-width'/);
  assert.match(layout,/document\.body\.style\.setProperty\('--mac-player-pane',`\$\{paneWidth\}px`\)/);
  assert.match(layout,/className="mac-player-divider"[\s\S]*?className="mac-player-resizer" role="separator"/);
  assert.match(layout,/className="mac-player-toggle"/);
  assert.match(layout,/const \[expanded,setExpanded\]=useState\(false\)/);
  assert.match(layout,/document\.body\.classList\.toggle\('mac-player-expanded',expanded&&!collapsed\)/);
  assert.match(layout,/if\(!collapsed\)window\.dispatchEvent\(new Event\(MAC_PLAYER_EXPAND_EVENT\)\)/);
  assert.match(layout,/if\(collapsed\|\|expanded\)return;[\s\S]*?const currentHistoryHeading=container\.querySelector<HTMLElement>\('\.mac-expanded-current-queue-history \.mac-expanded-history-heading'\);[\s\S]*?const anchor=currentHistoryHeading\|\|container\.querySelector<HTMLElement>\('\.native-now-playing'\);[\s\S]*?container\.scrollTop=Math\.max\(0,targetTop-topInset\);/);
  assert.match(layout,/className="mac-player-toggle mac-player-fullscreen"[\s\S]*?onClick=\{\(\)=>setExpanded\(!expanded\)\}/);
  assert.match(layout,/setExpanded\(false\);setCollapsed\(!collapsed\)/);
  assert.match(layout,/event\.key==='Escape'&&expanded\)setExpanded\(false\)/);
  assert.match(layout,/useSyncExternalStore\(subscribeNativePlayer,nativePlayerSnapshot,nativePlayerSnapshot\)/);
  assert.match(layout,/MacPlayerToggleCover id=\{nowPlaying\.persistentID\} title=\{nowPlaying\.title\}/);
  assert.match(desktop,/\.mac-player-divider \{[\s\S]*?position:fixed/);
  assert.match(desktop,/\.mac-player-resizer \{[\s\S]*?cursor:col-resize/);
  assert.match(desktop,/\.mac-player-resizer::before \{[\s\S]*?left:50%;[\s\S]*?width:1px/);
  assert.match(desktop,/\.mac-player-toggle \{[\s\S]*?bottom:28px/);
  assert.match(desktop,/\.mac-player-toggle-cover img \{[\s\S]*?object-fit:cover/);
  assert.match(desktop,/&\.mac-player-collapsed \.mac-player-toggle \{ left:-22px; width:44px; height:44px/);
  assert.match(desktop,/&\.mac-player-collapsed \.mac-now-playing-pane \{[\s\S]*?transform:translateX\(100%\)/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \{[\s\S]*?width:100vw/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \{[\s\S]*?background:#151518;[\s\S]*?backdrop-filter:none/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-player-backdrop \{[\s\S]*?display:block;[\s\S]*?position:absolute;[\s\S]*?inset:-64px;[\s\S]*?z-index:0;[\s\S]*?opacity:1/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-player-current-flow \{[\s\S]*?grid-template-columns:minmax\(0,1fr\) clamp\(400px,31vw,520px\)/);
  assert.match(desktop,/\.mac-now-playing-pane \{[\s\S]*?height:100vh;[\s\S]*?min-height:100vh/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-player-current-flow \{[\s\S]*?height:100vh;[\s\S]*?min-height:100vh[\s\S]*?padding-top:0/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-current-flow::after \{[\s\S]*?height:calc\(100vh - 70px\)[\s\S]*?order:6/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-player-current-flow::after \{ display:none; \}/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-now-playing \{[\s\S]*?order:0;[\s\S]*?grid-column:1/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-queue-section \{[\s\S]*?order:1;[\s\S]*?grid-column:2/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-queue-section \{[\s\S]*?height:100vh;[\s\S]*?min-height:0/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-player-scroll > \.native-player-current-flow:first-child \{[\s\S]*?padding-top:0/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-queue-section \{[\s\S]*?overflow-anchor:none/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.mac-expanded-inline-history \{ display:block; padding-top:0; \}/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-player-cover \{[\s\S]*?width:min\(60vh,650px,100%\)/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-player-lyrics-text \{ font-size:14px; \}/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.native-queue-section \{[\s\S]*?border-left:1px solid[\s\S]*?background:rgba\(13,14,18,\.18\)/);
  assert.match(desktop,/&\.mac-native-app\.mac-player-expanded \.mac-now-playing-pane \.native-queue-section \{[\s\S]*?padding-top:38px/);
  assert.match(desktop,/&\.mac-player-expanded \.mac-now-playing-pane \.mac-expanded-queue-heading \{[\s\S]*?background:transparent;[\s\S]*?backdrop-filter:none/);
  assert.match(player,/className="mac-expanded-queue-heading"/);
  assert.match(player,/window\.addEventListener\(MAC_PLAYER_EXPAND_EVENT, alignExpandedQueue\)/);
  assert.doesNotMatch(player,/if \(macQueueScroll\.current\) macQueueScroll\.current\.scrollTop = 0/);
  assert.match(player,/const modeObserver = new MutationObserver\(alignAfterModeChange\)/);
  assert.match(player,/modeObserver\.observe\(document\.body, \{ attributes: true, attributeFilter: \['class'\] \}\)/);
  assert.doesNotMatch(player,/macQueueView/);
  assert.match(player,/className="mac-expanded-inline-history mac-expanded-current-queue-history" aria-label="Lịch sử danh sách phát"/);
  assert.match(player,/MAC_DESKTOP&&showSection\('playlistHistory'\)&&queueHistoryItems\.length>0&&<div className="mac-expanded-inline-history mac-expanded-current-queue-history"/);
  assert.match(player,/className=\{`native-player-current-flow\$\{MAC_DESKTOP&&queueHistoryItems\.length>0\?' has-current-queue-history':''\}`\}/);
  assert.ok(player.indexOf('aria-label="Lịch sử hệ thống"') < player.indexOf('aria-label="Lịch sử danh sách phát"'));
  assert.doesNotMatch(player,/className="mac-expanded-history-divider"/);
  assert.match(player,/className="mac-expanded-history-heading"><strong>Lịch sử hệ thống<\/strong>/);
  assert.match(player,/className="mac-expanded-history-heading"><strong>Lịch sử danh sách phát<\/strong><span className="mac-expanded-history-icon" aria-hidden="true"><PlayerIcon name="history" \/><\/span>/);
  assert.match(player,/className="mac-expanded-inline-history" aria-label="Lịch sử hệ thống"/);
  assert.match(player,/!MAC_DESKTOP&&!showLyrics&&showSection\('systemHistory'\)&&systemHistoryItems\.length > 0/);
  assert.match(player,/!MAC_DESKTOP&&!showLyrics&&showSection\('playlistHistory'\)&&queueHistoryItems\.length > 0/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-queue-section > \.mac-expanded-inline-history \{[\s\S]*?display:block/);
  assert.match(playerStore,/const previewHistory: NativePlayerQueueItem\[\] = previewQueue\.slice\(1, 4\)/);
  assert.match(playerStore,/const previewSystemHistory: NativePlayerQueueItem\[\] = previewQueue\.slice\(5\)/);
  assert.match(player,/has-scrollable-system-history/);
  assert.match(desktop,/\.native-queue-section\.has-scrollable-system-history::after \{[\s\S]*?height:calc\(100vh - 70px\)/);
  assert.match(player,/ref=\{macQueueAnchor\} className="mac-expanded-queue-heading"><strong>Đang phát tiếp<\/strong>/);
  assert.match(player,/className="native-queue-clear mac-expanded-queue-clear"/);
  assert.match(player,/className="mac-expanded-queue-count" aria-label=\{`Bài \$\{queuePosition\.current\} trong tổng số \$\{queuePosition\.total\} bài`\}><span>\{queuePosition\.current\}\/\{queuePosition\.total\}<\/span><i aria-hidden="true">♪<\/i><\/span>/);
  assert.match(player,/!MAC_DESKTOP&&removableQueueItems\.length > 0\s*&&\s*<button type="button" className="native-queue-clear"/);
  assert.match(player,/Math\.max\(0, now\.duration - elapsed\) \+ queueItems\.reduce/);
  assert.match(player,/const queueDuration = \(minutes: number\) => minutes >= 60/);
  assert.match(player,/<b>-\{queueDuration\(remainingQueueMinutes\)\}<\/b>/);
  assert.doesNotMatch(player,/if \(container\) container\.scrollTop = 0/);
  assert.match(player,/if \(document\.body\.classList\.contains\('mac-player-expanded'\)\) \{[\s\S]*?container\.scrollTop = 0;[\s\S]*?return;/);
  assert.match(player,/const playerContainer = playerScroll\.current;[\s\S]*?if \(playerContainer\) playerContainer\.scrollTop = 0;[\s\S]*?const currentHistoryHeading = container\.querySelector<HTMLElement>\('\.mac-expanded-current-queue-history \.mac-expanded-history-heading'\);[\s\S]*?const anchor = currentHistoryHeading \|\| macQueueAnchor\.current;[\s\S]*?container\.scrollTop = Math\.max\(0, targetTop - topInset\);/);
  assert.match(player,/if \(MAC_DESKTOP\) \{[\s\S]*?const currentHistoryHeading = container\.querySelector<HTMLElement>\('\.mac-expanded-current-queue-history \.mac-expanded-history-heading'\);[\s\S]*?const anchor = currentHistoryHeading \|\| nowPlayingAnchor\.current;[\s\S]*?const targetTop = anchor\.getBoundingClientRect\(\)\.top - container\.getBoundingClientRect\(\)\.top \+ container\.scrollTop;[\s\S]*?container\.scrollTop = Math\.max\(0, targetTop - topInset\);/);
  assert.match(player,/MAC_PLAYER_EXPAND_EVENT/);
  assert.doesNotMatch(player,/\}, \[hasCurrentQueueHistory, queueHistoryItems\.length\]\);/);
  assert.match(player,/const hasCurrentQueueHistory = MAC_DESKTOP && \(state\?\.history \|\| \[\]\)\.some\(item => !isArchivedSong\(item\)\);/);
  assert.match(player,/requestAnimationFrame\(\(\) => \{ frame = requestAnimationFrame\(alignQueue\); \}\)/);
  assert.match(player,/className="mac-expanded-lyrics-heading"/);
  assert.match(player,/aria-label=\{showLyrics\?'Ẩn lyrics':'Mở lyrics ở cột bên phải'\}/);
  assert.doesNotMatch(player,/className="mac-expanded-player-controls"/);
});

test('Persistent player cannot dismiss or navigate the main Mac page',()=>{
  assert.match(player,/persistent=false/);
  assert.match(player,/if\(persistent\)return;/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-queue-back,[\s\S]*?display:none/);
  assert.match(layout,/const c:Ctx=\{\.\.\.player,go:navigation\.go,goTab:navigation\.goTab,back:navigation\.back\}/);
});

test('Mac iPad content keeps even gutters and flush playlist tiles',()=>{
  assert.match(desktop,/--mac-content-gutter: 12px/);
  assert.match(desktop,/\.mac-ipad-content \.sc\.zaui-page \{[\s\S]*?padding: 44px var\(--mac-content-gutter\) 16px/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-overview-row \{[\s\S]*?margin-left: 0;[\s\S]*?margin-right: 0/);
  assert.match(desktop,/\.mac-ipad-content \.overview-playlist-grid \{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\);[\s\S]*?gap:0/);
  assert.match(desktop,/\.mac-ipad-content \.playlist-folder-grid \{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(desktop,/\.mac-ipad-content \.overview-playlist-tile \{[\s\S]*?min-height:78px;[\s\S]*?padding:7px 10px;[\s\S]*?gap:5px/);
});

test('Mac All time includes the release-year library chart',()=>{
  assert.match(desktopScreen,/vm\.isAll&&<Panel title="Bài thêm vào thư viện theo năm phát hành"/);
  assert.ok(desktopScreen.indexOf('title={vm.topAlbumsTitle}') < desktopScreen.indexOf('title="Bài thêm vào thư viện theo năm phát hành"'));
  assert.match(vm,/if \(p\.scope === "All time"\) pull\("ry", "\/release-years"\)/);
  assert.match(vm,/MAC_DESKTOP && scr === "overview"[\s\S]*?A\.series\.map\(\(s: Any\) => \(\{ \.\.\.s, area: true, areaOpacity: 0\.055/);
  assert.match(vm,/artistLines\.forEach\(\(a: Any, k: number\) => hourSeries\.push\(\{ vals: a\.vals, color: colors\[k % colors\.length\], area: true, areaOpacity: 0\.055/);
});

test('Today fetches a shared 25-song recent window while compact displays retain their limits',()=>{
  assert.match(vm,/const recentLimit = 25/);
  assert.match(vm,/visibleReconciliationSource\.slice\(0, 20\)/);
});

test('Mac Today shows two rows of five Loved playlists',()=>{
  assert.match(main,/const playlistLimit=MAC_DESKTOP\?10:\(playlistOverride\?\.count \|\| 9\)/);
  assert.match(main,/useTodayLovedPlaylists\(vm,playlistLimit\)/);
  assert.match(main,/loadPlaylistFavoriteIdsInNativeApp\(\)/);
  assert.match(main,/const loved=lovedPlaylists\(snapshot,favoriteIds\)/);
  assert.match(main,/const rankedById=new Map\(rankRows\.map\(row=>\[row\.id,row\]\)\);[\s\S]*?const ordered=sortPlaylistRowsByLastPlayed\(loved\.map/);
  assert.match(main,/if\(ranked\)return !meta \? ranked : \{[\s\S]*?lastPlayedMs:meta\.lastPlayedMs/);
  assert.match(desktop,/\.mac-ipad-content \.overview-playlist-grid \{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\);[\s\S]*?gap:0/);
  assert.match(desktop,/\.screen-today \.today-custom-section\[data-today-section="playlists"\] \.overview-playlist-grid,[\s\S]*?\.screen-loved-playlists \.overview-playlist-grid \{[\s\S]*?grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
});

test('Mac playlist galleries use five columns and Top 18 uses six columns',()=>{
  assert.match(main,/const WEB_PLAYLIST_ALL_TIME_LIMIT = 24/);
  assert.match(main,/const MAC_PLAYLIST_ALL_TIME_LIMIT = 18/);
  assert.match(main,/const limit=MAC_DESKTOP \? MAC_PLAYLIST_ALL_TIME_LIMIT : DESKTOP_WEB \? WEB_PLAYLIST_ALL_TIME_LIMIT : MOBILE_PLAYLIST_ALL_TIME_LIMIT/);
  assert.match(layout,/const WEB_TOP_LIMITS=\{songs:100,albums:24,artists:32,playlists:24\}/);
  assert.match(layout,/const MAC_TOP_PLAYLIST_LIMIT=18/);
  assert.match(layout,/kind==='playlists'[\s\S]*?MAC_DESKTOP \? MAC_TOP_PLAYLIST_LIMIT : DESKTOP_WEB \? WEB_TOP_LIMITS\.playlists : MOBILE_TOP_PLAYLIST_LIMIT/);
  assert.match(desktopShell,/label:'Top 18 Playlist'/);
  assert.match(desktop,/\.screen-today \.today-custom-section\[data-today-section="playlists"\] \.overview-playlist-grid,[\s\S]*?\.screen-loved-playlists \.overview-playlist-grid \{[\s\S]*?grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(desktop,/\.screen-topPlaylists \.overview-playlist-grid \{[\s\S]*?grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/);
});

test('Mac scroll guard suspends glass work and skips offscreen gallery painting',()=>{
  assert.match(layout,/if \(!IOS_APP && !BROWSER_PREVIEW && !MAC_DESKTOP\) return;/);
  assert.match(player,/usePlayerArtwork\(artworkID, true, 128\)/);
  assert.match(desktop,/\.screen-today \.today-custom-section \{[\s\S]*?content-visibility:auto;/);
  assert.doesNotMatch(desktop,/\.screen-topPlaylists \.overview-playlist-tile \{[\s\S]*?content-visibility:auto;/);
  assert.match(desktop,/&\[data-app-scrolling="true"\] \{[\s\S]*?\.web-header,[\s\S]*?-webkit-backdrop-filter:none;/);
});

test('expanded playlist folders keep playlist tiles flush',()=>{
  assert.match(appStyles,/\.playlist-rule-group > \.playlist-grid \{ grid-template-columns:minmax\(0,1fr\); margin:0; gap:0; \}/);
});

test('Mac navigation follows the compact vertical page order',()=>{
  assert.match(desktopShell,/const sourceLinks=MAC_DESKTOP\?macLinks\(today\):links/);
  assert.match(desktopShell,/linkFor\('today'\),[\s\S]*?linkFor\('trend'\),[\s\S]*?overviewThisMonth[\s\S]*?overviewThisYear[\s\S]*?overviewAllTime[\s\S]*?linkFor\('top100'\)[\s\S]*?Top 24 Artist[\s\S]*?Top 24 Album[\s\S]*?Top 18 Playlist[\s\S]*?Sắp ra mắt[\s\S]*?Nghe sau[\s\S]*?linkFor\('playlists'\),[\s\S]*?linkFor\('settings'\)/);
  assert.match(desktopShell,/Top 24 Artist',subpage:true/);
  assert.match(desktop,/--web-sidebar: 220px/);
  assert.match(desktop,/\.web-sidebar nav \{[\s\S]*?display:flex;[\s\S]*?flex-direction:column/);
  assert.match(desktop,/\.web-sidebar nav button\.web-nav-subpage \{[\s\S]*?padding-left:34px/);
  assert.match(desktop,/\.web-sidebar \{[\s\S]*?background:rgba\(17,18,23,\.14\)/);
});

test('Mac navigation sidebar collapses, expands content, and persists its state',()=>{
  assert.match(desktopShell,/MAC_SIDEBAR_COLLAPSED_KEY='music-stats:mac-sidebar-collapsed'/);
  assert.match(desktopShell,/document\.body\.classList\.toggle\('mac-sidebar-collapsed',sidebarCollapsed\)/);
  assert.match(desktopShell,/localStorage\.setItem\(MAC_SIDEBAR_COLLAPSED_KEY,sidebarCollapsed\?'1':'0'\)/);
  assert.match(desktopShell,/className="mac-sidebar-toggle"[\s\S]*?aria-expanded=\{!sidebarCollapsed\}/);
  assert.match(desktopShell,/tabIndex=\{sidebarCollapsed\?-1:undefined\}/);
  assert.match(desktop,/--mac-sidebar-pane: 220px/);
  assert.match(desktop,/\.mac-sidebar-toggle \{[\s\S]*?position:absolute;[\s\S]*?bottom:28px;[\s\S]*?left:calc\(var\(--mac-sidebar-pane\) - 17px\)/);
  assert.match(desktop,/&\.mac-sidebar-collapsed \{ --web-sidebar:0px; \}/);
  assert.match(desktop,/&\.mac-sidebar-collapsed \.web-sidebar \{[\s\S]*?transform:translateX\(-100%\)/);
  assert.match(desktop,/&\.mac-sidebar-collapsed \.mac-sidebar-toggle \{[\s\S]*?left:0/);
});

test('Mac artist, playlist, and album song lists use three columns',()=>{
  assert.match(desktop,/\.mac-ipad-content \.screen-artist \.artist-song-list,[\s\S]*?\.mac-ipad-content \.screen-playlist \.playlist-song-list,[\s\S]*?\.mac-ipad-content \.album-tracks \.song-list \{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\);[\s\S]*?column-gap:24px;[\s\S]*?background:transparent!important/);
  assert.match(desktop,/\.mac-ipad-content \.screen-playlist \.playlist-song-list > \.row,[\s\S]*?\.mac-ipad-content \.album-tracks \.song-list > \.row,[\s\S]*?padding-inline:0/);
});

test('Mac artist songs, history, and albums occupy separate grid rows',()=>{
  assert.match(desktop,/\.screen-artist \.interface-detail-layout > \.artist-detail-songs \{[\s\S]*?grid-row:2;/);
  assert.match(desktop,/\.screen-artist \.interface-detail-layout > \.artist-detail-albums \{[\s\S]*?grid-row:3;/);
  assert.match(layout,/const pending=pendingSectionScroll\.current;[\s\S]*?page=routeScrollPage\(screen\);[\s\S]*?page\.scrollTo\(0,applied\)/);
});

test('Mac ambient artwork covers the full window and short-page remainder',()=>{
  assert.match(layout,/<MacWindowBackdrops screen=\{screen\} id=\{id\}\/>/);
  assert.match(layout,/<NativeAppBackdrop className="mac-window-ambient-backdrop"\/>/);
  assert.match(layout,/className="mac-window-detail-backdrop"/);
  assert.match(layout,/!MAC_DESKTOP&&BROWSER_PREVIEW&&ambientScreen&&<><NativeAppBackdrop\/>/);
  assert.match(layout,/IOS_APP&&!immersive&&screen!=='player'&&<>[\s\S]*?<NativeAppBackdrop className="ios-content-ambient-backdrop"\/>[\s\S]*?<MacDetailArtworkBackdrop active=\{screen==='album'\|\|screen==='artist'\|\|screen==='playlist'\} detailKey=\{screen==='album'\|\|screen==='artist'\|\|screen==='playlist'\?pathOf\(screen,id\):''\} className="ios-content-detail-backdrop"\/>/);
  assert.match(desktop,/\.mac-window-ambient-backdrop \{[\s\S]*?position:fixed;[\s\S]*?inset:0;[\s\S]*?width:100vw;[\s\S]*?height:100vh;[\s\S]*?min-height:100vh;[\s\S]*?opacity:1;/);
  assert.doesNotMatch(desktop,/mac-window-ambient-backdrop\.is-detail-suppressed/);
  assert.match(desktop,/\.mac-window-detail-backdrop/);
});

test('detail artwork cross-fades without remount flashes or CORS preload loss',()=>{
  assert.match(layout,/<NativeAppBackdrop className="ios-content-ambient-backdrop"\/>/);
  assert.match(layout,/<MacDetailArtworkBackdrop active=\{screen==='album'\|\|screen==='artist'\|\|screen==='playlist'\} detailKey=\{screen==='album'\|\|screen==='artist'\|\|screen==='playlist'\?pathOf\(screen,id\):''\} className="ios-content-detail-backdrop"\/>/);
  assert.doesNotMatch(layout,/ios-title-blend-backdrop|ios-title-detail-backdrop/);
  assert.match(layout,/type DetailArtworkSnapshot=\{routeKey:string;source:string\}/);
  assert.match(layout,/function DetailArtworkNavigationPreloader\(\) \{[\s\S]*?\[aria-label\^="Mở album:"\][\s\S]*?rememberPendingDetailArtwork\(image\.currentSrc\|\|image\.src\)/);
  assert.match(layout,/go: \(s, sid = null, view\) => \{[\s\S]*?const targetKey=pathOf\(s,sid\);[\s\S]*?if\(IOS_APP&&s==='album'\)\{[\s\S]*?consumePendingDetailArtwork\(\)[\s\S]*?publishMacDetailArtwork\(targetKey,prepared\)/);
  assert.match(layout,/const isNowPlayingAlbumRoute=[\s\S]*?parseAlbumId\(id\)[\s\S]*?albumId\(album\.artist,album\.title\)===nativeNowPlayingAlbumId\(\)/);
  assert.match(layout,/if\(IOS_APP&&isNowPlayingAlbumRoute\(sid\)\)publishMacDetailArtwork\(targetKey,''\);[\s\S]*?else if\(prepared\)publishMacDetailArtwork\(targetKey,prepared\)/);
  assert.match(layout,/const usesPlayerTheme=IOS_APP&&!!openedAlbumId&&openedAlbumId===nowPlayingAlbumId;[\s\S]*?const source=usesPlayerTheme\?'':/);
  assert.match(layout,/const activePath=useLocation\(\)\.pathname;[\s\S]*?const isActiveRoute=activePath===routeKey;/);
  assert.match(layout,/if\(!isActiveRoute\)return;[\s\S]*?if\(usesPlayerTheme\)/);
  assert.match(layout,/if\(usesPlayerTheme\)\{[\s\S]*?publishMacDetailArtwork\(routeKey,''\);[\s\S]*?return;/);
  assert.match(layout,/if\(macDetailArtworkSnapshot\.routeKey!==routeKey\)publishMacDetailArtwork\(routeKey,''\);/);
  assert.match(layout,/<DetailArtworkNavigationPreloader\/>/);
  assert.match(layout,/publishMacDetailArtwork\(routeKey,''\);/);
  assert.match(layout,/const source=active&&snapshot\.routeKey===detailKey\?snapshot\.source:'';/);
  assert.match(layout,/if\(active&&!source\)\{[\s\S]*?setLayers\(value=>!value\.current&&!value\.previous\?value:\{current:'',previous:''\}\)/);
  assert.match(layout,/const commit=\(\)=>\{[\s\S]*?if\(window\.location\.pathname===routeKey\)publishMacDetailArtwork\(routeKey,source\)/);
  assert.match(read('../src/lib/detail-ambient.ts'),/if\(screen==='album'\)[\s\S]*?album\?\.tracks[\s\S]*?if\(screen==='artist'\)[\s\S]*?artist\?\.albums/);
  assert.match(layout,/server that does not permit an[\s\S]*?anonymous CORS preload[\s\S]*?commit\(\);/);
  assert.doesNotMatch(layout,/<img[^>]*className=(?:"is-exiting"|\{showingCurrent\?'is-entering':'is-exiting'\})[^>]*crossOrigin=/);
  assert.doesNotMatch(layout,/className="is-entering"[^>]*onLoad=\{event=>applyAmbientPlaylistPalette/);
  assert.doesNotMatch(layout,/IOSDetailExitBackdrop|publishIOSDetailExit|iosDetailExitSnapshot/);
  assert.match(layout,/const showingCurrent=active&&!!source&&layers\.current===source;[\s\S]*?mac-detail-artwork-backdrop\$\{showingCurrent\?' is-active':' is-leaving'\}/);
  assert.match(layout,/className=\{showingCurrent\?'is-entering':'is-exiting'\}/);
  assert.match(appStyles,/:is\(\.ios-app,\.browser-preview\) \.mac-detail-artwork-backdrop \{[^}]*top:-64px;[^}]*bottom:-64px;[^}]*min-height:calc\(100% \+ 128px\);[^}]*background:transparent;/);
  assert.doesNotMatch(appStyles,/:is\(\.ios-app,\.browser-preview\) \.mac-detail-artwork-backdrop \{[^}]*#151518/);
  assert.match(appStyles,/:is\(\.ios-app,\.browser-preview\) \.mac-detail-artwork-backdrop img \{[^}]*inset:0;[^}]*width:100%;[^}]*height:100%;[^}]*transform:scale\(1\.2\);/);
  assert.doesNotMatch(appStyles,/:is\(\.ios-app,\.browser-preview\) \.mac-detail-artwork-backdrop img\.is-entering \{[^}]*animation:/);
  assert.doesNotMatch(appStyles,/:is\(\.ios-app,\.browser-preview\) \.mac-detail-artwork-backdrop img\.is-exiting \{[^}]*animation:/);
  assert.match(appStyles,/\.ios-app \.ios-content-ambient-backdrop,[\s\S]*?\.ios-app \.ios-content-detail-backdrop \{[^}]*position:absolute;[^}]*z-index:0;/);
  assert.match(appStyles,/\.ios-direct-routes \{[\s\S]*?position:relative; z-index:auto; width:100%;/);
  assert.match(appStyles,/\.has-ambient-backdrop \.screen-foreground:has\(> :is\(\.native-app-backdrop,\.mac-detail-artwork-backdrop\)\) \{ isolation:isolate; \}/);
  assert.match(appStyles,/\.has-ambient-backdrop \.screen-foreground > :is\(\.native-app-backdrop,\.mac-detail-artwork-backdrop\) \{ z-index:0; \}/);
  assert.match(appStyles,/:is\(\.ios-app,\.browser-preview\) \.mac-detail-artwork-backdrop\.is-active \{ animation:mac-detail-backdrop-from-theme 1\.8s/);
  assert.match(appStyles,/:is\(\.ios-app,\.browser-preview\) \.mac-detail-artwork-backdrop\.is-leaving \{ animation:mac-detail-backdrop-to-theme 2\.2s/);
  assert.doesNotMatch(appStyles,/:is\(\.ios-app,\.browser-preview\) \.mac-detail-artwork-backdrop::after/);
  assert.doesNotMatch(desktop,/\.mac-detail-artwork-backdrop::after/);
});

test('Mac detail pages layer their artwork over the persistent player theme',()=>{
  assert.match(desktop,/\.mac-window-ambient-backdrop[\s\S]*?z-index:0/);
  assert.match(desktop,/mac-ipad-desktop \{[\s\S]*?\.mac-player-split-shell > \.app-content \{[\s\S]*?z-index:1!important;/);
  assert.match(layout,/function MacWindowBackdrops\(\{screen,id\}[\s\S]*?<NativeAppBackdrop className="mac-window-ambient-backdrop"\/>[\s\S]*?<MacDetailArtworkBackdrop active=\{detail\}/);
  assert.match(layout,/className="mac-window-detail-backdrop"/);
  assert.match(desktop,/\.mac-window-detail-backdrop/);
  assert.match(layout,/MAC_DESKTOP \? <ReactRoutes>[\s\S]*?element=\{<ScreenPage screen=\{s\} \/>\}[\s\S]*?<\/ReactRoutes> : IOS_APP/);
});

test('iPhone route changes retain an ambient underlay while page artwork decodes',()=>{
  assert.match(layout,/IOS_APP&&!immersive&&<div className="ios-route-ambient-underlay" aria-hidden="true"\/>/);
  assert.match(layout,/MAC_DESKTOP \? <ReactRoutes>[\s\S]*?<\/ReactRoutes> : IOS_APP \? <div className="ios-direct-routes"><IOSAnimationRoutes>[\s\S]*?<\/IOSAnimationRoutes><\/div> : <AnimationRoutes>/);
  assert.match(layout,/NavigationType, Routes as ReactRoutes, useNavigationType/);
  assert.match(appStyles,/\.ios-route-ambient-underlay \{[\s\S]*?position:fixed; inset:0; z-index:0; pointer-events:none;[\s\S]*?--playlist-tone-1[\s\S]*?--playlist-tone-5[\s\S]*?--playlist-tone-8/);
  assert.match(appStyles,/\.ios-app \.has-ambient-backdrop > \.app-content \{ position:relative; z-index:1; \}/);
  assert.match(appStyles,/\.ios-app \.ios-content-ambient-backdrop \{ background:transparent; \}/);
});

test('iPhone route pages restore route-keyed scroll while retaining route animation',()=>{
  assert.match(layout,/function IOSScreenRoute\(\{screen\}:\{screen:Screen\}\) \{[\s\S]*?Page scroll is keyed by the full route[\s\S]*?return <ScreenPage screen=\{screen\}\/>;/);
  assert.doesNotMatch(layout,/function IOSScreenRoute[\s\S]{0,600}?window\.scrollTo\(0,0\)/);
  assert.doesNotMatch(layout,/<ScreenPage key=\{location\.pathname\} screen=\{screen\}\/>/);
  assert.match(layout,/IOS_APP \? <div className="ios-direct-routes"><IOSAnimationRoutes>[\s\S]*?element=\{<IOSScreenRoute screen=\{s\} \/>\}[\s\S]*?<\/IOSAnimationRoutes><\/div>/);
  assert.doesNotMatch(layout,/const resetDetailScroll=/);
  assert.match(layout,/<Page key=\{openFromTop\?viewKey:undefined\} className=\{`sc screen-\$\{screen\}`\} hideScrollbar name=\{viewKey\} restoreScroll=\{!openFromTop\}>/);
  assert.doesNotMatch(layout,/<Page className=\{`sc screen-\$\{screen\}`\} hideScrollbar restoreScrollOnBack>/);
  assert.match(appStyles,/\.ios-direct-routes \{[\s\S]*?position:relative; z-index:auto; width:100%; height:100svh; min-height:0; overflow:hidden;/);
  assert.match(appStyles,/\.ios-direct-routes \.zaui-routes,[\s\S]*?\.ios-direct-routes \.zaui-routes-item \{\s*width:100%; height:100svh; min-height:0; overflow:hidden;/);
  assert.match(appStyles,/\.ios-direct-routes \.sc\.zaui-page \{[\s\S]*?width:100%; height:100svh; min-height:0; overflow-x:hidden; overflow-y:auto;/);
  assert.doesNotMatch(appStyles,/\.ios-direct-routes[\s\S]{0,700}-webkit-overflow-scrolling:touch/);
  assert.match(appStyles,/\.ios-direct-routes \.zaui-routes-item \{[\s\S]*?backface-visibility:visible;[\s\S]*?transform:none;[\s\S]*?will-change:auto;/);
  assert.doesNotMatch(appStyles,/\.ios-direct-routes \.zaui-routes-item \{[^}]*contain:paint;/);
  assert.match(appStyles,/\.ios-app \.ios-direct-routes \.zaui-routes-item \{[\s\S]*?zaui-routes-forward-enter-active[\s\S]*?transition:transform 440ms[\s\S]*?backface-visibility:hidden;[\s\S]*?will-change:transform,opacity;/);
});

test('iPhone logical Back explicitly runs the reverse route transition',()=>{
  assert.match(layout,/function markIOSBackwardRoute\(\) \{[\s\S]*?document\.body\.dataset\.routeDirection='backward';[\s\S]*?delete document\.body\.dataset\.routeDirection;[\s\S]*?\},520\);/);
  assert.match(layout,/back: \(\) => \{[\s\S]*?markIOSBackwardRoute\(\);[\s\S]*?direction: 'backward'/);
  assert.match(layout,/const back = \(\) => \{[\s\S]*?markIOSBackwardRoute\(\);[\s\S]*?direction: 'backward'/);
  assert.match(appStyles,/body\.ios-app\[data-route-direction="backward"\] \.zaui-routes \{[\s\S]*?\.zaui-routes-forward-enter \{ transform:translate3d\(-20%,0,0\); opacity:0; \}[\s\S]*?\.zaui-routes-forward-exit-active \{ transform:translate3d\(100%,0,0\); opacity:0; pointer-events:none; \}/);
  assert.match(layout,/function IOSAnimationRoutes\([\s\S]*?navigationType===NavigationType\.Pop\?'backward':'forward';[\s\S]*?<TransitionGroup className="zaui-routes"[\s\S]*?classNames=\{`zaui-routes-\$\{direction\}`\}/);
  assert.doesNotMatch(layout,/initialX\.current|setAnimate\?\./);
});

test('iPhone titles use lightweight translucent white without duplicate blend backdrops',()=>{
  assert.match(layout,/<NativeAppBackdrop className="ios-content-ambient-backdrop"\/>/);
  assert.match(layout,/<MacDetailArtworkBackdrop active=\{screen==='album'\|\|screen==='artist'\|\|screen==='playlist'\} detailKey=/);
  assert.doesNotMatch(layout,/ios-screen-ambient-backdrop|ios-screen-detail-backdrop/);
  assert.doesNotMatch(appStyles,/ios-screen-ambient-backdrop|ios-screen-detail-backdrop/);
  assert.match(appStyles,/\.ios-app \.ios-content-detail-backdrop \{ z-index:0; \}/);
  assert.match(appStyles,/\.has-ambient-backdrop :is\([\s\S]*?\.screen-foreground \.sec,[\s\S]*?color:#fff!important;[\s\S]*?opacity:\.35;[\s\S]*?mix-blend-mode:normal;/);
  assert.doesNotMatch(appStyles,/mix-blend-mode:overlay/);
  assert.match(appStyles,/\.has-ambient-backdrop :is\([\s\S]*?\.screen-foreground \.song-title,[\s\S]*?opacity:1!important;[\s\S]*?-webkit-text-fill-color:currentColor;/);
  assert.match(appStyles,/\.playlist-detail-copy \.playlist-heading-row > \.sec \{[\s\S]*?opacity:1!important;[\s\S]*?-webkit-text-fill-color:var\(--text\);/);
  assert.match(appStyles,/body\.ios-app \.has-ambient-backdrop \.screen-foreground \.playlist-detail-copy \.playlist-heading-row > \.sec \{[\s\S]*?-webkit-text-fill-color:var\(--text\);[\s\S]*?-webkit-background-clip:border-box!important;[\s\S]*?mix-blend-mode:normal!important;/);
});

test('Mac titles use the same lightweight translucent white treatment',()=>{
  assert.doesNotMatch(layout,/mac-content-ambient-backdrop|mac-content-detail-backdrop/);
  assert.doesNotMatch(desktop,/mac-content-ambient-backdrop|mac-content-detail-backdrop/);
  assert.doesNotMatch(appStyles,/mix-blend-mode:overlay/);
  assert.match(appStyles,/\.screen-foreground \.song-title-line > \.title15,[\s\S]*?mix-blend-mode:normal!important;/);
  assert.doesNotMatch(player,/--ambient-player-title-image/);
  assert.doesNotMatch(layout,/--ambient-detail-title-image/);
  assert.match(desktop,/\.has-ambient-backdrop :is\([\s\S]*?\.screen-foreground \.sec-side > \.side,[\s\S]*?color:#fff!important;[\s\S]*?opacity:\.5;[\s\S]*?mix-blend-mode:normal;/);
  assert.doesNotMatch(desktop,/\.has-ambient-backdrop :is\([\s\S]*?-webkit-text-fill-color:#fff;/);
  assert.doesNotMatch(desktop,/background-attachment:fixed,fixed;[\s\S]*?-webkit-background-clip:text/);
  assert.doesNotMatch(desktop,/\.artist-detail-header-copy > \.shortcut-target > \.pretty/);
  assert.doesNotMatch(desktop,/\.web-header h1\s*\n\s*\) \{/);
  assert.match(desktop,/\.playlist-detail-copy \.playlist-heading-row > \.sec \{[\s\S]*?-webkit-text-fill-color:var\(--text\);[\s\S]*?background:none;/);
});

test('Mac song lists balance short lists and fill long columns to fifteen rows',()=>{
  assert.match(layout,/function MacBalancedSongColumns\(\)/);
  assert.match(layout,/return observeSongColumns\(root\)/);
  assert.match(desktop,/\[data-balanced-song-columns="true"\] \{[\s\S]*?grid-template-rows:repeat\(var\(--song-grid-rows,15\),minmax\(50px,auto\)\)[\s\S]*?grid-auto-flow:column;[\s\S]*?grid-auto-columns:calc\(\(100% - 48px\)\/3\)[\s\S]*?overflow-x:auto/);
  assert.match(desktop,/\[data-balanced-song-columns="true"\] \{[\s\S]*?scrollbar-width:none/);
  assert.match(desktop,/\[data-balanced-song-columns="true"\]::-webkit-scrollbar \{ display:none; \}/);
  assert.match(desktop,/\[data-balanced-song-columns="true"\] > \* \{[\s\S]*?grid-column:var\(--song-grid-column\);[\s\S]*?grid-row:var\(--song-grid-row\)/);
  assert.doesNotMatch(detail,/artist-song-grid-rows/);
});

test('Desktop overview panels use a ten-percent surface and compact ordered highlights',()=>{
  assert.match(desktop,/\.web-dashboard \.web-summary,[\s\S]*?\.web-dashboard \.web-panel,[\s\S]*?\.web-dashboard \.web-highlights \{ background:color-mix\(in srgb,var\(--surface\) 10%,transparent\); \}/);
  assert.match(desktop,/\.web-highlight \{[\s\S]*?height: auto;[\s\S]*?padding: 10px 0/);
  assert.match(vm,/\{label:"Top artist"[\s\S]*?\{label:"Tăng hạng"[\s\S]*?\{label:"Top Albums"[\s\S]*?\{label:"Top song"/);
});

test('Mac Today shows eighteen Best albums in three rows while the full shelf page uses five-column physical rows',()=>{
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-overview-row > \.card\.pad \.weekly-grouped-chart,[\s\S]*?\.today-artist-week-plot \.weekly-grouped-chart \{[\s\S]*?width:100%;[\s\S]*?max-width:none/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.playlist-album-page \{[\s\S]*?grid-template-columns:repeat\(6,minmax\(0,1fr\)\);[\s\S]*?grid-template-rows:repeat\(3,auto\)/);
  assert.match(read('../src/screens/main.tsx'),/MAC_DESKTOP\?albums\.slice\(0,18\)/);
  assert.match(read('../src/components/playlist-album-covers.tsx'),/const pageSize=MAC_DESKTOP\?18:9/);
  assert.match(read('../src/components/playlist-album-covers.tsx'),/const shelfColumns=MAC_DESKTOP\?5:3/);
  assert.match(desktop,/\.mac-ipad-content \.best-albums-screen \.playlist-album-page \{[\s\S]*?grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(desktop,/\.mac-ipad-content \.best-albums-screen \.playlist-album-shelf-row \{[\s\S]*?grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(desktop,/data-shelf-columns="5"\]\[data-cover-count="5"\][^}]*90%/);
  assert.match(desktop,/\.mac-ipad-content \.screen-artist \.album-grid \{[\s\S]*?grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/);
  assert.match(vm,/MAC_DESKTOP \? \{ h: 100, barWidth: 7, barStep: 8, barRadius: 0, axisGutter: 26, hideLabels: true \}/);
  assert.match(charts,/rx: o\.barRadius \?\? 0/);
  assert.match(desktop,/\.today-summary-card \.today-summary-total \{ font-size:35px; \}/);
});

test('Album grids pack cover columns without horizontal gaps',()=>{
  assert.match(desktop,/\.album-grid \{ grid-template-columns: repeat\(8, minmax\(0, 1fr\)\); gap: 16px 0; \}/);
  assert.match(appStyles,/body \.album-grid\.list-display-grid \{ column-gap:0 !important; row-gap:var\(--list-row-gap\) !important; \}/);
});

test('Album detail shows its monthly listening and rank history below the track actions',()=>{
  assert.match(albumScreen,/libraryCountLabel[\s\S]*?match\(\/\\\/\\s\*\(\\d\+\)\//);
  assert.match(albumScreen,/disabled=\{albumAlreadyFull\}[\s\S]*?if\(loadRequested\)setAttempt/);
  assert.match(albumScreen,/album-track-actions[\s\S]*?album-monthly-history-chart-desktop[\s\S]*?vm\.ch\.alh/);
  assert.match(albumScreen,/album-monthly-history-chart-desktop[\s\S]*?<ArtistAlbumsSection albums=\{album\.artistAlbums\}/);
  assert.match(albumScreen,/aria-label="Thông tin album"[\s\S]*?album-monthly-history-chart-mobile[\s\S]*?vm\.ch\.alh/);
  assert.match(appStyles,/\.album-monthly-history-chart,[\s\S]*?\.artist-monthly-history-chart \{[\s\S]*?margin:14px var\(--screen-gutter\) 16px;[\s\S]*?--chart-font-size:10px/);
  assert.match(appStyles,/\.album-monthly-history-chart svg,[\s\S]*?\.artist-monthly-history-chart svg \{[\s\S]*?width:100%;[\s\S]*?height:auto/);
  assert.match(vm,/\(DESKTOP_WEB \|\| MAC_DESKTOP\) \? \{ w: 1100, h: 250 \} : \{\}/);
});

test('Artist detail shows its compact monthly history between songs and albums',()=>{
  assert.match(detail,/artist-song-list[\s\S]*?vm\.ch\?\.ah[\s\S]*?artist-monthly-history-chart[\s\S]*?<AlbumGrid albums=\{a\.albums\}/);
  assert.doesNotMatch(detail,/\{a\.albums\.length\} Albums trong thư viện/);
  assert.match(vm,/ch\.ah = songHistoryChart[\s\S]*?\(DESKTOP_WEB \|\| MAC_DESKTOP\) \? \{ w: 1100, h: 250 \} : \{\}/);
});

test('Song detail uses the compact chart ratio and two-line similar-song copy',()=>{
  assert.match(vm,/ch\.sh = songHistoryChart[\s\S]*?\(DESKTOP_WEB \|\| MAC_DESKTOP\) \? \{ w: 1100, h: 250 \} : \{\}/);
  assert.match(detail,/tones=\{Object\.fromEntries[\s\S]*?year:row\.year/);
  assert.match(detail,/years=\{Object\.fromEntries[\s\S]*?row\.year&&row\.album[\s\S]*?canonicalAlbum/);
  assert.match(detail,/fallbackRelease=\{\{artist:s\.artist,album:s\.originalAlbum \|\| s\.album[\s\S]*?Năm phát hành/);
  assert.match(read('../src/screens/discovery.tsx'),/<SongTitle title=\{track\.title\}[\s\S]*?<div className="song-album-line">[\s\S]*?track\.artist[\s\S]*?Năm phát hành/);
  assert.match(read('../src/screens/discovery.tsx'),/year:track\.year \|\| \(track\.album \? years\[similarAlbumKey\(track\.artist,track\.album\)\]/);
  assert.doesNotMatch(read('../src/screens/discovery.tsx'),/track\.album && <div className="song-album-line">/);
});

test('Mac Today merges the weekly chart into the artist table and moves summaries left',()=>{
  assert.match(main,/!MAC_DESKTOP && <ChartCard>/);
  assert.match(main,/!MAC_DESKTOP && <SecSide title=\{section\('artists'\)\.label\}/);
  assert.match(main,/MAC_DESKTOP \? <div className="today-artist-prelude today-artist-prelude-head">/);
  assert.match(main,/\{MAC_DESKTOP \? "Tuần này" : "Σ"\}/);
  assert.doesNotMatch(main,/Cao nhất\/thứ/);
  assert.match(desktop,/\.web-sidebar nav button\.active \{ background: transparent; border-color: transparent; color: var\(--accent\)/);
  assert.match(main,/MAC_DESKTOP[\s\S]*?minmax\(190px,5fr\) repeat\(7,minmax\(0,1fr\)\) minmax\(24px,\.67fr\)/);
  assert.match(main,/MAC_DESKTOP && <div className="today-artist-week-chart"[\s\S]*?\{weekSummaries\}[\s\S]*?className="today-artist-week-legend"[\s\S]*?className="today-artist-week-plot"[\s\S]*?className="today-artist-table-head"/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-overview-row \{[\s\S]*?display:none/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-artist-week-chart \{[\s\S]*?display:grid/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-artist-week-chart > \.today-week-pair \{[\s\S]*?grid-column:1;[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(main,/MAC_DESKTOP && <div className="today-year-summary today-summary-card"/);
  assert.match(main,/MAC_DESKTOP && <div className="today-alltime-summary today-summary-card"/);
  assert.match(main,/className="today-summary-sub t2">\{vm\.yr\.sub\}/);
  assert.match(main,/className="today-summary-sub t2">\{vm\.at\.sub\}/);
  assert.match(main,/style=\{\{ color: vm\.yr\.col \}\}>\{vm\.yr\.chg\}/);
  assert.doesNotMatch(main,/today-summary-period/);
  assert.match(vm,/const yearDelta=previousYearPlays == null \? null : effectivePlays\(s\.year\)-previousYearPlays/);
  assert.match(vm,/chg: compactDelta\(yearDelta,null,"năm trước"\)/);
  assert.match(vm,/col: increaseColor\(yearChange,"var\(--text3\)"\)/);
  assert.match(main,/MAC_DESKTOP && cl\.peak > 0 && <span className="today-artist-day-peak">/);
  assert.match(desktop,/\.today-artist-day-peak \{ color:var\(--accent\); font-size:11px; font-weight:700; \}/);
  assert.match(vm,/pull\("todayArtist30d", "\/charts\/artists\?window=1m&limit=5000", true\)/);
  assert.match(vm,/pull\("todayArtistPreviousWeek", `\/charts\/artists\?window=week&asOf=\$\{addDays\(weekStart, -1\)\}&limit=5000`, true\)/);
  assert.match(vm,/plays30d: artist30dPlays\.get\(fold\(r\.artist\)\), previousWeekPlays: previousWeekPlays\.get\(fold\(r\.artist\)\)/);
  assert.match(main,/className="today-artist-prelude today-artist-prelude-head"[\s\S]*?30 ngày[\s\S]*?Tuần trước/);
  assert.match(main,/className="today-artist-prelude"[\s\S]*?r\.plays30d[\s\S]*?r\.previousWeekPlays/);
  assert.match(main,/className=\{MAC_DESKTOP && typeof cl\.v === "number" \? "today-artist-day-value" : undefined\}/);
  assert.match(desktop,/\.today-artist-prelude \{[\s\S]*?grid-template-columns:minmax\(0,3fr\) minmax\(42px,1fr\) minmax\(52px,1fr\)/);
  assert.doesNotMatch(main,/today-artist-current-week-title/);
  assert.match(main,/const limit=MAC_DESKTOP \? 24 : DESKTOP_WEB/);
  assert.match(main,/const albumLimit=vm\.periodAllTime \? \(MAC_DESKTOP \? ALBUM_ALL_TIME_LIMIT/);
  assert.match(vm,/const artistAllTimeLimit = \(preference:unknown\) => MAC_DESKTOP \? 24/);
  assert.match(vm,/const albumAllTimeLimit = \(preference:unknown\) => MAC_DESKTOP \? 24/);
  assert.match(desktop,/\.screen-top100 \.web-song-grid \{[\s\S]*?display:grid;[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(desktop,/\.screen-top100 \.web-song-grid \{[\s\S]*?row-gap:4px;/);
  assert.match(desktop,/\.screen-top100 \.web-song-grid \.song-row \{[\s\S]*?padding-top:2px;[\s\S]*?padding-bottom:2px;[\s\S]*?height:60px;[\s\S]*?min-height:60px/);
  assert.match(desktop,/\.screen-top100 \.web-song-grid \.song-copy \{[\s\S]*?height:54px;[\s\S]*?overflow:hidden/);
  assert.match(desktop,/\.today-alltime-summary \{ order:1; \}[\s\S]*?\.today-year-summary \{ order:2; \}[\s\S]*?\.today-month-summary \{ order:3; \}[\s\S]*?\.today-week-summary \{ order:4; \}/);
  assert.match(desktop,/grid-template-rows:auto minmax\(0,1fr\);[\s\S]*?column-gap:8px;[\s\S]*?row-gap:2px;/);
  assert.doesNotMatch(desktop,/\.mac-ipad-content \.web-overview-body/);
  assert.doesNotMatch(read('../src/screens/desktop.tsx'),/orderedBlocks|MAC_DESKTOP/);
  assert.match(vm,/const DESKTOP_OVERVIEW = DESKTOP_WEB \|\| MAC_DESKTOP/);
  assert.match(vm,/if \(DESKTOP_OVERVIEW && weeks\.length\)/);
  assert.match(vm,/if \(DESKTOP_OVERVIEW && p\.scope !== "Tháng" && p\.scope !== "Tháng trước"\)/);
  assert.match(vm,/Top \$\{DESKTOP_OVERVIEW \? 12 : 6\} Artists/);
  assert.match(desktop,/\.screen-periodTop \.ranking-controls-sticky \{[\s\S]*?margin-bottom:12px/);
  assert.match(desktop,/\.screen-topPlaylists \.overview-playlist-grid \{[\s\S]*?grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/);
  assert.match(desktop,/\.ranking-controls-sticky \{[\s\S]*?background:transparent;[\s\S]*?backdrop-filter:none/);
  assert.match(desktop,/\.screen-trend \.rising-artist-month \{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(desktop,/\.screen-trend \.rising-song-month \{[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(main,/maxRows=\{MAC_DESKTOP\?9:undefined\}/);
  assert.match(desktop,/\.today-artist-day-value \{ color:var\(--text2\); \}/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-artist-week-chart \.today-summary-card \{[\s\S]*?padding:6px 14px;[\s\S]*?grid-template-rows:40px 18px auto;[\s\S]*?background:transparent;[\s\S]*?box-shadow:none/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-artist-week-chart \.today-summary-plays \{[\s\S]*?height:40px/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-artist-week-legend \{[\s\S]*?grid-column:2 \/ -1/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-artist-week-legend > div \{[\s\S]*?flex-direction:row;[\s\S]*?gap:12px/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-artist-week-plot \{[\s\S]*?grid-column:2 \/ -1;[\s\S]*?--chart-font-size:10px/);
  assert.match(desktop,/\.weekly-grouped-chart-shared-axis line \{[\s\S]*?stroke-width:\.5px!important;[\s\S]*?vector-effect:non-scaling-stroke/);
  assert.match(desktop,/\.mac-ipad-content \.screen-today \.today-artist-table-head \{[\s\S]*?border-top:0;[\s\S]*?margin-top:8px/);
  assert.match(desktop,/\.today-artist-table-head \+ \.today-artist-row \{[\s\S]*?border-top:0!important/);
});

test('Mac Now Playing starts lower only when no history precedes it',()=>{
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-scroll \{[\s\S]*?inset:0;[\s\S]*?scroll-padding-top:40px/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-scroll \{[\s\S]*?overflow-y:auto;[\s\S]*?scrollbar-width:thin;[\s\S]*?padding-bottom:72px/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-scroll > \.native-player-current-flow:first-child \{[\s\S]*?padding-top:12px/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-current-flow \{[\s\S]*?display:flex;[\s\S]*?flex-direction:column;[\s\S]*?min-height:100%/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-current-flow > \.native-now-playing \{ order:3; padding-top:16px; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-current-flow:not\(\.has-current-queue-history\) > \.native-now-playing \{ order:2; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-current-queue-history \{ order:2; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-inline-history\[aria-label="Lịch sử hệ thống"\] \{ order:1; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-queue-heading \{ order:4; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-added-queue-list,[\s\S]*?\.mac-now-playing-pane \.native-original-queue-list \{ order:5; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-current-flow > \.native-queue-section \{[\s\S]*?display:contents/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-inline-history\[aria-label="Lịch sử hệ thống"\] \{ order:1; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-history-heading \{[\s\S]*?text-transform:uppercase/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-history-icon \{[\s\S]*?margin-left:auto/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-history-icon svg \{[\s\S]*?fill:none;[\s\S]*?stroke:currentColor/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-queue-heading \{[\s\S]*?display:flex;[\s\S]*?text-transform:uppercase/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-inline-history\[aria-label="Lịch sử hệ thống"\] \{ padding-bottom:6px; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-current-queue-history \.mac-expanded-history-heading strong \{[\s\S]*?font-size:9px;[\s\S]*?font-weight:600/);
  assert.match(desktop,/\.mac-expanded-current-queue-history \.mac-expanded-history-heading strong,[\s\S]*?\.mac-expanded-queue-heading > strong \{ display:none; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-queue-heading \{[\s\S]*?padding:4px 8px 0/);
  assert.match(desktop,/\.mac-now-playing-pane \.mac-expanded-queue-heading strong \{[\s\S]*?font-size:9px;[\s\S]*?font-weight:600/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-now-playing,[\s\S]*?\.mac-now-playing-pane \.native-queue-section \{[\s\S]*?position:relative;[\s\S]*?height:auto/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-title \{ font-size:17px; font-weight:600; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-copy \{ gap:2px; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-queue-tools \{ display:none; \}/);
});

test('Mac Now Playing uses a translucent pane and right-aligns its queue action',()=>{
  assert.match(desktop,/\.mac-now-playing-pane \{[\s\S]*?background:rgba\(13,14,18,\.18\)/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-player-backdrop \{[\s\S]*?background:transparent;[\s\S]*?opacity:\.38/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-queue-tools \{ display:none; \}/);
  assert.match(desktop,/\.mac-player-expanded \.mac-now-playing-pane \.native-now-playing,[\s\S]*?scrollbar-width:thin;[\s\S]*?scrollbar-color:rgba\(255,255,255,\.32\) transparent/);
  assert.match(desktop,/\.mac-player-expanded \.mac-now-playing-pane \.native-queue-section::\-webkit-scrollbar \{[\s\S]*?display:block;[\s\S]*?width:8px/);
});

test('Mac right-click menus anchor at the pointer instead of using the bottom sheet',()=>{
  assert.match(shortcuts,/pointerAnchor=useRef<ShortcutMenuAnchor\|null>\(null\)/);
  assert.match(shortcuts,/latest\.current\(MAC_DESKTOP\?pointerAnchor\.current \|\| undefined:undefined\)/);
  assert.match(shortcuts,/if\(MAC_DESKTOP&&e\.button===2\)\{\s*e\.stopPropagation\(\);gesture\.current!\.blockClick\(\);\s*return;\s*\}/);
  assert.match(shortcuts,/onContextMenu:[\s\S]*?pointerAnchor\.current=\{x:e\.clientX,y:e\.clientY\};[\s\S]*?latest\.current\(pointerAnchor\.current\)/);
  assert.match(shortcuts,/className=\{`shortcut-backdrop\$\{anchor\?' mac-context-shortcut':''\}`\}/);
  assert.match(shortcuts,/anchor\?document\.body:portalTarget/);
  assert.match(main,/menu\(MAC_DESKTOP\?\{x:e\.clientX,y:e\.clientY\}:undefined\)/);
  assert.match(main,/longPress\(\(\)=>latest\.current\(MAC_DESKTOP\?pointerAnchor\.current:undefined\)\)/);
  assert.match(main,/TopPlaylistActionMenu playlist=\{menu\.playlist\} anchor=\{menu\.anchor\}/);
  assert.match(playlists,/menu\(MAC_APP\?\{x:e\.clientX,y:e\.clientY\}:undefined\)/);
  assert.match(playlists,/longPress\(\(\)=>latest\.current\(MAC_APP\?pointerAnchor\.current:undefined\)\)/);
  assert.match(playlists,/PlaylistMenu playlist=\{menu\.playlist\} anchor=\{menu\.anchor\}/);
  const queueRow=player.slice(player.indexOf('function QueueRow'),player.indexOf('const MemoQueueRow'));
  assert.match(queueRow,/onContextMenu=\{event => \{[\s\S]*?menu\(\{ x: event\.clientX, y: event\.clientY \}\)/);
  assert.match(desktop,/\.shortcut-backdrop\.mac-context-shortcut > \.shortcut-sheet \{[\s\S]*?position:fixed;[\s\S]*?animation:mac-context-menu-in/);
  assert.match(desktop,/\.shortcut-backdrop\.mac-context-shortcut:has\(\.shortcut-history-body\) > \.shortcut-sheet \{[\s\S]*?width:min\(390px,calc\(100vw - 16px\)\)/);
  assert.match(desktop,/\.shortcut-backdrop\.mac-context-shortcut \.shortcut-history-body \{[\s\S]*?aspect-ratio:342 \/ 168;[\s\S]*?--chart-font-size:10px/);
  assert.match(shortcuts,/if\(longPressTriggered\.current\)return/);
  assert.match(desktop,/\.shortcut-backdrop > \.shortcut-sheet \{[\s\S]*?background:rgba\(20,20,23,\.28\)[\s\S]*?outline:none;[\s\S]*?backdrop-filter:blur\(16px\)/);
});

test('Mac trackpad preferences preserve assignments while the runtime handler is disabled',()=>{
  assert.match(trackpadPreferences,/two_finger_swipe_right: 'back'/);
  assert.match(trackpadPreferences,/two_finger_swipe_left: 'search'/);
  assert.match(trackpadPreferences,/two_finger_pinch: 'mac-player-collapse'/);
  assert.match(trackpadPreferences,/two_finger_spread: 'mac-player-expand'/);
  assert.match(trackpadPreferences,/two_finger_tap_item: 'item-open-menu'/);
  assert.match(trackpadPreferences,/music-stats:mac-trackpad-preferences:v1/);
  assert.doesNotMatch(trackpadPreferences,/postJson|SYNC_PATH/);
  assert.match(gestureSettings,/Trackpad · Mac/);
  assert.match(gestureSettings,/không đồng bộ với gesture cảm ứng iPhone\/iPad/);
});

test('Mac trackpad keeps vertical and nested horizontal scrolling available',()=>{
  assert.match(trackpadHandler,/Math\.abs\(deltaX\) >= 96/);
  assert.match(trackpadHandler,/Math\.abs\(deltaX\) > Math\.abs\(deltaY\) \* 1\.35/);
  assert.match(trackpadHandler,/horizontalScrollerConsumesGesture/);
  assert.match(trackpadHandler,/deltaX > 0 \? 'two_finger_swipe_left' : 'two_finger_swipe_right'/);
  assert.match(macMain,/NSMagnificationGestureRecognizer/);
  assert.match(macMain,/dispatch\("two_finger_pinch"\)/);
  assert.match(macMain,/dispatch\("two_finger_spread"\)/);
  assert.match(layout,/MAC_PLAYER_COLLAPSE_EVENT,collapse/);
  assert.match(layout,/MAC_PLAYER_EXPAND_EVENT,expand/);
});

test('Mac song menus can start bulk queue selection with stable ordering',()=>{
  assert.match(shortcuts,/ShortcutIconLabel label="Chọn nhiều" kind="filter"/);
  assert.match(shortcuts,/const iphoneSelection=IOS_APP\|\|\(BROWSER_PREVIEW&&!MAC_DESKTOP\)/);
  assert.match(shortcuts,/selectMany=\{canShowShortcutMultiSelect\(entity,\{iphoneSelection,macDesktop:MAC_DESKTOP\}\)/);
  assert.match(shortcuts,/const inSelectionCorner=e\.clientX>=rect\.left&&e\.clientX<=rect\.left\+20&&e\.clientY>=rect\.top&&e\.clientY<=rect\.top\+20/);
  assert.match(shortcuts,/context\?\.startSelection\(entity,scope\)/);
  assert.match(shortcuts,/trailingActions[\s\S]+shortcut-select-many-actions[\s\S]+linkError/);
  assert.match(shortcuts,/selectMany&&e\.id&&e\.queueContext\?\.kind!=='nativeQueue'/);
  assert.match(shortcuts,/className="mac-bulk-queue-toolbar"/);
  assert.match(shortcuts,/enqueueSelected\('next'\)/);
  assert.match(shortcuts,/enqueueSelected\('after'\)/);
  assert.match(shortcuts,/enqueueSelected\('last'\)/);
  assert.match(shortcuts,/aria-label="Phát các bài đã chọn"[\s\S]+playSelected\(\)/);
  assert.match(shortcuts,/playSectionFromHereInNativeApp\(playable,0\)/);
  assert.match(shortcuts,/const pending=action==='next'\?\[\.\.\.ordered\]\.reverse\(\):ordered/);
  assert.match(shortcuts,/enqueueShortcutTrack\(item,action,false\)/);
  assert.match(desktop,/\.bulk-selection-target\.is-bulk-selected/);
  assert.match(desktop,/\.bulk-selection-target \.song-artwork::after \{[\s\S]+content:"";[\s\S]+border:1px solid/);
  assert.match(desktop,/\.bulk-selection-target\.is-bulk-selected \.song-artwork::after \{[\s\S]+border:0;[\s\S]+background:transparent;[\s\S]+box-shadow:none/);
  assert.match(desktop,/\.bulk-selection-target\.is-bulk-selected \{[\s\S]+box-shadow:none/);
  assert.match(desktop,/\.mac-bulk-queue-toolbar \{/);
  const filterPosition=shortcuts.indexOf('label="Chọn nhiều" kind="filter"');
  const standaloneWeightPosition=shortcuts.lastIndexOf('kind="weight"');
  assert.ok(filterPosition>=0&&standaloneWeightPosition>filterPosition);
});

test('iPhone multi-select is available in every song list but excluded from system history',()=>{
  assert.match(shortcuts,/function canShowShortcutMultiSelect[\s\S]*?entity\.bulkSelectable===false\)return false;[\s\S]*?if\(options\.iphoneSelection\)return true;/);
  assert.match(player,/bulkSelectable:editable&&!history/);
  assert.match(shortcuts,/if\(entity\.kind!=='song'\|\|entity\.bulkSelectable===false\)return false;/);
  assert.match(shortcuts,/\(MAC_DESKTOP\|\|iphoneSelection\)&&activeSelectionMode&&\(selected\.size>0\|\|emptyReviewSelection\|\|emptySongSelection\)&&createPortal/);
  assert.match(appStyles,/body:not\(\.browser-desktop\) \.bulk-selection-target/);
  assert.match(appStyles,/body:not\(\.browser-desktop\) \.bulk-selection-target \.song-artwork::after,[\s\S]*?width:15px;[\s\S]*?border-radius:2px/);
  assert.match(appStyles,/body:not\(\.browser-desktop\) \.bulk-selection-target\.is-bulk-selected \.song-artwork::after,[\s\S]*?border:0;[\s\S]*?background:transparent;[\s\S]*?color:var\(--accent\)/);
});

test('Mac queue bulk selection deletes selected upcoming rows while system history is not selectable',()=>{
  assert.match(player,/bulkSelectable:editable&&!history/);
  assert.match(player,/useShortcutSelection\(shortcutEntity\)/);
  assert.match(player,/shortcutSelection\.selectionMode&&editable&&!history/);
  assert.match(shortcuts,/const queueSelection=selected\.size>0&&Array\.from\(selected\.values\(\)\)\.every\(item=>item\.queueContext\?\.kind==='nativeQueue'\)/);
  assert.match(shortcuts,/const indexes=Array\.from\(new Set[\s\S]+\.sort\(\(a,b\)=>b-a\)/);
  assert.match(shortcuts,/await removeNativeQueueItems\(indexes\)/);
  assert.match(shortcuts,/ShortcutActionIcon kind="delete"/);
  assert.match(shortcuts,/const activeSelectionMode=[^;]*shortcutSelectionMode\(selectedValues\[0\]\)/);
});

test('Mac queue marks added items and can clear only the original upcoming queue',()=>{
  assert.match(musicBridge,/row\["preservedOnClear"\] = managedQueuePreservedOnClear/);
  assert.match(musicBridge,/func clearUpcomingQueue\(\) throws/);
  assert.match(musicBridge,/case "\/queue-clear-upcoming": try controller\.clearUpcomingQueue\(\)/);
  assert.match(musicBridge,/"queueEditable": !managedQueueApplePlaylistID\.isEmpty && !managedQueue\.isEmpty/);
  assert.match(musicBridge,/func removeQueueItem\(at index: Int\) throws/);
  assert.match(musicBridge,/func removeQueueItems\(at requestedIndexes: \[Int\]\) throws/);
  assert.match(musicBridge,/func editUpcomingQueue/);
  assert.match(musicBridge,/delete track rowNumber of q/);
  assert.match(musicBridge,/try editUpcomingQueue\(kept.map/);
  assert.match(musicBridge,/case "\/queue-remove-many":[\s\S]+controller\.removeQueueItems/);
  assert.match(musicBridge,/case "\/queue-remove":[\s\S]+controller\.removeQueueItem/);
});

test('Mac uses a stable web origin so artwork cache survives app replacement',()=>{
  assert.match(macMain,/NWEndpoint\.Port\(rawValue: 8766\)/);
  assert.doesNotMatch(macMain,/port: \.any/);
  assert.match(installMac,/pkill -TERM -x StatsMac/);
  assert.match(installMac,/Không thể đóng bản Sổ Nghe Nhạc đang chạy/);
});

test('Mac build produces a universal binary compatible with macOS 11',()=>{
  assert.match(buildMac,/MACOS_DEPLOYMENT_TARGET="11\.0"/);
  assert.match(buildMac,/for arch in arm64 x86_64/);
  assert.match(buildMac,/-target "\$arch-apple-macosx\$MACOS_DEPLOYMENT_TARGET"/);
  assert.match(buildMac,/lipo -create/);
  assert.match(buildMac,/security find-identity -v -p codesigning/);
  assert.match(buildMac,/Developer ID Application\|Apple Development/);
  assert.match(buildMac,/codesign --verify --deep --strict/);
  assert.doesNotMatch(buildMac,/codesign --force --deep --sign - /);
  assert.match(installMac,/security find-identity -v -p codesigning/);
  assert.match(installMac,/codesign --verify --deep --strict/);
  assert.doesNotMatch(installMac,/codesign --force --deep --sign - /);
});

test('Mac music bridge selects a free port and shares it with the web client',()=>{
  assert.match(musicBridge,/NWListener\(using: \.tcp, on: \.any\)/);
  assert.match(musicBridge,/self\.library\.setBridgePort\(port\.rawValue\)/);
  assert.match(macMain,/native=1&bridgePort=\\\(bridgePort\)/);
  assert.match(config,/export const NATIVE_LOOPBACK_ORIGIN = MAC_NATIVE_BRIDGE/);
});

test('catalog albums fall back to direct iTunes collection lookup',()=>{
  assert.match(discovery,/itunes\.apple\.com\/lookup/);
  assert.match(discovery,/entity:'song'/);
  assert.match(discovery,/const onlineRequests=\[discoveryGet\(path,signal\),catalogRequest\(\)\]/);
  assert.match(discovery,/const requests=MAC_APP \? onlineRequests : \[nativeRequest,\.\.\.onlineRequests\]/);
  assert.match(discovery,/if\(!MAC_APP\)\{[\s\S]*?const native=await nativeRequest/);
  assert.match(discovery,/if\(!resolvedId\)\{[\s\S]*?if\(MAC_APP\)return null/);
  assert.match(discovery,/const results=await Promise\.allSettled\(requests\)/);
});

test('Mac detail back button is icon-only and album cover refresh uses MediaLibrary',()=>{
  assert.match(desktop,/\.web-header button \{[\s\S]*?border:0;[\s\S]*?background:transparent/);
  assert.match(musicBridge,/func albumTracksJSON\(artist: String, album: String\)/);
  assert.match(musicBridge,/case "\/apple-album-tracks"/);
  assert.match(musicBridge,/http:\/\/127\.0\.0\.1:\\\(bridgePort\)\/artwork\?pid=/);
});

test('Mac bridge supplies recent Music history and retains playback transitions',()=>{
  assert.match(musicBridge,/func systemHistoryJSON\(excluding currentID: String, limit: Int = 30\)/);
  assert.match(musicBridge,/private var sessionHistory: \[\[String: Any\]\] = \[\]/);
  assert.match(musicBridge,/private var managedQueueHistory: \[\[String: Any\]\] = \[\]/);
  assert.match(musicBridge,/private var historyCache: \[\[String: Any\]\] = \[\]/);
  assert.match(musicBridge,/"duration": duration, "elapsed": number\(7\), "current": true/);
  assert.match(musicBridge,/let wasManagedQueueItem = managedQueue\.contains \{ persistentID\(\$0\.persistentID\) == currentTrackID \}[\s\S]*?let completedManagedItem = previousDuration > 0 && previousElapsed >= max\(0, previousDuration - 3\)[\s\S]*?if wasManagedQueueItem && completedManagedItem \{[\s\S]*?managedQueueHistory\.append\(previous\)/);
  assert.match(musicBridge,/else if !wasManagedQueueItem && completedManagedItem \{[\s\S]*?sessionHistory\.append\(previous\)/);
  assert.match(musicBridge,/let managedHistoryIDs = Set\(managedQueueHistory\.compactMap \{ \$0\["id"\] as\? String \}\)/);
  assert.match(musicBridge,/"history": managedQueueHistory/);
  assert.match(musicBridge,/"systemHistory": systemHistory/);
});

test('Mac queue can render semantic All time rank badges',()=>{
  assert.match(player,/function semanticRankLine\(track\?: NativePlayerSemanticTrack\)/);
  assert.match(player,/statsLine=\{item\.statsLine \|\| semanticRankLine\(semantic\)\}/);
  assert.match(player,/rankComparison=\{item\.rankComparison \|\| semantic\?\.allTimeComparison\}/);
  assert.match(read('../src/lib/native-player-presentation.ts'),/allTimeRank\?: number/);
  assert.match(read('../src/lib/native-player-presentation.ts'),/allTimeChange\?: number/);
  assert.match(read('../src/lib/native-player-presentation.ts'),/allTimeComparison\?: string/);
});

test('Mac Play From Here retains the selected playlist, album, and artist queues',()=>{
  assert.match(musicBridge,/func playPlaylist\(id: String, shuffle: Bool, startID: String = "", startArtist: String = "", startTitle: String = "", excludedIDs: Set<String> = \[\]\)/);
  assert.match(musicBridge,/var startIndex = items\.firstIndex \{ persistentIDMatches\(\$0\.persistentID, raw: startID\) \}/);
  assert.match(musicBridge,/func playAlbum\(artist: String, album: String, shuffle: Bool, startID: String = "", startTitle: String = "", excludedIDs: Set<String> = \[\]\)/);
  assert.match(musicBridge,/var items = try library\.albumItems\(artist: artist, album: album, startID: startID, startTitle: startTitle\)/);
  assert.match(musicBridge,/func playQueue\(entries: \[MacQueueEntry\], shuffle: Bool\)/);
  assert.match(musicBridge,/"queue": queue,[\s\S]*?"currentIndex": currentIndex,[\s\S]*?"queueTitle": managedQueueTitle/);
  assert.match(musicBridge,/case "\/queue-action":[\s\S]*?controller\.playQueue\(entries: entries/);
  assert.match(read('../src/lib/ios-bridge.ts'),/notifyNativeQueuePlanned\(MAC_APP \? queuedItems : \[selected,\.\.\.queuedTail\]\)/);
});

test('Mac mixed queues keep a selected catalog song playing when local songs follow it',()=>{
  const bridge=read('../src/lib/ios-bridge.ts');
  assert.match(bridge,/if\(MAC_APP&&selected\.storeId\?\.trim\(\)&&!selected\.persistentId\?\.trim\(\)\)\{[\s\S]*?notifyNativeQueuePlanned\(queuedItems\);[\s\S]*?return true;/);
  const guard=bridge.indexOf("if(MAC_APP&&selected.storeId?.trim()&&!selected.persistentId?.trim())");
  const append=bridge.indexOf('const queuedTail:NativeQueueItem[]=[];',guard);
  assert.ok(guard>=0&&append>guard,'catalog queue guard must run before local tail insertion');
});

test('Mac can play an Apple Music catalog song that is outside the local library',()=>{
  assert.match(read('../src/lib/ios-bridge.ts'),/if \(track\.catalogUrl\) params\.set\("url", track\.catalogUrl\)/);
  assert.match(shortcuts,/storeId,catalogUrl:result\.url/);
  assert.match(albumScreen,/const albumCatalogIdentity=/);
  assert.match(albumScreen,/\.\.\.albumCatalogIdentity\(r\)/);
  assert.match(shortcuts,/storeId:r\.storeId \|\| r\.catalog_id,catalogUrl:r\.catalogUrl/);
  assert.match(musicBridge,/func playTrack\(id: String, artist: String, title: String, album: String, storeID: String = "", catalogURL: String = ""/);
  assert.match(musicBridge,/appleMusicCatalogURL\(catalogURL, storeID: storeID\)/);
  assert.match(musicBridge,/playAppleMusicCatalogTrack\(url: url, storeID: storeID, title: title\)/);
  assert.match(musicBridge,/runMusicScript\("tell application \\"Music\\" to play"\)/);
  assert.match(musicBridge,/AXIsProcessTrustedWithOptions/);
  assert.match(musicBridge,/postDoubleClick\(at: point\)/);
  assert.match(musicBridge,/params\["sid"\][\s\S]*?params\["url"\]/);
});

test('Mac identifies catalog playback and can add an exact queue song to the library',()=>{
  assert.match(musicBridge,/let inLibrary = !id\.isEmpty && \(try\? library\.item\(id: id, artist: artist, title: title, album: album\)\) != nil/);
  assert.match(musicBridge,/func addCatalogTrackToLibrary\(storeID: String, catalogURL: String, title: String\)/);
  assert.match(musicBridge,/addAppleMusicCatalogTrackToLibrary\(url: url, storeID: storeID, title: title\)/);
  assert.match(musicBridge,/case "\/library-add":[\s\S]*?controller\.addCatalogTrackToLibrary/);
  assert.match(musicBridge,/label\.contains\("add to library"\) \|\| label\.contains\("them vao thu vien"\)/);
});

test('Mac native playlist and album queues remove every disliked persistent ID',()=>{
  assert.match(shortcuts,/disliked:isDislikedSong\(r\)/);
  assert.match(shortcuts,/selectedQueueExclusions\(e,e\.queueContext\.excludedPersistentIds,excludedPersistentIds\(vm\)\)/);
  assert.match(shortcuts,/selectedQueueExclusions\(e,e\.queueContext\.excludedPersistentIds,excludedAlbumPersistentIds/);
  assert.match(shortcuts,/return selected\?exclusions\.filter\(id=>persistentIdKey\(id\)!==selected\):exclusions/);
  assert.doesNotMatch(shortcuts,/if\(e\.disliked\)throw new Error\('Bài hát này đang bị loại khỏi hàng chờ\.'\)/);
  assert.doesNotMatch(shortcuts,/nativeControlsDisabled=.*e\.disliked/);
  assert.match(albumScreen,/const playableRows=rows\.filter\(\(row:any\)=>queueableRow\(row\)&&!isDislikedSong\(row\.local\)\)/);
  assert.match(albumScreen,/queueRows=selectedDisliked[\s\S]*?!isDislikedSong\(row\.local\)\|\|row===selected/);
  assert.match(albumScreen,/queueContext:albumQueueContext\(r\)/);
  assert.match(vm,/const playable=source\.filter\(row=>!isDislikedSong\(row\)\)/);
  assert.match(vm,/items\.splice\(index,0,item\)/);
  assert.match(playlists,/playlistExcludedPersistentIds[\s\S]*?track\.persistentId/);
  assert.match(playlists,/excludedPersistentIds=\{playlistExcludedPersistentIds\}/);
  assert.match(albumScreen,/const storeId=full&&\/\^\\d\+\$\/.test\(String\(row\.id \|\| ''\)\)/);
  assert.match(albumScreen,/queueContext:albumQueueContext\(r\)/);
  assert.match(desktop,/\.song-row\.song-disliked \.song-copy,[\s\S]*?color:#62626b!important/);
  assert.match(musicBridge,/every track of library playlist 1 whose disliked is true/);
  assert.match(musicBridge,/"disliked": dislikedIDs\.contains\(id\)/);
  assert.match(musicBridge,/func playPlaylist[\s\S]*?!excludedIDs\.contains\(where: \{ persistentIDMatches\(item\.persistentID, raw: \$0\) \}\)/);
  assert.match(musicBridge,/func playAlbum[\s\S]*?!excludedIDs\.contains\(where: \{ persistentIDMatches\(item\.persistentID, raw: \$0\) \}\)/);
  assert.match(musicBridge,/case "\/play":[\s\S]*?params\["exclude"\][\s\S]*?excludedIDs: excludedIDs/);
  assert.match(musicBridge,/case "\/album-action":[\s\S]*?params\["exclude"\][\s\S]*?excludedIDs: excludedIDs/);
});

test('Mac keeps its managed queue synchronized with the real Music playlist',()=>{
  assert.match(musicBridge,/private var managedQueueApplePlaylistID = ""/);
  assert.match(musicBridge,/func activateTemporaryManagedQueue\(\)/);
  assert.ok(musicBridge.includes('make new user playlist with properties {name:'));
  assert.ok(musicBridge.includes('duplicate item 1 of exactMatches to queuePlaylist'));
  assert.ok(musicBridge.includes('play queuePlaylist once false'));
  assert.match(musicBridge,/func playPlaylist[\s\S]*?setManagedQueue\(items, startIndex: startIndex, title: playlist\.name\)[\s\S]*?activateTemporaryManagedQueue\(\)/);
  assert.match(musicBridge,/case "\/queue-play":[\s\S]*?controller\.playQueueItem/);
  assert.match(musicBridge,/func playQueueItem\(at index: Int\) throws \{[\s\S]*?try playManagedItem\(at: index\)/);
  assert.match(musicBridge,/if let slot = temporaryQueueMarkers\.firstIndex\(of: text\(12\)\)[\s\S]*?else \{[\s\S]*?activeTemporaryQueueSlot = -1[\s\S]*?managedQueueApplePlaylistID = ""/);
  assert.match(installMac,/tell application "Sổ Nghe Nhạc" to quit/);
});

test('Mac reconciles temporary queue slots and excludes them from roster snapshots',()=>{
  assert.match(musicBridge,/func reconcileTemporaryQueuesOnStartup\(\)/);
  assert.match(musicBridge,/repeat with queueMarker in \{[\s\S]*?if \(queueMarker as text\) is not activeMarker[\s\S]*?delete staleQueue/);
  assert.match(musicBridge,/func start\(ready:[\s\S]*?listener\.start\(queue: listenerQueue\)[\s\S]*?musicQueue\.asyncAfter\(deadline: \.now\(\) \+ 2\)[\s\S]*?controller\.reconcileTemporaryQueuesOnStartup\(\)/);
  assert.match(musicBridge,/private func isMusicStatsTemporaryQueue\(_ playlist: ITLibPlaylist\)/);
  assert.match(musicBridge,/allPlaylists\.filter \{[\s\S]*?!isMusicStatsTemporaryQueue\(\$0\)/);
  const temporaryPlaylist=musicBridge.slice(musicBridge.indexOf('private func activateTemporaryManagedQueue'),musicBridge.indexOf('private func repeatMode'));
  const afterPlay=temporaryPlaylist.slice(temporaryPlaylist.indexOf('play queuePlaylist once false'));
  assert.doesNotMatch(afterPlay,/delete staleQueue|repeat with cleanupMarker/);
  assert.match(afterPlay,/persistent ID of current playlist is activeQueueID[\s\S]*?if not didActivate then error/);
  assert.match(temporaryPlaylist,/persistent ID of every track of queuePlaylist\) is not expectedIDs then error/);
});

test('Mac queue actions rebuild Music in the managed insertion order',()=>{
  const queueAction=musicBridge.slice(musicBridge.indexOf('func queueTrack'),musicBridge.indexOf('func playPlaylist'));
  assert.match(queueAction,/case "next":[\s\S]*?managedQueueIndex \+ 1/);
  assert.match(queueAction,/case "after":[\s\S]*?while target < managedQueue\.count, managedQueuePreservedOnClear\[target\]/);
  assert.match(queueAction,/case "last":[\s\S]*?insertion = managedQueue\.count/);
  assert.match(queueAction,/nextQueue.insert[\s\S]*try editUpcomingQueue/);
  assert.doesNotMatch(musicBridge,/move addedTrack to before track/);
  assert.doesNotMatch(queueAction,/activateTemporaryManagedQueue/);
});

test('Mac keeps Music Up Next after the current song finishes',()=>{
  const managedItem=musicBridge.slice(musicBridge.indexOf('private func playManagedItem'),musicBridge.indexOf('private func editUpcomingQueue'));
  const temporaryPlaylist=musicBridge.slice(musicBridge.indexOf('private func activateTemporaryManagedQueue'),musicBridge.indexOf('private func repeatMode'));
  assert.match(musicBridge,/let safeStart = min\(max\(0, startIndex\), max\(0, items\.count - 1\)\)/);
  assert.match(musicBridge,/managedQueue = items\.isEmpty \? \[\] : Array\(items\[safeStart\.\.\.\]\)/);
  assert.match(managedItem,/managedQueueIndex = index[\s\S]*?activateTemporaryManagedQueue\(\)/);
  assert.match(temporaryPlaylist,/if managedQueueIndex > 0[\s\S]*?managedQueue\.removeFirst\(start\)[\s\S]*?managedQueueIndex = 0/);
  assert.ok(temporaryPlaylist.includes('play queuePlaylist once false'));
  assert.ok(!temporaryPlaylist.includes('play track \\(managedQueueIndex + 1) of queuePlaylist'));
});

test('Mac reconciles its queue with only the tracks Music accepted',()=>{
  const temporaryPlaylist=musicBridge.slice(musicBridge.indexOf('private func activateTemporaryManagedQueue'),musicBridge.indexOf('private func repeatMode'));
  assert.match(musicBridge,/private func descriptorStrings\(_ descriptor: NSAppleEventDescriptor\?\) -> \[String\]/);
  assert.ok(temporaryPlaylist.includes('return {persistent ID of queuePlaylist, (persistent ID of every track of queuePlaylist)}'));
  assert.match(temporaryPlaylist,/let acceptedIDs = descriptorStrings\(result\.atIndex\(2\)\)/);
  assert.match(temporaryPlaylist,/for acceptedID in acceptedIDs[\s\S]*?managedQueue\.indices\.dropFirst\(searchStart\)[\s\S]*?persistentIDMatches\(managedQueue\[\$0\]\.persistentID, raw: acceptedID\)/);
  assert.match(temporaryPlaylist,/managedQueue = acceptedQueue[\s\S]*?managedQueuePreservedOnClear = acceptedPreservation[\s\S]*?managedQueueIndex = 0/);
  assert.match(temporaryPlaylist,/acceptedQueue\.count == acceptedIDs\.count/);
  assert.match(musicBridge,/persistent ID of every track of q\) is not \(prefixIDs/);
  assert.match(musicBridge,/func playPlaylist[\s\S]*?let firstAccepted = managedQueue\.first[\s\S]*?return persistentID\(firstAccepted\.persistentID\)/);
  assert.match(musicBridge,/func playAlbum[\s\S]*?let firstAccepted = managedQueue\.first[\s\S]*?return persistentID\(firstAccepted\.persistentID\)/);
  assert.match(musicBridge,/func playQueue[\s\S]*?let firstAccepted = managedQueue\.first[\s\S]*?return persistentID\(firstAccepted\.persistentID\)/);
});

test('Mac can add a library track to a writable Music playlist',()=>{
  const addToPlaylist=musicBridge.slice(musicBridge.indexOf('func addTrackToPlaylist'),musicBridge.indexOf('func playPlaylist'));
  assert.match(read('../src/components/add-to-playlist.tsx'),/disabled=\{\(!IOS_APP&&!MAC_APP\)\|\|\(BROWSER_PREVIEW&&!MAC_APP\)\|\|!!busy\|\|hasTrack\}/);
  assert.match(read('../src/lib/ios-bridge.ts'),/if \(BROWSER_PREVIEW && !MAC_APP\) throw new Error\('Preview web chưa sửa được playlist Apple Music; hãy thử trong app\.'\)/);
  assert.match(read('../src/lib/ios-bridge.ts'),/if \(!NATIVE_APP \|\| !playlistId\) throw new Error\('Chỉ thêm bài vào playlist được trong app iPhone hoặc Mac\.'\)/);
  assert.match(addToPlaylist,/every user playlist whose persistent ID/);
  assert.match(addToPlaylist,/every track of targetPlaylist whose persistent ID/);
  assert.match(addToPlaylist,/duplicate item 1 of trackMatches to targetPlaylist/);
  assert.match(addToPlaylist,/library\.reload\(\)/);
  assert.match(musicBridge,/case "\/playlist-add-track":[\s\S]*?controller\.addTrackToPlaylist[\s\S]*?alreadyInPlaylist/);
});

test('Mac album matching accepts album-artist metadata and canonical edition titles',()=>{
  assert.match(musicBridge,/func albumTitleMatches\(_ candidate: String, wanted: String, artist: String, resolver: NativeAlbumGroupResolver\)/);
  assert.match(musicBridge,/candidate\.hasPrefix\(wanted \+ " \("\)/);
  assert.match(musicBridge,/let resolvedAlbum = startItem\?\.album\.title \?\? album/);
  assert.match(musicBridge,/let resolvedArtist = startItem\?\.album\.albumArtist \?\? startItem\?\.artist\?\.name \?\? artist/);
});

test('Mac direct playback resolves decimal or hex IDs and falls back through album artist metadata',()=>{
  assert.match(musicBridge,/func persistentIDMatches\(_ value: NSNumber, raw: String\)/);
  assert.match(musicBridge,/replacingOccurrences\(of: "\+", with: "%20"\)/);
  assert.match(musicBridge,/UInt64\(raw, radix: 10\)/);
  assert.match(musicBridge,/UInt64\(raw, radix: 16\)/);
  assert.match(musicBridge,/func playlist\(id rawID: String\) throws -> ITLibPlaylist\? \{[\s\S]*?persistentIDMatches\(\$0\.persistentID, raw: rawID\)/);
  assert.match(musicBridge,/itemArtist == wantedArtist \|\| albumArtist == wantedArtist/);
  assert.match(musicBridge,/albumTitleMatches\(\$0\.album\.title \?\? "", wanted: album, artist:/);
  assert.match(read('../src/lib/ios-bridge.ts'),/if\(MAC_APP\)params\.set\('items',JSON\.stringify\(queuedItems\)\)/);
});

test('Mac playback resolves the exact cloud title without falling back to a base title',()=>{
  assert.doesNotMatch(musicBridge,/versionlessTitle/);
  assert.match(musicBridge,/let titleMatches = library\.allMediaItems\.filter \{ item in[\s\S]*?normalizedText\(item\.title\) == wantedTitle/);
  const temporaryPlaylist=musicBridge.slice(musicBridge.indexOf('private func activateTemporaryManagedQueue'),musicBridge.indexOf('private func repeatMode'));
  assert.match(temporaryPlaylist,/set exactMatches to \(every track of library playlist 1 whose persistent ID is/);
  assert.match(temporaryPlaylist,/if \(count of exactMatches\) > 0 then duplicate item 1 of exactMatches to queuePlaylist/);
  assert.doesNotMatch(temporaryPlaylist,/cloud status|fallbackMatches|location of/);
  assert.match(temporaryPlaylist,/persistentIDMatches\(managedQueue\[\$0\]\.persistentID, raw: acceptedID\)[\s\S]*?acceptedQueue\.append\(managedQueue\[index\]\)/);
  assert.match(musicBridge,/func albumItems\(artist: String, album: String, startID: String = "", startTitle: String = ""\)/);
  assert.match(musicBridge,/albumItems\(artist: artist, album: album, startID: startID, startTitle: startTitle\)/);
  assert.match(musicBridge,/let wantedTitle = normalizedText\(startTitle\)[\s\S]*?normalizedText\(\$0\.title\) == wantedTitle/);
});

test('Mac song queue actions do not start playback and preserve Play Next grouping',()=>{
  assert.match(musicBridge,/func queueTrack\(id: String, artist: String, title: String, album: String, action: String, storeID: String = "", catalogURL: String = ""\)/);
  assert.match(musicBridge,/func queueTrack[\s\S]*?let liveState = try state\(\)[\s\S]*?alignManagedQueueWithCurrentTrack\(\)/);
  assert.match(musicBridge,/case "next":[\s\S]*?insertion = min\(max\(managedQueueIndex \+ 1, 0\), managedQueue\.count\)/);
  assert.match(musicBridge,/case "after":[\s\S]*?while target < managedQueue\.count, managedQueuePreservedOnClear\[target\]/);
  assert.match(musicBridge,/case "last":[\s\S]*?insertion = managedQueue\.count/);
  assert.match(musicBridge,/if \["next", "after", "last"\]\.contains\(action\) \{[\s\S]*?controller\.queueTrack/);
  const queueTrack=musicBridge.slice(musicBridge.indexOf('func queueTrack'),musicBridge.indexOf('func playPlaylist'));
  assert.doesNotMatch(queueTrack,/play\(\)/);
  assert.doesNotMatch(queueTrack,/stabilizePlayback/);
});

test('Mac priority insertion uses Music menu and tail insertion preserves transport',()=>{
  const start=musicBridge.indexOf('if action == "next" || action == "after"');
  const direct=musicBridge.slice(start,musicBridge.indexOf('func addTrackToPlaylist',start));
  assert.match(direct,/try addToMusicUpNext[\s\S]*managedQueue = nextQueue[\s\S]*return persistentID/);
  assert.doesNotMatch(direct,/activateTemporaryManagedQueue|stabilizePlayback/);
  const menu=musicBridge.slice(musicBridge.indexOf('private func addToMusicUpNext'),musicBridge.indexOf('func queueTrack'));
  assert.match(menu,/selected\?\.stringValue\?\.uppercased\(\) == id\.uppercased\(\)/);
  assert.match(menu,/"Play Last" : "Play Next"/);
  assert.doesNotMatch(menu,/play queuePlaylist|set player position|pause$/m);
});

test('Mac edits upcoming rows without touching the current track or playback controls',()=>{
  const edit=musicBridge.slice(musicBridge.indexOf('private func editUpcomingQueue'),musicBridge.indexOf('private func activateTemporaryManagedQueue'));
  assert.match(edit,/duplicate t to q[\s\S]*delete track rowNumber of q/);
  assert.match(edit,/if index of current track >= rowNumber then error/);
  assert.match(edit,/try run\(source\)[\s\S]*managedQueue = next/);
  assert.doesNotMatch(edit,/set player position|play queuePlaylist|stabilizePlayback|activateTemporaryManagedQueue|then pause/);
});

test('Mac Media Library snapshots reuse track metadata and cache the assembled payload',()=>{
  assert.match(musicBridge,/private var playlistSnapshotCache: \[String: Any\]\?/);
  assert.match(musicBridge,/if tracks\[id\] == nil \{ tracks\[id\] = trackJSON\(item\) \}/);
  assert.match(musicBridge,/playlistSnapshotCache = snapshot/);
});

test('Mac detail pages use full-width unframed information grids',()=>{
  assert.match(desktop,/\.screen-album > \*,[\s\S]*?\.screen-artist > \* \{[\s\S]*?max-width:none!important/);
  assert.match(desktop,/\.screen-playlist \.playlist-detail-info-section \{[\s\S]*?display:grid;[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[\s\S]*?grid-template-rows:repeat\(3,minmax\(0,auto\)\);[\s\S]*?grid-auto-flow:column;[\s\S]*?column-gap:24px/);
  assert.match(desktop,/\.screen-playlist \.playlist-info \{[\s\S]*?display:contents;[\s\S]*?background:transparent!important/);
  assert.match(desktop,/\.screen-album \.album-info \{[\s\S]*?display:grid;[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[\s\S]*?grid-template-rows:repeat\(5,minmax\(0,auto\)\);[\s\S]*?grid-auto-flow:column;[\s\S]*?column-gap:24px;[\s\S]*?background:transparent!important/);
  assert.match(desktop,/\.screen-artist \.artist-info \{[\s\S]*?display:grid;[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[\s\S]*?grid-template-rows:repeat\(5,minmax\(0,auto\)\);[\s\S]*?grid-auto-flow:column;[\s\S]*?column-gap:24px/);
  assert.match(desktop,/\.screen-album \.similar-section > \.card \{[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[\s\S]*?background:transparent!important/);
  assert.match(playlists,/className="card album-info collection-info playlist-info"/);
assert.match(playlists,/className="interface-detail-section playlist-detail-info-section"/);
  assert.match(albumScreen,/className="card album-info collection-info"/);
  assert.match(detail,/artist-info-\$\{placement\}`\} aria-label="Thông tin nghệ sĩ"/);
  assert.match(detail,/row\.k==='Trong thư viện'\?<ArtistLibraryCount value=\{row\.v\}/);
  assert.match(detail,/Tổng giờ nghe',v:listening,tone:artistTone\(listeningHours\)/);
  assert.doesNotMatch(detail,/songSort==='topSong'\?\{\.\.\.r,timeFirst:true\}:r/);
  assert.match(detail,/<ListSectionScope sectionKey="details\.artist\.songs" songVariant=\{songSort==='topSong'\?'3':'2'\} forceSongVariant=\{songSort==='topSong'\}>/);
  assert.match(appStyles,/body\[data-interface-version="3"\] :is\(\.playlist-song-list,\.artist-song-list\) \.song-copy/);
  assert.match(desktop,/\.screen-playlist \.playlist-heading-actions \{[\s\S]*?position:absolute;[\s\S]*?top:calc\(16px \+ 180px - 30px\);[\s\S]*?bottom:auto;[\s\S]*?right:0/);
  assert.doesNotMatch(detail,/artist-detail-header-metrics/);
assert.match(desktop,/\.screen-album \.interface-detail-layout,[\s\S]*?\.screen-artist \.interface-detail-layout \{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\);[\s\S]*?column-gap:24px/);
assert.match(desktop,/\.screen-playlist \.interface-detail-layout \{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\);[\s\S]*?column-gap:24px/);
assert.match(desktop,/\.screen-album \.album-info,[\s\S]*?\.screen-artist \.artist-info,[\s\S]*?\.screen-playlist \.playlist-detail-info-section \{[\s\S]*?grid-column:2\/4;[\s\S]*?grid-row:1/);
  assert.match(desktop,/\.screen-playlist \.playlist-detail-cover \{[\s\S]*?margin-left:0/);
  assert.match(desktop,/\.screen-playlist \.playlist-auditions \{[\s\S]*?margin-left:0;[\s\S]*?margin-right:0/);
  assert.match(desktop,/\.screen-album \.album-info \{[\s\S]*?column-gap:24px/);
  assert.match(desktop,/\.screen-album \.album-info-row \{[\s\S]*?min-height:28px;[\s\S]*?padding-block:3px;[\s\S]*?padding-inline:0/);
  assert.match(desktop,/\.screen-artist \.artist-info \.album-info-row \{[\s\S]*?min-height:28px;[\s\S]*?padding-block:3px;[\s\S]*?padding-inline:0/);
  assert.match(vm,/\{k:'Trong thư viện',v:`\$\{vn\(artistAlbumKeys\.size \|\| o\.artist\.libraryAlbums\)\} Albums · \$\{vn\(o\.artist\.trackCount\)\}♪`/);
  assert.match(vm,/\{k:'Tổng thời lượng'/);
  assert.match(vm,/\{k:'Tổng giờ nghe'/);
  assert.match(vm,/\{k:'Lượt phát'/);
  assert.match(vm,/\{k:'Khoảng trống TB'/);
  assert.match(vm,/\{k:'Album đầu tiên'/);
  assert.match(desktop,/\.screen-playlist \.playlist-info \.album-info-row \{[\s\S]*?padding-inline:0/);
  assert.match(desktop,/\.screen-playlist \.playlist-heading-actions \{[\s\S]*?position:absolute;[\s\S]*?right:0/);
  assert.match(desktop,/\.screen-playlist \.playlist-sort-menu \{[\s\S]*?position:relative;[\s\S]*?right:auto/);
  assert.match(playlists,/className="playlist-heading-actions"[\s\S]*?<LastfmScrobbleRefreshButton iconOnly[\s\S]*?<details className="playlist-sort-menu"/);
  assert.doesNotMatch(playlists,/playlist-detail-info-section[\s\S]*?<LastfmScrobbleRefreshButton/);
  assert.match(playlists,/const visibleRows=grouped\?Object\.values\(groups\)\.flat\(\):sectionSortedRows/);
  assert.match(playlists,/<div className="playlist-song-list">\{items\.map\(renderSong\)\}<\/div>/);
  assert.doesNotMatch(playlists,/Xem thêm · còn/);
  assert.match(desktop,/\.screen-album \.album-info-row > :last-child \{[\s\S]*?text-overflow:ellipsis;[\s\S]*?white-space:nowrap/);
  assert.doesNotMatch(playlists,/playlist-note playlist-summary/);
  assert.match(appStyles,/\.collection-info \.album-info-row \{[^}]*justify-content:flex-start;[^}]*gap:8px;[^}]*font-size:11px/);
  assert.match(appStyles,/\.collection-info \.album-info-row > :last-child \{[^}]*flex:0 1 auto;[^}]*font-weight:700;[^}]*text-align:left/);
  assert.match(playlists,/\{k:'Trong thư viện',v:`\$\{vn\(playlistLibraryCount\)\}\/\$\{vn\(rows\.length\)\}♪`/);
  assert.match(playlists,/\{k:'Độ dài playlist',v:playlistDuration>0\?fmtH\(playlistDuration\/3600\):'—'/);
  assert.match(playlists,/\{k:'Thư mục',v:playlist\.path \|\| '—'\}/);
  assert.match(playlists,/\{k:'Mô tả',v:playlist\.description\?\.trim\(\) \|\| '—'\}/);
  assert.match(playlists,/\{k:'Cập nhật',v:data\.exportedAt\?/);
  assert.match(playlists,/\{k:'Last played',v:playlistLastPlayed\?/);
  assert.doesNotMatch(playlists,/k:'Trong playlist'/);
  assert.match(albums,/\{k:'Độ dài các bài',v:fmtH\(duration\/3600\),tone:collectionDurationTone\(duration\)\}/);
  assert.match(albums,/\{k:'Cập nhật',v:group\.updated\?dmy\(group\.updated\):'—'/);
  assert.match(albums,/\{k:'Thời gian nghe',[\s\S]*?tone:albumTone/);
  assert.match(albums,/\{k:'Thêm vào thư viện',[\s\S]*?tone:group\.added\?addedTone/);
  assert.doesNotMatch(albums,/k:'Phiên bản đã gộp'/);
  assert.match(albumScreen,/title=\{r\.detail\}[\s\S]*?style=\{r\.color\?\{color:r\.color\}:undefined\}/);
  assert.match(albums,/\{k:'Last played',v:lastPlayed\?`▷\$\{elapsedAgeLabel\(lastPlayed\)\}`:'—'/);
});

test('Mac sorting captures row positions before every shared reorder',()=>{
  assert.match(main,/<RankingControls capture=\{capture\}>/);
  assert.match(playlists,/captureSortPositions\(\);[\s\S]*?playlistTrackSort:key/);
  assert.match(detail,/captureArtistPositions\(\);setSongSort\(key\)/);
  assert.match(detail,/beforeChange=\{captureArtistAlbumPositions\}/);
});

test('Mac local library identity does not wait for a dislike AppleScript scan',()=>{
  const localLibrary = musicBridge.match(/func localLibraryJSON\(\) throws -> \[\[String: Any\]\] \{([\s\S]*?)\n    \}/)?.[1] || '';
  assert.match(localLibrary,/cachedDislikedPersistentIDs\(\)/);
  assert.doesNotMatch(localLibrary,/let dislikedIDs = dislikedPersistentIDs\(\)/);
});

test('Mac queue move commits through Music and restores the queue if activation fails',()=>{
  const move=musicBridge.slice(musicBridge.indexOf('func moveQueueItem('),musicBridge.indexOf('func removeQueueItems('));
  assert.match(musicBridge,/case "\/queue-move":[\s\S]*try controller.moveQueueItem\(from: from, to: to\)/);
  assert.match(move,/from > managedQueueIndex, to > managedQueueIndex/);
  assert.match(move,/nextQueue.remove\(at: from\)[\s\S]*nextQueue.insert\(item, at: to\)/);
  assert.match(move,/try editUpcomingQueue\(nextQueue, flags: nextFlags\)/);
  assert.doesNotMatch(move,/activateTemporaryManagedQueue/);
});

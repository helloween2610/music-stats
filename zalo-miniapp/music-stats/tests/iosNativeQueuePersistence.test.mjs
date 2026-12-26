import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const bridge = await readFile('ios/App/App/PebbleMusicBridge.swift', 'utf8');
const widgetIntent = await readFile('ios/App/App/WidgetPlaybackIntent.swift', 'utf8');
const widgetView = await readFile('ios/App/StatsWidget/StatsWidget.swift', 'utf8');
const localServer = await readFile('ios/App/App/LocalMusicServer.swift', 'utf8');
const appBridgeViewController = await readFile('ios/App/App/AppBridgeViewController.swift', 'utf8');
const webBridge = await readFile('src/lib/ios-bridge.ts', 'utf8');
const playerSource = await readFile('src/components/native-player.tsx', 'utf8');
const layoutSource = await readFile('src/components/layout.tsx', 'utf8');
const cssSource = await readFile('src/css/app.scss', 'utf8');
const uiSource = await readFile('src/components/ui.tsx', 'utf8');
const mainSource = await readFile('src/screens/main.tsx', 'utf8');
const nativePlayerSource = await readFile('src/components/native-player.tsx', 'utf8');
const shortcutsSource = await readFile('src/components/shortcuts.tsx', 'utf8');
const apiSource = await readFile('src/lib/api.ts', 'utf8');

test('native app background follows the current artwork outside Now Playing', () => {
  assert.match(playerSource, /export function NativeAppBackdrop\(\{className=''\}/);
  assert.match(playerSource, /className=\{`native-app-backdrop/);
  assert.match(layoutSource, /<NativeAppBackdrop(?:\s+className=\{[^}]+\})?\/>/);
  assert.match(cssSource, /\.native-app-backdrop img \{[^}]*filter:blur\(56px\) saturate\(1\.48\) brightness\(\.7\)[^}]*opacity:\.62/);
  assert.match(playerSource, /className=\{`native-app-backdrop[\s\S]*?<img[^>]*decoding="async"/);
  assert.match(cssSource, /\.zaui-page:not\(\.screen-player\)[\s\S]*background:transparent/);
  assert.match(cssSource, /\.app-header\.zaui-header \{[\s\S]*background: var\(--header-glass\)/);
  assert.match(cssSource, /\.chart-surface,[\s\S]*background:var\(--surface-soft\)/);
  assert.match(cssSource, /\.today-month-summary,[\s\S]*\.stat-box \{ background:var\(--surface-soft\)/);
  assert.match(cssSource, /\.native-mini-player \{[\s\S]*background: var\(--glass-bar\)/);
  assert.match(cssSource, /\.native-mini-seek \{[^}]*height:36px;[^}]*transform:translateY\(-18px\)/);
  assert.match(cssSource, /body:not\(\.browser-desktop\) \.screen-playlist > \.playlist-song-list \{ padding-bottom:14px; \}/);
  assert.match(cssSource, /\.card\.song-list,[\s\S]*background:transparent/);
  assert.match(mainSource, /export function RecentSongs\(\{rows,twoLine=false,hideLastPlayed=false\}:\{rows:Any\[\];twoLine\?:boolean;hideLastPlayed\?:boolean\}\) \{\s*return <div className="card song-list">/);
  assert.match(cssSource, /\.month-summary-head,[\s\S]*background:var\(--surface-soft\)/);
  assert.match(cssSource, /\.seg,[\s\S]*background:var\(--surface-soft\)/);
  assert.match(cssSource, /\.release-tabs button:not\(\.on\) \{ background:var\(--surface-soft-hover\)/);
  assert.match(uiSource, /className="card pad chart-surface"/);
});

test('mini player separates track and queue remaining time and month summary metrics stay on one line', () => {
  const miniPlayer = nativePlayerSource.slice(
    nativePlayerSource.indexOf('export function NativeMiniPlayer'),
    nativePlayerSource.indexOf('export function NativeAppBackdrop')
  );
  assert.match(nativePlayerSource, /MAC_DESKTOP&&<button[^>]*className="native-mini-control" aria-label="Bài trước"[\s\S]*controlNativePlayer\("previous"\)/);
  assert.match(nativePlayerSource, /native-mini-title[\s\S]*<small className=\{`tone-\$\{tones\.duration\}`\}>\{time\(now\.duration\)\}<\/small><small className="native-mini-track-remaining">-\{time\(remaining\)\}<\/small>/);
  assert.match(nativePlayerSource, /queueRemainingSeconds = remaining[\s\S]*filter\(item => !isArchivedSong\(item\)\)[\s\S]*queueDuration\(queueRemainingMinutes\)/);
  assert.match(nativePlayerSource, /native-mini-year[\s\S]*native-mini-queue-count/);
  assert.match(cssSource, /\.native-mini-player \{[\s\S]*grid-template-columns: minmax\(0,1fr\) 44px 44px/);
  assert.match(nativePlayerSource,/className="native-player-fixed-controls"[\s\S]*controlNativePlayer\("playpause"\)[\s\S]*controlNativePlayer\("next"\)/);
  assert.match(cssSource,/\.native-player-fixed-controls \{[^}]*right:0;[^}]*bottom:calc\(var\(--nav-h\) \+ 10px\);[^}]*width:calc\(96px \+ var\(--screen-gutter\)\);[^}]*height:58px;[^}]*padding:7px var\(--screen-gutter\) 7px 4px;[^}]*grid-template-columns:44px 44px;[^}]*border:0;[^}]*border-radius:0;[^}]*background:transparent/);
  assert.match(cssSource,/\.native-player-fixed-controls::before \{[^}]*inset:0;[^}]*backdrop-filter:blur\(18px\)[^}]*mask-image:linear-gradient\(to right[^}]*linear-gradient\(to bottom[^}]*mask-composite:intersect/);
  assert.doesNotMatch(cssSource,/\.native-player-fixed-controls::before \{[^}]*background:rgba\(18,18,22,\.18\)/);
  assert.match(cssSource,/\.native-player-fixed-controls > button \{[^}]*color:rgba\(255,255,255,\.5\)/);
  assert.match(cssSource, /\.native-mini-track-remaining \{[^}]*font-variant-numeric:tabular-nums/);
  assert.match(cssSource, /\.native-mini-title \{[^}]*text-overflow:ellipsis/);
  assert.match(cssSource, /\.native-mini-copy strong small \{[^}]*white-space:nowrap/);
  assert.match(cssSource, /\.native-mini-album-line \{[^}]*white-space:nowrap/);
  assert.match(cssSource, /\.month-summary-person > \.ell \{[^}]*white-space:nowrap/);
  assert.match(cssSource, /\.month-summary-person b \{[^}]*white-space:nowrap/);
  assert.match(miniPlayer, /<ShortcutTarget entity=\{shortcut\} tapMenu><button[^>]*className="native-mini-art-button"/);
  assert.match(miniPlayer, /className="native-mini-copy"[^>]*aria-label=\{`Mở Now Playing: \$\{now\.title\}`\} onClick=\{onOpenPlayer\}/);
  assert.match(layoutSource, /<NativeMiniPlayer hidden=\{immersive\} notify=\{notify\} onOpenPlayer=\{openPlayer\}/);
  assert.match(miniPlayer, /onPointerDownCapture=\{beginHoldScrub\}[\s\S]*onPointerMoveCapture=\{moveHoldScrub\}[\s\S]*onPointerUpCapture=\{endHoldScrub\}/);
  assert.match(miniPlayer, /current\.startElapsed\+dx\/width\*now\.duration/);
  assert.match(miniPlayer, /target\?\.closest\('\.native-mini-control,\.native-mini-art-button'\)\)return/);
  assert.match(miniPlayer, /target\?\.closest\('\.native-mini-seek'\)\)event\.preventDefault\(\)/);
  assert.match(miniPlayer, /Math\.hypot\(dx,dy\)>14\)clearHoldScrub\(\)/);
  assert.match(shortcutsSource, /mini-player-scrub-start[\s\S]*gesture\.current\?\.blockClick\(\)/);
  assert.match(miniPlayer, /className="native-mini-main"/);
  assert.match(miniPlayer, /aria-label=\{`Mở menu bài hát: \$\{now\.title\}`\}/);
  assert.match(nativePlayerSource, /MAC_DESKTOP&&queuePosition&&<div ref=\{macQueueAnchor\} className="mac-expanded-queue-heading"[\s\S]*\{queuePosition\.current\}\/\{queuePosition\.total\}[\s\S]*<b>-\{queueDuration\(remainingQueueMinutes\)\}<\/b>/);
  assert.match(cssSource, /\.native-queue-remaining span \{ color:var\(--accent\); \}/);
  assert.match(playerSource, /native-queue-title[\s\S]*native-queue-duration/);
  assert.match(cssSource, /\.native-queue-copy strong \{[^}]*display:flex;[^}]*gap:4px/);
  assert.match(cssSource, /\.native-queue-title \{[^}]*text-overflow:ellipsis;[^}]*white-space:nowrap/);
  assert.match(cssSource, /\.native-queue-duration \{ flex:none; \}/);
});

test('native queue restore survives a temporarily unavailable now-playing item', () => {
  const restore = bridge.slice(
    bridge.indexOf('private func restoreManagedQueueIfNeeded()'),
    bridge.indexOf('private static func sameMediaItem')
  );

  assert.match(bridge, /managedQueueIndexKey = "statsManagedQueueIndex"/);
  assert.match(restore, /managedQueueIndex = min\(max\(savedIndex, 0\), restored\.count - 1\)/);
  assert.doesNotMatch(restore, /let current = player\.nowPlayingItem/);
});

test('queue rows omit rank sparklines and playlist last-play lookup avoids full library refresh', () => {
  const tracks = bridge.slice(
    bridge.indexOf('func tracks(playlistID: UInt64)'),
    bridge.indexOf('func bootstrap()')
  );

  assert.doesNotMatch(playerSource, /NativeQueueRankSparkline|native-queue-rank-spark/);
  assert.doesNotMatch(cssSource, /native-queue-rank-spark/);
  assert.doesNotMatch(tracks, /refresh\(\)|refreshLibraryTrackIndex|libraryItemsByID/);
  assert.match(tracks, /playlistObjects\[playlistID\]/);
});

test('native queue items expose the library date-added metadata', () => {
  assert.match(webBridge, /lastPlayed\?: string; dateAdded\?: string;/);
  assert.match(bridge, /struct BridgeQueueItem: Codable \{[\s\S]*?let dateAdded: String\?/);
  assert.match(bridge, /dateAdded: inLibrary \? \(libraryItem\?\.dateAdded \?\? item\.dateAdded\)\.map\(Self\.isoString\) : nil/);
  assert.match(playerSource, /native-queue-added[\s\S]*added\.label/);
});

test('native queue position is persisted as playback advances', () => {
  const sync = bridge.slice(
    bridge.indexOf('private func syncManagedQueueIndex()'),
    bridge.indexOf('private func refreshSystemQueueIfAvailable()')
  );

  assert.match(sync, /saveManagedQueueIndex\(\)/);
  assert.match(bridge, /UserDefaults\.standard\.set\(managedQueueIndex, forKey: managedQueueIndexKey\)/);
});

test('app-managed queues keep their full original order while playback advances', () => {
  const refreshSystemQueue = bridge.slice(
    bridge.indexOf('private func refreshSystemQueueIfAvailable()'),
    bridge.indexOf('private func beginSystemQueueResponseLoadingIfAvailable()')
  );

  assert.match(bridge, /private var managedQueueAppOwned = false/);
  assert.match(refreshSystemQueue, /if managedQueueAppOwned \{/);
  assert.match(refreshSystemQueue, /managedQueue\.contains\(where: \{ Self\.sameMediaItem\(\$0, current\) \}\)/);
  assert.match(refreshSystemQueue, /syncManagedQueueIndex\(\)\s+return/);
  assert.match(refreshSystemQueue, /managedQueueAppOwned = false/);
});

test('Apple Music queues include preceding system items as playback history', () => {
  const refreshSystemQueue = bridge.slice(
    bridge.indexOf('private func refreshSystemQueueIfAvailable()'),
    bridge.indexOf('private func beginSystemQueueResponseLoadingIfAvailable()')
  );

  assert.match(refreshSystemQueue, /let lowerBound = Swift\.max\(0, currentIndex - 200\)/);
  assert.match(refreshSystemQueue, /for index in lowerBound\.\.<upperBound/);
  assert.match(refreshSystemQueue, /managedQueueIndex = items\.firstIndex/);
});

test('native playback history persists across queues and the cover opens its menu on tap', () => {
  assert.match(bridge, /playbackHistoryKey = "statsPlaybackHistoryV2"/);
  assert.match(bridge, /MusicRecentlyPlayedRequest<Song>\(\)/);
  assert.match(bridge, /libraryPlaybackHistoryRecords\(\)\.filter/);
  assert.match(bridge, /systemRecords \+ localRecords\.dropFirst\(overlap\)/);
  assert.match(bridge, /recordCompletedPlayback/);
  assert.match(bridge, /let continuouslyObserved = observationGap <= 5/);
  assert.match(bridge, /trackedPlaybackWasPlaying && continuouslyObserved/);
  assert.match(bridge, /&& continuouslyObserved\s*&& estimatedElapsed >= trackedPlaybackDuration - tolerance/);
  assert.match(bridge, /managedQueueCompleted\[queueIndex\] = true/);
  assert.match(bridge, /let playbackHistory = playbackHistoryItems\(excluding: player\.nowPlayingItem\)/);
  assert.match(bridge, /completedQueueIndexes = Set\(queuePrefix\.indices\.filter/);
  assert.match(bridge, /stride\(from: historyCursor, through: 0, by: -1\)\.first/);
  assert.match(bridge, /completedQueueIndexes\.contains\(index\) \? queuePrefix\[index\] : nil/);
  assert.match(bridge, /history: queueHistory/);
  assert.match(bridge, /systemHistory: systemPlaybackHistoryItems/);
  assert.match(bridge, /let queueKeys = Set\(queueHistory\.map/);
  assert.match(bridge, /\(playbackHistory \?\? playbackHistoryItems\(excluding: current\)\)\.filter/);
  assert.match(bridge, /!queueKeys\.contains\(Self\.trackKey/);
  assert.match(bridge, /return Array\(items\.suffix\(50\)\)/);
  assert.match(playerSource, /const queueHistory = state\.history \|\| \[\]/);
  assert.match(playerSource, /const queueHistoryItems = [^;]+\.filter/);
  assert.match(playerSource, /const queueHistoryInitialIndex = Math\.max\(0, queueHistoryItems\.length - 4\)/);
  assert.match(playerSource, /const systemHistory = \(state\.systemHistory \|\| \[\]\)\.slice\(-30\)/);
  assert.match(cssSource, /\.native-history-divider \{ display:none; \}/);
  assert.match(cssSource, /\.native-history-divider \{[^}]*display:flex;[^}]*font-size:11px/);
  assert.match(cssSource, /\.native-system-history \{ padding-bottom:4px; \}/);
  assert.match(cssSource, /\.native-history-divider \{ padding:4px var\(--screen-gutter\) 0;/);
  const queueHistory = playerSource.indexOf('className="native-queue-section native-queue-history native-current-queue-history"');
  const iphoneCurrentFlow = playerSource.indexOf('className={`native-player-current-flow');
  const nowPlaying = playerSource.indexOf('className={`native-now-playing', iphoneCurrentFlow);
  const systemHistory = playerSource.indexOf("!MAC_DESKTOP&&!showLyrics&&showSection('systemHistory')&&systemHistoryItems.length > 0");
  assert.ok(queueHistory > iphoneCurrentFlow && queueHistory < nowPlaying);
  assert.match(playerSource.slice(iphoneCurrentFlow, nowPlaying), /aria-label="Đã phát trong danh sách này"/);
  assert.ok(systemHistory >= 0 && systemHistory < iphoneCurrentFlow);
  assert.match(playerSource.slice(systemHistory), /aria-label="Lịch sử hệ thống"/);
  assert.match(playerSource, /className="native-player-hero"[\s\S]*className="native-player-cover"[\s\S]*className="native-player-meta"/);
  assert.match(playerSource, /const queueHistoryAnchor = useRef<HTMLDivElement \| null>\(null\)/);
  assert.match(playerSource, /visibleIndex === queueHistoryInitialIndex/);
  assert.match(playerSource, /const hasUpcomingQueue = openingQueue\.some/);
  assert.match(playerSource, /const anchor = hasUpcomingQueue \? \(queueHistoryHeading\.current \|\| nowPlayingAnchor\.current\) : nowPlayingAnchor\.current/);
  assert.match(playerSource, /className="native-player-copy"[\s\S]*className="native-player-artist-line"[\s\S]*className=\{`native-player-title[\s\S]*className="native-player-album-line"/);
  assert.doesNotMatch(playerSource, /Lịch sử queue · \{queueHistoryItems\.length\} bài/);
  assert.doesNotMatch(playerSource, /Từ \{state\.queueTitle/);
  assert.match(playerSource, /className="native-queue-back" onClick=\{close\}/);
  assert.match(cssSource, /\.native-queue-tools \{ height:22px; margin-top:0;/);
  assert.match(playerSource, /className="native-mini-remaining" aria-label=\{`Tổng thời gian queue còn lại: \$\{queueDuration\(queueRemainingMinutes\)\}`\}>-\{queueDuration\(queueRemainingMinutes\)\}/);
  assert.match(playerSource, /className="native-queue-art" lazy/);
  assert.match(playerSource, /className="native-queue-art" lazy artworkSize=\{96\}/);
  assert.doesNotMatch(cssSource, /\.native-queue-art[^}]*flex-direction:column-reverse/);
  assert.match(playerSource, /rootMargin: "320px 0px"/);
  assert.match(playerSource, /const MemoQueueRow = memo\(QueueRow/);
  assert.match(cssSource, /\.native-player-scroll \{[^}]*-webkit-overflow-scrolling:touch;[^}]*\}/);
  assert.doesNotMatch(cssSource, /\.native-player-scroll \{[^}]*scroll-snap-type/);
  assert.match(cssSource, /\.native-queue-row \{[^}]*contain:layout style/);
  assert.doesNotMatch(cssSource, /\.native-queue-row \{[^}]*content-visibility:auto/);
  assert.doesNotMatch(cssSource, /\.native-queue-row \{[^}]*transform:translate3d\(0,0,0\)/);
  assert.match(cssSource, /\.native-player-hero \{[^}]*display:grid;[^}]*grid-template-columns:clamp\(142px,36vw,200px\) minmax\(0,1fr\)/);
  assert.match(playerSource, /className="native-player-copy"[\s\S]*className="native-player-modes"/);
  assert.match(cssSource, /\.native-player-meta \{[^}]*grid-template-columns:minmax\(0,1fr\) auto;[^}]*text-align:left/);
  assert.match(cssSource, /\.native-player-mode svg \{[^}]*width:20px; height:20px/);
  assert.match(playerSource, /native-player-mode-lyrics[\s\S]*aria-pressed=\{showLyrics\}/);
  assert.match(playerSource, /lyrics: <><rect x="9" y="3" width="6" height="11" rx="3"/);
  assert.match(playerSource, /lyricsAnchorTop\.current = nowPlayingAnchor\.current\?\.getBoundingClientRect\(\)\.top/);
  assert.match(playerSource, /container\.scrollTop \+= anchor\.getBoundingClientRect\(\)\.top - previousTop/);
  assert.doesNotMatch(playerSource, /native-player-lyrics-heading/);
  assert.match(playerSource, /showLyrics\?<NativePlayerLyrics[\s\S]*:showSection\('queue'\)&&\(MAC_DESKTOP\|\|queueItems\.length > 0\)/);
  assert.match(playerSource, /!MAC_DESKTOP&&!showLyrics&&showSection\('systemHistory'\)&&systemHistoryItems\.length > 0/);
  assert.match(cssSource, /\.native-player-modes \{ display:grid; grid-template-columns:repeat\(2,30px\)/);
  assert.match(playerSource, /className=\{`native-player-album ell tone-\$\{tones\.album\}`\}/);
  assert.match(layoutSource, /\(!immersive \|\| screen==='player'\) && <PageSwitcher/);
  assert.match(cssSource, /\.page-switcher-toggle\.is-player \{ z-index:24; \}/);
  assert.match(cssSource, /\.page-switcher-toggle \{[\s\S]*background:#000[\s\S]*color:rgba\(255,255,255,\.7\)/);
  assert.match(playerSource, /<ShortcutTarget entity=\{shortcut\} tapMenu>/);
});

test('Phát sau follows the Play Next group and preserves playback position', () => {
  const afterHelper = bridge.slice(
    bridge.indexOf('private func insertManagedQueueAfterPlayNext'),
    bridge.indexOf('private func alignManagedQueuePreservation')
  );
  const controls = shortcutsSource.slice(
    shortcutsSource.indexOf('aria-label="Play next"'),
    shortcutsSource.indexOf('</div>', shortcutsSource.indexOf('aria-label="Play next"'))
  );

  assert.match(bridge, /case "after":[\s\S]*insertManagedQueueAfterPlayNext/);
  assert.match(afterHelper, /while insertion < managedQueue\.count/);
  assert.match(afterHelper, /managedQueuePreservedOnClear\[insertion\]/);
  assert.match(afterHelper, /Array\(repeating: true, count: items\.count\)/);
  assert.doesNotMatch(afterHelper, /rebuildManagedQueue/);
  assert.match(afterHelper, /if !appendedToSystemQueue \{[\s\S]*?player\.append\(descriptor\)/);
  assert.match(afterHelper, /managedQueue\.append\(contentsOf: items\)/);
  assert.match(localServer, /await model\.playLibraryTrack/);
  assert.match(localServer, /await model\.playLibraryAlbum/);
  assert.match(webBridge, /"next" \| "after" \| "last"/);
  assert.match(cssSource, /\.shortcut-native-controls \{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.ok(controls.indexOf("nativeMusic('next')") < controls.indexOf("nativeMusic('after')"));
  assert.ok(controls.indexOf("nativeMusic('after')") < controls.indexOf('nativePrimaryAction'));
});

test('all native queue insertions preserve the current item, playback time, and play state',()=>{
  assert.match(bridge,/private struct PlaybackCheckpoint \{[\s\S]*?let elapsed: TimeInterval[\s\S]*?let wasPlaying: Bool[\s\S]*?let capturedAt: Date/);
  assert.match(bridge,/private func mutateSystemQueuePreservingPlayback[\s\S]*?elapsed: player\.currentPlaybackTime[\s\S]*?3_200_000_000[\s\S]*?restorePlaybackCheckpoint\(checkpoint\)/);
  const restore=bridge.slice(bridge.indexOf('private func restorePlaybackCheckpoint'),bridge.indexOf('private func mutateSystemQueuePreservingPlayback'));
  assert.match(restore,/Self\.sameMediaItem\(current, checkpoint\.item\)[\s\S]*?player\.currentPlaybackTime = expectedElapsed/);
  assert.doesNotMatch(restore,/player\.play\(\)/);
  assert.equal((bridge.match(/mutateSystemQueuePreservingPlayback \{ player\.(?:prepend|append)\(descriptor\) \}/g)||[]).length,10);
});

test('queue taps anchor the glass menu on Mac while keeping double tap for Play From Here',()=>{
  const queueRow=nativePlayerSource.slice(nativePlayerSource.indexOf('function QueueRow'),nativePlayerSource.indexOf('const MemoQueueRow'));
  const playerPointerCapture=nativePlayerSource.slice(
    nativePlayerSource.indexOf('className="native-player-scroll"'),
    nativePlayerSource.indexOf('!showLyrics&&systemHistoryItems.length > 0')
  );
  assert.match(queueRow,/tapAnchor\.current = \{ x: event\.clientX, y: event\.clientY \}/);
  assert.match(queueRow,/const macPointerTap = \(\) => \{[\s\S]*?menu\(tapAnchor\.current\)/);
  assert.match(queueRow,/onPointerUp=\{event => \{[\s\S]*?macPointerTap\(\)/);
  assert.match(queueRow,/if \(MAC_DESKTOP\) \{[\s\S]*?if \(event\.detail === 0\) menu\(tapAnchor\.current\);[\s\S]*?return;/);
  assert.match(queueRow,/onPlayFromHere\?\.\(index\)/);
  assert.match(queueRow,/useEffect\(\(\) => \(\) => \{[\s\S]*?clearTimeout\(tapTimer\.current\)/);
  const gestureListeners=queueRow.slice(queueRow.indexOf("window.addEventListener('gesture-item-action'"),queueRow.indexOf('const pointerDown'));
  assert.doesNotMatch(gestureListeners,/clearTimeout\(tapTimer\.current\)/);
  assert.match(playerPointerCapture,/if \(persistent \|\| target\?\.closest\?\.\('button,input,\[role="button"\],\.native-player-scrubber'\)\) return;[\s\S]*setPointerCapture/);
});

test('Play Next through the Last played metric gives immediate visual acknowledgement',()=>{
  assert.match(shortcutsSource,/className=\{`song-play-next-metric\$\{accepted\?' is-accepted':''\}`\}/);
  assert.match(shortcutsSource,/window\.setTimeout\(\(\)=>setAccepted\(false\),520\)/);
  assert.match(cssSource,/\.song-play-next-metric\.is-accepted \{[^}]*animation:play-next-accepted 520ms ease-out/);
});

test('long-press sheets use the full screen width', () => {
  assert.match(cssSource, /\.shortcut-backdrop \{[\s\S]*padding: 12px 0 0;/);
  assert.match(cssSource, /\.shortcut-sheet \{[\s\S]*width: 100%; max-width: none;/);
  assert.match(cssSource, /\.shortcut-backdrop \{[\s\S]*background:transparent; pointer-events:none; opacity:0; animation:none;/);
});

test('queue swipe removes while double tap plays from here and long press arms vertical reorder', () => {
  const shortcutTarget=shortcutsSource.slice(
    shortcutsSource.indexOf('export function ShortcutTarget'),
    shortcutsSource.indexOf('export function ShortcutProvider')
  );
  const queueRow=nativePlayerSource.slice(
    nativePlayerSource.indexOf('function QueueRow'),
    nativePlayerSource.indexOf('const MemoQueueRow')
  );
  const songRow=mainSource.slice(
    mainSource.indexOf('export const SongListRow'),
    mainSource.indexOf('export function RecentSongs') > mainSource.indexOf('export const SongListRow')
      ? mainSource.indexOf('export function RecentSongs')
      : mainSource.indexOf('export const ArtistTile')
  );

  assert.match(shortcutsSource, /async function playShortcutFromHere/);
  assert.match(shortcutsSource, /queueContext\?\.kind==='playlist'[\s\S]*playPlaylistInNativeApp/);
  assert.match(shortcutsSource, /queueContext\?\.kind==='album'[\s\S]*playAlbumInNativeApp/);
  assert.match(shortcutsSource, /queueContext\?\.kind==='section'[\s\S]*playSectionFromHereInNativeApp/);
  assert.match(shortcutTarget, /latestLongPress\.current=\(\)=>\{[\s\S]*latest\.current\(MAC_DESKTOP\?pointerAnchor\.current \|\| undefined:undefined\);/);
  assert.doesNotMatch(shortcutTarget, /entity\.kind==='song'&&\(IOS_APP\|\|BROWSER_PREVIEW\)[\s\S]*latestFromHere\.current\(\)/);
  assert.match(shortcutTarget, /if\(tapMenu\)latest\.current\(MAC_DESKTOP\?pointerAnchor\.current \|\| undefined:undefined\)/);
  assert.match(shortcutTarget, /latestDoubleTap\.current=doubleTap \|\| latestFromHere\.current/);
  assert.match(shortcutTarget, /if\(pendingTap\.current!=null\)[\s\S]*latestDoubleTap\.current\(\)/);
  assert.match(shortcutTarget, /pendingTap\.current=window\.setTimeout\([\s\S]*singleTap\(\)[\s\S]*240\)/);
  assert.match(queueRow, /const secondTap = Date\.now\(\) - lastTapAt\.current < 360/);
  assert.match(queueRow, /gesture\.current\.tracking = false;[\s\S]*onPlayFromHere\?\.\(index\)/);
  assert.ok(queueRow.indexOf('const secondTap = Date.now() - lastTapAt.current < 360') < queueRow.indexOf('if (!editable) return;'));
  assert.match(queueRow, /onContextMenu=\{event => \{[\s\S]*?menu\(\{ x: event\.clientX, y: event\.clientY \}\)/);
  assert.match(queueRow, /if \(Math\.abs\(dy\) > 18 && editable\) \{[\s\S]*current\.mode = "move"/);
  assert.match(queueRow, /longPressDrag\.current = true;[\s\S]*gesture\.current\.active = true/);
  assert.match(queueRow, /dx < -12[\s\S]*current\.mode = "remove"/);
  assert.match(queueRow, /current\.mode === "remove"[\s\S]*onDelete\(index\)/);
  assert.match(queueRow, /native-queue-delete-cue/);
  assert.doesNotMatch(queueRow, /fromHere\(\)/);
  assert.doesNotMatch(queueRow, /longPressMenu|if \(longPressDrag\.current\) \{[\s\S]*menu\(\);/);
  assert.doesNotMatch(songRow, /album-name-link|aria-label=\{`Mở album:/);
});

test('single queue removal edits the live system queue without rebuilding playback', () => {
  const removeSystemQueueItem = bridge.slice(
    bridge.indexOf('private func removeSystemQueueItem'),
    bridge.indexOf('private func sendMediaRemoteQueueCommand', bridge.indexOf('private func removeSystemQueueItem'))
  );

  assert.match(removeSystemQueueItem, /rawSystemQueueSnapshot\(\)/);
  assert.match(removeSystemQueueItem, /systemQueue\(snapshot\.items, matches: managedQueue\)/);
  assert.match(removeSystemQueueItem, /waitForRawSystemQueue\(expectedContentItemIDs:/);
  assert.match(removeSystemQueueItem, /managedQueue\.remove\(at: index\)/);
  assert.match(removeSystemQueueItem, /saveManagedQueue\(\)/);
  assert.doesNotMatch(removeSystemQueueItem, /rebuildManagedQueue|player\.pause\(\)|player\.setQueue/);
});

test('song rows keep the queue gestures free of left-swipe actions', () => {
  const shortcutTarget=shortcutsSource.slice(
    shortcutsSource.indexOf('export function ShortcutTarget'),
    shortcutsSource.indexOf('export function ShortcutProvider')
  );
  const queueRow=nativePlayerSource.slice(
    nativePlayerSource.indexOf('function QueueRow'),
    nativePlayerSource.indexOf('const MemoQueueRow')
  );

  assert.match(shortcutsSource, /function ShortcutSwipeActions/);
  assert.match(shortcutsSource, /aria-label=\{`Phát sau: \$\{entity\.title\}`\}/);
  assert.match(shortcutsSource, /aria-label=\{`Play last: \$\{entity\.title\}`\}/);
  assert.match(shortcutsSource, /enqueueShortcutTrack\(item,action\)/);
  assert.doesNotMatch(shortcutTarget, /shortcut-swipe-enabled/);
  assert.match(queueRow, /className=\{`native-queue-row/);
  assert.doesNotMatch(queueRow, /song-row/);
  assert.doesNotMatch(queueRow, /ShortcutSwipeActions|useShortcutEnqueue|shortcut-swipe-actions/);
});

test('album long-press can refresh Apple cover and track catalog', () => {
  const albumActions=shortcutsSource.slice(
    shortcutsSource.indexOf('aria-label="Thao tác album"'),
    shortcutsSource.indexOf('</div>',shortcutsSource.indexOf('aria-label="Thao tác album"'))
  );
  assert.match(albumActions, /aria-label="Tải lại cover và bài hát album"/);
  assert.ok(albumActions.indexOf('aria-label="Tải lại cover và bài hát album"') < albumActions.indexOf('aria-label={findLabel}'));
  assert.match(shortcutsSource, /let catalog=await loadAppleAlbumTracks\(e\.artist,e\.title,releaseId,undefined,true\)/);
  assert.match(shortcutsSource, /matched\?\.cover \|\| catalog\.cover \|\| e\.image/);
  assert.match(shortcutsSource, /rememberReleaseAlbum\(/);
  assert.match(shortcutsSource, /rememberAlbumArtwork\(e\.artist,\[e\.title,matched\?\.title\],cover\)/);
  assert.match(apiSource, /albums\[`\$\{cleanArtist\}\\u001f\$\{title\}`\] = cleanSource/);
  assert.match(apiSource, /notify\('\/artwork'\)/);
});

test('large widget queue rows play upcoming items without rebuilding the queue', () => {
  const upcomingIntent = widgetIntent.slice(
    widgetIntent.indexOf('struct PlayStatsUpcomingItemIntent'),
    widgetIntent.indexOf('struct ChangeStatsQueuePageIntent')
  );
  const largeContent = widgetView.slice(
    widgetView.indexOf('private var largeContent'),
    widgetView.indexOf('@ViewBuilder private var playbackButton')
  );
  const queueRowLabel = widgetView.slice(
    widgetView.indexOf('private func queueRowLabel'),
    widgetView.indexOf('private func duration')
  );

  assert.match(upcomingIntent, /struct PlayStatsUpcomingItemIntent: AudioPlaybackIntent/);
  assert.match(upcomingIntent, /player\.skipToNextItem\(\)/);
  assert.match(upcomingIntent, /let safeSteps = min\(max\(steps, 1\), 40\)/);
  assert.doesNotMatch(upcomingIntent, /setQueue/);
  assert.match(widgetView, /Button\(intent: PlayStatsUpcomingItemIntent\(steps: steps\)\)/);
  assert.match(widgetIntent, /struct ChangeStatsQueuePageIntent: AppIntent/);
  assert.match(widgetView, /Button\(intent: ChangeStatsQueuePageIntent\(page: page\)\)/);
  assert.match(bridge, /\.prefix\(40\)\.map/);
  assert.match(largeContent, /snapshot\.queuePosition.*snapshot\.queueCount/);
  assert.doesNotMatch(largeContent, /snapshot\.plays/);
  assert.doesNotMatch(queueRowLabel, /Color\.white\.opacity\(0\.08\)/);
  assert.doesNotMatch(widgetView, /Divider\(\)\.overlay\(Color\.white\.opacity\(0\.08\)\)/);
  assert.doesNotMatch(queueRowLabel, /item\.plays/);
  assert.match(queueRowLabel, /font\(\.system\(size: 10, weight: \.medium/);
  assert.doesNotMatch(queueRowLabel, /item\.duration >= 6 \* 60/);
  assert.match(widgetView, /timerInterval: entry\.date\.addingTimeInterval/);
  assert.match(widgetView, /\.labelsHidden\(\)/);
  assert.match(widgetView, /\.frame\(maxWidth: \.infinity\)/);
  assert.match(widgetView, /snapshot\.duration/);
  assert.match(widgetView, /snapshot\.elapsed/);
  assert.match(widgetView, /snapshot\.queueUpcomingDuration/);
  assert.match(widgetView, /remainingTime\(remainingDuration\)/);
  assert.doesNotMatch(queueRowLabel, /joined\(separator: " · "\)/);
});

test('widget timeline reconciles its saved queue with the live Apple Music item', () => {
  assert.match(widgetView, /import MediaPlayer/);
  assert.match(widgetView, /MPMusicPlayerController\.systemMusicPlayer/);
  assert.match(widgetView, /queue\.firstIndex/);
  assert.match(widgetView, /Array\(queue\.dropFirst\(advancedIndex \+ 1\)\)/);
  assert.match(widgetView, /reuseSavedArtwork/);
  assert.match(widgetView, /addingTimeInterval\(5 \* 60\)/);
});

test('large widget exposes the native repeat control', () => {
  assert.match(widgetIntent, /struct ToggleStatsRepeatIntent: AudioPlaybackIntent/);
  assert.match(widgetIntent, /player\.repeatMode = \.one/);
  assert.match(widgetIntent, /player\.repeatMode = \.none/);
  assert.match(widgetIntent, /player\.repeatMode = \.all/);
  assert.match(widgetView, /Button\(intent: ToggleStatsRepeatIntent\(\)\)/);
  assert.match(widgetView, /entry\.snapshot\.repeatMode == "one"/);
});

test('medium widget has separate open and play actions for each playlist', () => {
  assert.match(widgetIntent, /struct OpenStatsPlaylistIntent: AppIntent/);
  assert.match(widgetIntent, /static var openAppWhenRun = true/);
  assert.match(widgetIntent, /statsWidgetPlaylistSelectionKey/);
  assert.match(widgetIntent, /struct PlayStatsPlaylistIntent: AudioPlaybackIntent/);
  assert.match(widgetIntent, /struct PlayStatsPlaylistNextIntent: AudioPlaybackIntent/);
  assert.match(widgetIntent, /player\.setQueue\(with: playlist\)/);
  assert.match(widgetIntent, /player\.prepend\(MPMusicPlayerMediaItemQueueDescriptor\(itemCollection: playlist\)\)/);
  assert.match(widgetView, /Text\("TOP PLAYLIST · 15 NGÀY"\)/);
  assert.match(widgetView, /LazyVGrid/);
  assert.match(widgetView, /Array\(\$0\.prefix\(4\)\)/);
  assert.match(widgetView, /OpenStatsPlaylistIntent\(playlistID: playlist\.id\)/);
  assert.match(widgetView, /PlayStatsPlaylistIntent\(playlistID: playlist\.id\)/);
  assert.match(widgetView, /accessibilityLabel\("Phát/);
  assert.doesNotMatch(widgetView, /PlayStatsPlaylistNextIntent\(playlistID: playlist\.id\)/);
  assert.doesNotMatch(widgetView, /private func playlistActionLabel/);
  assert.match(widgetView, /Text\(playlistName\(playlist\.name\)\)[\s\S]*?\.lineLimit\(2\)[\s\S]*?\.truncationMode\(\.tail\)/);
  assert.match(widgetView, /Text\(playlistName\(playlist\.name\)\)[\s\S]*?Spacer\(minLength: 0\)[\s\S]*?Text\("\\\(playlist\.trackCount\) bài"\)/);
  assert.ok(widgetView.includes('replacingOccurrences(of: "+", with: " ")'));
  assert.match(widgetView, /\.padding\(\.top, 3\)[\s\S]*?\.padding\(\.bottom, 5\)[\s\S]*?alignment: \.topLeading/);
  assert.match(widgetView, /savedPlaylists\.isEmpty \? backupPlaylists : savedPlaylists/);
  assert.match(bridge, /guard !playlists\.isEmpty else \{ return true \}/);
  assert.match(bridge, /writeWidgetData\(encoded, account: widgetPlaylistsBackupKey\)/);
  assert.match(bridge, /func updateWidgetPlaylists\(payload: String\)/);
  assert.match(bridge, /func consumeWidgetPlaylistSelection\(\)/);
  assert.ok(localServer.includes('rawPath.replacingOccurrences(of: "+", with: "%20")'));
});

test('native playback start overrides delayed Apple Music last-played metadata', () => {
  assert.match(widgetIntent, /statsWidgetRecentPlayStartsKey = "statsRecentPlayStarts"/);
  assert.match(widgetIntent, /recordStatsWidgetPlayStart\(player\.nowPlayingItem\)/);
  assert.match(bridge, /let recentPlayStarts: \[String: String\]/);
  assert.match(bridge, /recordRecentPlayStartIfNeeded\(item\)/);
  assert.match(bridge, /recentPlayStarts: recentPlayStarts\(\)/);
});

test('native playlist tracks expose live Apple Music last-played metadata', () => {
  const tracks = bridge.slice(
    bridge.indexOf('func tracks(playlistID: UInt64)'),
    bridge.indexOf('func bootstrap()')
  );

  assert.match(bridge, /let persistentID: String/);
  assert.match(bridge, /let lastPlayed: String\?/);
  assert.match(tracks, /item\.lastPlayedDate, recordedStart/);
  assert.match(tracks, /lastPlayed: latestPlayed\.map\(Self\.isoString\)/);
  assert.doesNotMatch(tracks, /refresh\(\)|refreshLibraryTrackIndex|libraryItemsByID/);
  assert.match(webBridge, /StatsMusic\.request\(/);
  assert.match(appBridgeViewController, /allowedPaths[\s\S]*?"\/library-sync"/);
  assert.match(localServer, /Cache-Control: no-store, max-age=0/);
});

test('native queue shows library last-played age and preserves out-of-library metrics', () => {
  assert.match(bridge, /struct BridgeQueueItem: Codable \{[\s\S]*?let lastPlayed: String\?/);
  assert.match(bridge, /let lastPlayed = inLibrary[\s\S]*?\[item\.lastPlayedDate, libraryItem\?\.lastPlayedDate, playedStart\]/);
  assert.match(bridge, /lastPlayed: lastPlayed\.map\(Self\.isoString\)/);
  assert.match(nativePlayerSource, /function NativeQueueListeningStatus\([\s\S]*?if \(track\.inLibrary !== false\)[\s\S]*?return <NativeListeningMetrics track=\{track\} inline \/>/);
  assert.match(nativePlayerSource, /elapsedAgeLabel\(lastPlayed\)/);
});

test('mini player, Now Playing, and queue menus preserve outside-library identity',()=>{
  assert.match(playerSource,/playerShortcut\(\{ id: now\.persistentID,[\s\S]*?inLibrary:now\.inLibrary,[\s\S]*?titleTone:tones\.song/);
  assert.match(playerSource,/applePid: track\.inLibrary === false \? undefined : track\.id/);
  assert.match(playerSource,/addToLibrary:track\.inLibrary === false\?\{kind:'song'/);
  assert.match(playerSource,/items: queue\.map\(track => \(\{ persistentId:track\.inLibrary===false\?undefined:track\.id,storeId:track\.storeId,catalogUrl:track\.catalogUrl/);
  assert.match(playerSource,/native-mini-title tone-\$\{tones\.song\}/);
  assert.match(playerSource,/native-player-title tone-\$\{tones\.song\}/);
  assert.match(playerSource,/native-queue-title tone-\$\{tones\.song\}/);
});

test('out-of-library now playing never reuses a rank badge', () => {
  assert.match(bridge, /guard !inLibrary else \{[\s\S]*?nowStatsLine = allTimeRankLine[\s\S]*?nowStatsLine = ""[\s\S]*?fetchLastfmStatsIfNeeded/);
  assert.match(nativePlayerSource, /statsLine=\{now\.inLibrary === false \? undefined : now\.statsLine \|\| semanticRankLine\(semanticTrack\)\}/);
});

test('dragging a queued song confirms the live order without restarting iPhone playback', () => {
  const move = bridge.slice(bridge.indexOf('func moveManagedQueue('), bridge.indexOf('func removeManagedQueueItem('));
  assert.match(move, /rawSystemQueueSnapshot\(\)/);
  assert.match(move, /ids = snapshot.contentItemIDs/);
  assert.match(move, /from > managedQueueIndex, to > managedQueueIndex/);
  assert.match(move, /sendMediaRemoteQueueCommand\([\s\S]*await waitForRawSystemQueue\(expectedContentItemIDs: expected\)[\s\S]*managedQueue = next/);
  assert.doesNotMatch(move, /rebuildManagedQueue|player\.(pause|play|setQueue|currentPlaybackTime)/);
  assert.match(playerSource, /followingQueueItems = queueItems.slice\(addedQueueItems.length\)/);
});

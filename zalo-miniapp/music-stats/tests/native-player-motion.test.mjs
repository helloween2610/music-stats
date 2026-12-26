import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';

test('iPhone keeps motion when the system requests reduction; web still respects it',async()=>{
  for(const ios of [true,false]){
    const result=await build({entryPoints:['src/lib/motion-preference.ts'],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}','import.meta.env.VITE_IOS_APP':JSON.stringify(String(ios))}});
    const {shouldReduceMotion}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
    globalThis.window={matchMedia:()=>({matches:true})};
    assert.equal(shouldReduceMotion(),!ios);
    globalThis.window={matchMedia:()=>({matches:false})};
    assert.equal(shouldReduceMotion(),false);
  }
  delete globalThis.window;
});

test('native lightweight response always returns before queue enumeration and widget publishing',async()=>{
  const source=await readFile('ios/App/App/PebbleMusicBridge.swift','utf8');
  const state=source.slice(source.indexOf('func playerState('),source.indexOf('func artworkData('));
  const fast=state.slice(state.indexOf('if !includeQueue'),state.indexOf('refreshSystemQueueIfAvailable()'));
  assert.match(state,/let lightweightCache = cachedPlayerState[\s\S]*nowPlaying\(refreshQueue: false\)/);
  assert.match(fast,/if !includeQueue, let cached = cachedPlayerState \?\? lightweightCache/);
  assert.match(fast,/managedQueue\.firstIndex[\s\S]*currentIndex: liveIndex/);
  assert.doesNotMatch(fast,/systemQueuePositionChanged|cached\.nowPlaying\.persistentID/);
  assert.match(fast,/return BridgePlayerState/);
  assert.match(fast,/queue: cached.queue/);
  assert.doesNotMatch(fast,/publishWidgetSnapshot|recentPlayStarts\(\)|managedQueue.enumerated/);
  assert.match(state,/nowPlaying\(refreshQueue: false\)/);
  assert.match(source,/guard refreshQueue else \{ return \}/);
});

test('a lightweight now-playing change schedules a full queue refresh with its own timeout',async()=>{
  const store=await readFile('src/lib/native-player.ts','utf8');
  const bridge=await readFile('src/lib/ios-bridge.ts','utf8');
  assert.match(store,/playerItemIdentity\(previous\) !== playerItemIdentity\(stableState\) \|\| previous\.currentIndex !== stableState\.currentIndex/);
  assert.match(store,/queuePositionChanged[\s\S]*queueRefreshNeeded = true;[\s\S]*setTimeout\(\(\) => void refreshNativePlayer\(\{ includeQueue: true \}\), 0\)/);
  assert.match(store,/includeQueue: queueRefreshNeeded/);
  assert.match(store,/if \(includeQueue\) queueRefreshNeeded = false/);
  assert.match(bridge,/includeQueue \? 7000 : 2200/);
});

test('a transient empty native refresh keeps the current song until the bridge confirms it',async()=>{
  const store=await readFile('src/lib/native-player.ts','utf8');
  assert.match(store,/let consecutiveEmptyRefreshes = 0/);
  assert.match(store,/!hasNativeTrack\(state\) && hasNativeTrack\(previous\)/);
  assert.match(store,/consecutiveEmptyRefreshes \+= 1;[\s\S]*consecutiveEmptyRefreshes < 2[\s\S]*publish\(\{ state: previous, loading: false, error: "" \}\);[\s\S]*return;/);
  assert.match(store,/else \{\s*consecutiveEmptyRefreshes = 0;\s*\}/);
});

test('native progress follows the precise sample, including native seek corrections',async()=>{
  const store=await readFile('src/lib/native-player.ts','utf8');
  assert.match(store,/elapsed: meterSampleElapsed\(next.nowPlaying\), duration: playerSampleDuration\(next.nowPlaying\)/);
  assert.match(store,/const stableState = stabilizeNativeElapsed\(previous, state\)/);
  assert.match(store,/nativeMeterElapsed\(\) \?\? \(state.nowPlaying.elapsed \+ delta\)/);
});

test('mixed Apple Music queues retain catalog-only rows in the app queue snapshot',async()=>{
  const store=await readFile('src/lib/native-player.ts','utf8');
  const bridge=await readFile('src/lib/ios-bridge.ts','utf8');
  assert.match(bridge,/NATIVE_QUEUE_PLANNED_EVENT/);
  assert.match(bridge,/notifyNativeQueuePlanned\(MAC_APP \? queuedItems : \[selected,\.\.\.queuedTail\]\)/);
  assert.match(store,/function applyPlannedQueue/);
  assert.match(store,/plannedQueue\.items\.map/);
  assert.match(store,/stillSameQueue=plannedQueue\.items\.some/);
  assert.match(store,/NATIVE_QUEUE_PLANNED_STORAGE_KEY/);
  assert.match(store,/inLibrary: !!item\.persistentId/);
  assert.match(store,/queueEditable: false/);
  assert.match(store,/addEventListener\(NATIVE_QUEUE_PLANNED_EVENT, handleNativeQueuePlanned\)/);
});

test('queue rows delay single-tap menus for double-tap reorder and preserve the scroll anchor',async()=>{
  const source=await readFile('src/components/native-player.tsx','utf8');
  const row=source.slice(source.indexOf('function QueueRow'),source.indexOf('const MemoQueueRow'));
  assert.match(row,/tapTimer\.current = setTimeout/);
  assert.match(row,/lastTapAt\.current < 360/);
  assert.match(source,/\}, \[now\?\.persistentID\]\);/);
  assert.match(source,/clearNativeQueueUpcomingItems/);
});

test('advancing to the next queue item animates the old hero into history and the next row into Now Playing',async()=>{
  const player=await readFile('src/components/native-player.tsx','utf8');
  const css=await readFile('src/css/app.scss','utf8');
  assert.match(player,/data-player-item-id=\{item\.id\} data-queue-index=\{index\} data-queue-zone=\{history \? "history" : "upcoming"\}/);
  assert.match(player,/previous\.nextID===nowID/);
  assert.match(player,/native-track-transition-clone/);
  assert.match(player,/historyTarget\?\.animate/);
  assert.match(player,/hero\.animate/);
  assert.match(css,/\.native-track-transition-clone \{[^}]*will-change:transform,opacity/);
});

test('iPhone Now Playing keeps history, current track, and queue in one normal-flow stack',async()=>{
  const player=await readFile('src/components/native-player.tsx','utf8');
  const css=await readFile('src/css/app.scss','utf8');
  const flowStart=player.indexOf('className={`native-player-current-flow');
  const nowPlaying=player.indexOf('className={`native-now-playing',flowStart);
  const queueHistory=player.indexOf('className="native-queue-section native-queue-history native-current-queue-history"',flowStart);
  assert.ok(queueHistory > flowStart && queueHistory < nowPlaying);
  const systemHistory=player.indexOf('native-queue-section native-queue-history native-system-history');
  assert.ok(systemHistory > 0 && systemHistory < flowStart);
  assert.match(player,/ref=\{queueHistoryHeading\} className="native-queue-heading native-current-history-heading">[\s\S]*Lịch sử danh sách phát[\s\S]*native-current-history-icon/);
  assert.match(player,/const hasUpcomingQueue = openingQueue\.some/);
  assert.match(player,/const anchor = hasUpcomingQueue \? \(queueHistoryHeading\.current \|\| nowPlayingAnchor\.current\) : nowPlayingAnchor\.current/);
  assert.doesNotMatch(player,/has-no-upcoming-queue/);
  assert.match(player,/const queuePosition = nativeMiniQueuePosition\(visibleQueue\.length, currentQueueIndex\)/);
  assert.match(player,/className="native-queue-remaining"[\s\S]*<span>\{queuePosition\.current\}\/\{queuePosition\.total\}♪<\/span> <b>-\{queueDuration\(remainingQueueMinutes\)\}<\/b>/);
  assert.match(css,/\.native-queue-remaining span \{ color:var\(--accent\); \}/);
  assert.match(css,/\.native-queue-remaining b \{ color:rgba\(255,255,255,\.58\); font-weight:650; \}/);
  assert.match(css,/\.native-system-history \.native-queue-heading \{ display:none; \}/);
  assert.match(css,/\.native-current-history-heading p \{ display:none; \}/);
  assert.match(css,/\.native-player-scroll \{[^}]*height:100%;[^}]*box-sizing:border-box/);
  assert.match(css,/@media \(max-width:719px\) \{[\s\S]*?\.native-player-current-flow \{ min-height:100%; display:block; \}[\s\S]*?\.native-player-current-flow > \.native-now-playing,[\s\S]*?height:auto;/);
  assert.doesNotMatch(css,/\.native-player-current-flow\.has-no-upcoming-queue/);
  const flowEnd=player.indexOf('\n      </div>\n    </div>\n  </div>;',flowStart);
  assert.ok(flowEnd > flowStart);
});

test('Now Playing queue rows follow the song-list title-first metadata order',async()=>{
  const player=await readFile('src/components/native-player.tsx','utf8');
  assert.match(player,/const queueZones=zones\|\|\{row1:\['title','duration'\],row2:\['artist','year','added'\]/);
  for(const key of ['title','duration','artist','year','added'])assert.ok(player.includes(`if(key==='${key}')`));
  assert.match(player,/addedAgeLabel\(item.dateAdded\)/);
});

test('native player defers clock and bridge refresh work while the queue is scrolling',async()=>{
  const player=await readFile('src/components/native-player.tsx','utf8');
  const layout=await readFile('src/components/layout.tsx','utf8');
  const store=await readFile('src/lib/native-player.ts','utf8');
  const api=await readFile('src/lib/api.ts','utf8');
  const presentation=await readFile('src/lib/native-player-presentation.ts','utf8');
  assert.match(player,/onScroll=\{markPlayerScrolling\}/);
  assert.match(player,/setAttribute\("data-scrolling", "true"\)/);
  assert.match(player,/setNativePlayerInteractionActive\(true\)/);
  assert.match(player,/native-player-scroll-idle/);
  assert.match(player,/loadNativePlayerArtwork[\s\S]*native-player-scroll-idle/);
  assert.match(player,/IntersectionObserver[\s\S]*native-player-scroll-idle/);
  assert.match(player,/addEventListener\("touchmove", touchMove, \{ passive: true \}\)/);
  assert.doesNotMatch(player,/addEventListener\("touchmove", touchMove, \{ passive: false \}\)/);
  assert.match(player,/if \(Math\.hypot\(dx, dy\) > 10\) \{[\s\S]*current\.tracking = false;[\s\S]*detachGestureListeners\(\)/);
  assert.match(player,/if \(\(horizontalGrid \? Math\.hypot\(dx,dy\) : Math\.abs\(dy\)\) > 18 && editable\) \{[\s\S]*current\.mode = "move"/);
  assert.match(store,/!document\.hidden && !interactionActive/);
  assert.match(store,/if \(interactionActive\) return;/);
  assert.match(store,/if \(interactionActive\) \{\s*deferredSnapshot = next;\s*return;/);
  assert.match(store,/if \(!active && deferredSnapshot\)/);
  assert.match(api,/native-player-scroll\[data-scrolling=/);
  assert.match(api,/addEventListener\('native-player-scroll-idle', onPlayerScrollIdle/);
  assert.match(presentation,/pendingTracks = value;/);
  assert.match(presentation,/native-player-scroll-idle/);
  assert.match(layout,/document\.addEventListener\('scroll', onScroll, true\)/);
  assert.match(layout,/document\.body\.dataset\.appScrolling = 'true'/);
  assert.match(layout,/setNativePlayerInteractionActive\(true\)/);
  assert.match(layout,/setTimeout\(finish, 300\)/);
});

test('seek preview paints the progress bar directly without rerendering the player while dragging',async()=>{
  const player=await readFile('src/components/native-player.tsx','utf8');
  assert.match(player,/function useSeekPreview\(duration: number, elapsed = 0, playing = false, visible = true\)/);
  assert.match(player,/inputRef\.current\?\.style\.setProperty\("--player-progress"/);
  assert.match(player,/hostRef\.current\?\.style\.setProperty\("--seek-progress"/);
  assert.match(player,/requestAnimationFrame\(\(\) => \{[\s\S]*pendingPaint\.current = null;[\s\S]*paint\(next\)/);
  assert.match(player,/elapsedRef\.current && elapsedRef\.current\.textContent !== time\(value\)\) elapsedRef\.current\.textContent = time\(value\)/);
  assert.doesNotMatch(player,/setSeek\(value\)/);
  assert.match(player,/const elapsed = seekRef\.current \?\? now\.elapsed/);
  assert.match(player,/native-player-scrubber[\s\S]*type="range" min="0" max=\{Math\.max\(now\.duration, 1\)\} step="any"/);
  assert.match(player,/ref=\{seekPreview\.inputRef\}/);
});

test('Now Playing renders a seekable waveform without replacing the native range input',async()=>{
  const player=await readFile('src/components/native-player.tsx','utf8');
  const styles=await readFile('src/css/app.scss','utf8');
  assert.match(player,/function PlayerWaveform\(\{bars,gradient=false,columns=false[,}]/);
  assert.match(player,/<PlayerWaveform bars=\{waveform\}[^>]* gradient columns=\{vuOpen&&spectrumMode&&!!spectrum\}[^>]*\/>[\s\S]*?<input ref=\{seekPreview\.inputRef\} type="range"/);
  assert.match(styles,/\.native-player-waveform \{[^}]*height:39\.6px/);
  assert.match(styles,/\.native-player-waveform-played \{[^}]*var\(--seek-progress\)/);
});

test('ambient section titles use translucent white without blend compositing',async()=>{
  const css=await readFile('src/css/app.scss','utf8');
  const backdrop=css.match(/\.native-app-backdrop \{([^}]*)\}/)?.[1] || '';
  const artwork=css.match(/\.native-app-backdrop img \{([^}]*)\}/)?.[1] || '';
  assert.doesNotMatch(backdrop,/contain:strict|translateZ/);
  assert.match(backdrop,/position:absolute/);
  assert.doesNotMatch(backdrop,/position:fixed/);
  assert.match(backdrop,/right:0/);
  assert.match(backdrop,/left:0/);
  assert.doesNotMatch(backdrop,/inset:-64px/);
  assert.doesNotMatch(artwork,/translateZ|backface-visibility|will-change/);
  assert.match(css,/body\.ios-app,[\s\S]*?body\.ios-app #app \{ width:100%; max-width:100vw; overflow-x:hidden; \}/);
  assert.match(css,/\.has-ambient-backdrop \.screen-foreground:has\(> :is\(\.native-app-backdrop,\.mac-detail-artwork-backdrop\)\) \{ isolation:isolate; \}/);
  assert.match(css,/\.has-ambient-backdrop \.screen-foreground > :is\(\.native-app-backdrop,\.mac-detail-artwork-backdrop\) \{ z-index:0; \}/);
  assert.match(css,/\.has-ambient-backdrop \.screen-foreground > :not\(\.native-app-backdrop\):not\(\.mac-detail-artwork-backdrop\) \{ position:relative; z-index:auto; \}/);
  assert.match(css,/\.has-ambient-backdrop :is\([\s\S]*?color:#fff!important;[\s\S]*?opacity:\.35;[\s\S]*?mix-blend-mode:normal;/);
  assert.doesNotMatch(css,/mix-blend-mode:overlay/);
  assert.doesNotMatch(css,/body\[data-interface-version="3"\] \.has-ambient-backdrop :is\(/);
});

test('theme and detail artwork use identical filters without separate dark gradients',async()=>{
  const css=await readFile('src/css/app.scss','utf8');
  const appArtwork=css.match(/\.native-app-backdrop img \{([^}]*)\}/)?.[1] || '';
  const detailArtwork=css.match(/:is\(\.ios-app,\.browser-preview\) \.mac-detail-artwork-backdrop img \{([^}]*)\}/)?.[1] || '';
  const playerArtwork=css.match(/\.native-player-backdrop img \{([^}]*)\}/)?.[1] || '';
  const appShade=css.match(/\.native-app-backdrop::after \{([^}]*)\}/)?.[1] || '';
  const detailShade=css.match(/\.ios-app \.mac-detail-artwork-backdrop::after \{([^}]*)\}/)?.[1] || '';
  const playerShade=css.match(/\.native-player-backdrop::after \{([^}]*)\}/)?.[1] || '';
  for(const artwork of [appArtwork,detailArtwork,playerArtwork]){
    assert.match(artwork,/filter:blur\(56px\) saturate\(1\.48\) brightness\(\.7\)/);
    assert.match(artwork,/opacity:\.62/);
  }
  assert.equal(appShade,'');
  assert.equal(detailShade,'');
  assert.equal(playerShade,'');
});

test('native bridge clears original upcoming items but preserves play-next additions',async()=>{
  const server=await readFile('ios/App/App/LocalMusicServer.swift','utf8');
  const bridge=await readFile('ios/App/App/PebbleMusicBridge.swift','utf8');
  const player=await readFile('src/components/native-player.tsx','utf8');
  assert.match(server,/case "\/queue-clear-upcoming"/);
  assert.match(bridge,/func clearManagedQueueUpcomingItems\(\) async -> Bool/);
  assert.match(bridge,/managedQueuePreservedOnClear\.insert\(contentsOf: Array\(repeating: true/);
  assert.match(bridge,/index <= managedQueueIndex[\s\S]*managedQueuePreservedOnClear\[index\]/);
  assert.match(bridge,/managedQueuePreservedIndexesKey = "statsManagedQueuePreservedIndexesV1"/);
  assert.match(player,/removableQueueItems = queueItems\.filter/);
  assert.match(player,/index <= currentQueueIndex \|\| item\.preservedOnClear/);
  assert.ok(player.indexOf('native-added-queue-list') < player.indexOf('native-queue-tools'));
  assert.ok(player.indexOf('native-queue-tools') < player.indexOf('native-original-queue-list'));
  const clearHelper=bridge.slice(bridge.indexOf('func clearManagedQueueUpcomingItems'),bridge.indexOf('func seek(to seconds'));
  assert.match(clearHelper,/removeFromPlaybackQueueCommand/);
  assert.match(clearHelper,/waitForRawSystemQueue\(expectedContentItemIDs:/);
  assert.match(clearHelper,/Stats queue clear: removed/);
  const afterHelper=bridge.slice(bridge.indexOf('private func insertManagedQueueAfterPlayNext'),bridge.indexOf('private func alignManagedQueuePreservation'));
  assert.match(afterHelper,/player\.prepend\(descriptor\)/);
  assert.match(afterHelper,/player\.append\(descriptor\)/);
  assert.match(afterHelper,/reorderQueueCommand/);
  assert.match(afterHelper,/Stats queue after: inserted/);
  const css=await readFile('src/css/app.scss','utf8');
  assert.doesNotMatch(css,/\.native-queue-tools \{[^}]*border-top/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';

test('focus, pageshow and visible events coalesce into one foreground transaction',async()=>{
  const built=await build({entryPoints:['src/lib/foreground.ts'],bundle:true,write:false,format:'esm',platform:'browser'});
  const win=new EventTarget();
  const doc=new EventTarget();
  Object.defineProperty(doc,'visibilityState',{value:'visible',writable:true});
  globalThis.window=win;globalThis.document=doc;
  const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
  let calls=0;
  const stop=api.subscribeAppForeground(()=>{calls++;});
  win.dispatchEvent(new Event('focus'));
  win.dispatchEvent(new Event('pageshow'));
  doc.dispatchEvent(new Event('visibilitychange'));
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(calls,1);
  win.dispatchEvent(new Event('focus'));
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(calls,1,'duplicate focus inside the activation window stays coalesced');
  await new Promise(resolve=>setTimeout(resolve,650));
  win.dispatchEvent(new Event('focus'));
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(calls,2);
  stop();
});

test('native lifecycle has one scene owner and playlist result sets use the safe boundary',async()=>{
  const [app,scene,bridge,helper,project]=await Promise.all([
    readFile('ios/App/App/AppDelegate.swift','utf8'),
    readFile('ios/App/App/SceneDelegate.swift','utf8'),
    readFile('ios/App/App/PebbleMusicBridge.swift','utf8'),
    readFile('ios/App/App/MediaPlayerSafeSnapshot.m','utf8'),
    readFile('ios/App/App.xcodeproj/project.pbxproj','utf8'),
  ]);
  assert.doesNotMatch(app,/resumeBridge\(\)|prepareForBackground\(\)/);
  assert.equal((scene.match(/resumeBridge\(\)/g)||[]).length,1);
  assert.equal((scene.match(/prepareForBackground\(\)/g)||[]).length,1);
  assert.match(bridge,/guard resumedAt\.timeIntervalSince\(lastBridgeResumeAt\) >= 1 else \{ return \}/);
  assert.doesNotMatch(bridge,/libraryContentSignature/);
  assert.doesNotMatch(bridge,/playlist\.items/);
  assert.match(helper,/StatsSafePlaylistItems/);
  assert.match(helper,/@try[\s\S]*StatsMaterializeItems\(query.items\)[\s\S]*@catch/);
  assert.match(project,/MediaPlayerSafeSnapshot\.m in Sources/);
  assert.match(project,/SWIFT_OBJC_BRIDGING_HEADER = "App\/App-Bridging-Header\.h"/);
});

test('deferred wake work survives duplicate focus, cancels in background and re-arms on a real return',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:10000});
  const built=await build({entryPoints:['src/lib/foreground.ts'],bundle:true,write:false,format:'esm',platform:'browser'});
  const win=new EventTarget(),doc=new EventTarget();
  Object.defineProperty(doc,'visibilityState',{value:'visible',writable:true});
  globalThis.window=win;globalThis.document=doc;
  const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n// deferred-test').toString('base64'));
  let immediate=0,late=0;
  const stopNow=api.subscribeAppForeground(()=>immediate++);
  const stopLate=api.subscribeAppForeground(()=>late++,{deferMs:600});
  win.dispatchEvent(new Event('focus'));t.mock.timers.tick(120);
  assert.equal(immediate,1);assert.equal(late,0);
  win.dispatchEvent(new Event('focus'));t.mock.timers.tick(120);
  t.mock.timers.tick(480);assert.equal(late,1,'coalesced focus must not lose pending work');
  doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));
  doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));t.mock.timers.tick(120);
  assert.equal(immediate,2,'a real background return bypasses duplicate-focus suppression');
  doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));t.mock.timers.tick(1000);
  assert.equal(late,1,'hidden work must be cancelled');
  doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));t.mock.timers.tick(120);
  stopLate();t.mock.timers.tick(1000);assert.equal(late,1,'unsubscribed work must not run');
  stopNow();
});

test('wake capture precedes paint while library maintenance waits and stale completions cannot run',async()=>{
  const bridge=await readFile('ios/App/App/PebbleMusicBridge.swift','utf8');
  const scene=await readFile('ios/App/App/SceneDelegate.swift','utf8');
  const critical=bridge.slice(bridge.indexOf('func resumeBridge()'),bridge.indexOf('func finishBridgeResume()'));
  assert.doesNotMatch(critical,/reconcileSuspendedPlaybackIfNeeded\(\)/);
  assert.doesNotMatch(critical,/MPMediaQuery|refresh\(scheduleNativeBaseline|refreshAppleRecentlyPlayed/);
  const maintenance=bridge.slice(bridge.indexOf('private func refreshAfterWake()'),bridge.indexOf('func prepareForBackground()'));
  assert.match(maintenance,/timeIntervalSince\(lastLifecycleLibraryRefreshAt\) >= 30/);
  assert.match(maintenance,/scheduleNativePlayBaselineScan\(reusing: StatsSafeSongItems\(\) \?\? \[\]\)/);
  assert.doesNotMatch(maintenance,/requestMediaAccessIfNeeded\(\)/);
  assert.match(bridge,/asyncAfter\(deadline: \.now\(\) \+ 1\.5/);
  assert.match(bridge,/func start\(\)[\s\S]*scheduleStartupMaintenance\(\)/);
  assert.match(bridge,/private func runStartupMaintenance\(\)[\s\S]*CloudPlayStore\.shared\.sync\(\)[\s\S]*refresh\(scheduleNativeBaseline: true\)/);
  assert.match(bridge,/startupMaintenanceWork\?\.cancel\(\)/);
  assert.match(scene,/!finished, generation == self\.wakeGeneration/);
  assert.match(scene,/self\.wakeSplash = nil\s*completion\(\)/);
  assert.match(bridge,/generation == self\.wakeMaintenanceGeneration/);
  const background=bridge.slice(bridge.indexOf('func prepareForBackground()'),bridge.indexOf('func noteBridgeRequest('));
  assert.match(background,/wakeMaintenanceGeneration \+= 1[\s\S]*wakeMaintenanceWork\?\.cancel\(\)/);
});

test('wake-heavy JavaScript refreshes are staggered behind native player recovery',async()=>{
  const [api,stats,sync,layout]=await Promise.all([
    readFile('src/lib/api.ts','utf8'),
    readFile('src/lib/local-stats-sync.ts','utf8'),
    readFile('src/lib/sync.ts','utf8'),
    readFile('src/components/layout.tsx','utf8'),
  ]);
  assert.match(stats,/subscribeAppForeground\(refresh,\{deferMs:IOS_APP\?1800:0,lane:'maintenance'\}\)/);
  assert.match(api,/subscribeAppForeground\(resume,\{deferMs:IOS_APP\?2200:0,lane:'maintenance'\}\)/);
  assert.match(sync,/subscribeAppForeground\(resume,\{deferMs:IOS_APP\?1600:0,lane:'maintenance'\}\)/);
  assert.match(layout,/subscribeAppForeground\(refresh,\{deferMs:IOS_APP\?1400:0,lane:'maintenance'\}\)/);
});

test('startup maintenance retries after an early background and hidden player polling stops',async()=>{
  const [bridge,player,foreground]=await Promise.all([
    readFile('ios/App/App/PebbleMusicBridge.swift','utf8'),
    readFile('src/lib/native-player.ts','utf8'),
    readFile('src/lib/foreground.ts','utf8'),
  ]);
  assert.match(bridge,/private var startupMaintenanceCompleted = false/);
  assert.match(bridge,/func resumeBridge\(\)[\s\S]*if !startupMaintenanceCompleted, startupMaintenanceWork == nil \{[\s\S]*scheduleStartupMaintenance\(\)/);
  assert.match(player,/if \(document\.hidden\) \{[\s\S]*pollTimer = null;[\s\S]*return;/);
  assert.match(player,/document\.addEventListener\('visibilitychange', visibilityListener\)/);
  assert.match(foreground,/MAINTENANCE_GAP_MS=125/);
});

test('native player polling adapts to the visible playback state',async()=>{
  const player=await readFile('src/lib/native-player.ts','utf8');
  assert.match(player,/PLAYER_POLL_PLAYING_MS = 3000/);
  assert.match(player,/PLAYER_POLL_FALLBACK_MS = 5000/);
  assert.match(player,/location\.pathname === '\/player'/);
  assert.match(player,/refreshNativePlayer\(\{ includeQueue: queueRefreshNeeded \}\)\.finally\(scheduleNativePlayerPoll\)/);
  assert.doesNotMatch(player,/setInterval\(\(\) => \{ if \(!document\.hidden && !interactionActive\) void refreshNativePlayer/);
});

test('completed plays batch transport and avoid broad chart invalidation',async()=>{
  const [sync,player]=await Promise.all([
    readFile('src/lib/native-play-sync.ts','utf8'),
    readFile('src/lib/native-player.ts','utf8'),
  ]);
  assert.match(sync,/completionFlushTimer/);
  assert.match(sync,/export function scheduleNativeCompletedPlayFlush\(delay = 1000\)/);
  assert.match(sync,/scheduleNativeCompletedPlayFlush\(\);/);
  assert.match(player,/if \(completionTransition\) scheduleNativeCompletedPlayFlush\(\)/);
  assert.doesNotMatch(sync,/path\.startsWith\('\/charts\/songs\?window=at'\)/);
  assert.doesNotMatch(sync,/path\.startsWith\('\/charts\/albums'\)/);
});

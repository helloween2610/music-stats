# iOS stability, memory, and storage remediation plan

Last updated: 2026-11-30 (Asia/Ho_Chi_Minh)  
Current installed candidates: Stats iOS 2.0 build 254; Sổ Nghe Nhạc macOS 2.0 build 235  
Status: milestones 1–3 verified in source/build/preview; build 246 passed initial physical launch/write gate, extended physical-iPhone acceptance pending

## How future agents must use this file

This is the living handoff for the iPhone crash/heat investigation. Before changing any item below, read the evidence and dependencies here. After every implementation, test, preview, device run, or decision:

1. update the item's status and evidence;
2. add one dated entry to **Update log**;
3. distinguish source verification, simulator/preview verification, signed-build verification, and physical-iPhone verification;
4. do not mark an item complete merely because it builds;
5. do not install a build containing visual cover changes until the user approves the preview;
6. preserve unrelated dirty-worktree changes.

Status vocabulary: `CONFIRMED`, `PLANNED`, `IN PROGRESS`, `BLOCKED`, `DEFERRED`, `VERIFIED`, `RELEASED`.

## Executive diagnosis

The crashes do not have one common cause. Build 243 has at least three independent failure classes plus one major heat/amplification problem:

- deterministic iOS privacy termination when saving an image without the Photos add-only usage description;
- a native `MediaPlayer` result-set race while foreground reconciliation enumerates playlist membership;
- WebKit memory/CPU pressure ending in WebContent Jetsam/reload;
- a legacy aggregate JSON writer repeatedly rewriting about 62.6 MB and producing 1.1–4.3 GB of writes in minutes.

Generated playlist covers add meaningful WebContent/GPU pressure but do not explain the native `MediaPlayer` exception or the multi-gigabyte disk writes. The Best album shelf is not the primary memory source.

## Fixed execution order

1. Stop the legacy aggregate writer and excessive cache churn (item 5).
2. Remove the foreground `MediaPlayer` race and coalesce lifecycle work (items 2 and 3).
3. Reduce WebContent image/compositing cost and bound cache retention (item 4).
4. Run physical-iPhone stress and sleep/wake acceptance.
5. Add the Photos permission fix only when the user resumes image downloads (item 1 is currently deferred).

Do not treat cover resizing alone as a crash fix. Do not install until all non-deferred P0/P1 gates pass together.

---

## 1. Saving playlist covers to Photos

Status: `DEFERRED` by user on 2026-11-29. The user will not download images for now.

### What it is for

This path exports a generated playlist cover from Stats into the iPhone Photos library. It is unrelated to displaying the cover inside Stats.

### Confirmed failure

iOS terminates the process because `NSPhotoLibraryAddUsageDescription` is missing. This is a deterministic TCC/privacy crash, not memory pressure.

Evidence:

- `build/diagnostics/crash-audit-20261129/App-2026-11-29-1111*.ips` or the corresponding 11:11 report in that directory;
- `build/diagnostics/crash-audit-20261129/App-2026-11-29-1135*.ips` or the corresponding 11:35 report.

### Planned correction when resumed

- Add a user-facing `NSPhotoLibraryAddUsageDescription` to the final iOS Info.plist/build settings.
- Keep add-only access; do not request full Photos access when unnecessary.
- Verify the key exists in the signed `.app`, not only source configuration.
- Exercise success, denial, and restricted permission states.

### Acceptance gate

- Saving a cover succeeds on a physical iPhone.
- Denial returns an in-app error and does not terminate the app.
- The signed archive contains the usage-description string.

---

## 2. Playlist enumeration and `MediaPlayer` result-set crash

Status: fix `VERIFIED` in source/regression harness and present in signed build 246; scenario-specific physical-iPhone acceptance pending.

### What all this work is for

Stats needs to know when an Apple Music playlist's membership or order changes so it can refresh the local playlist roster, ranking inputs, offline playlist contents, and widgets. `MPMediaLibrary.lastModifiedDate` does not reliably change for every playlist-membership edit, so `libraryContentSignature()` was added as a second detector.

The current signature walks every playlist and every song in each playlist, then hashes IDs. It is not needed to draw the screen. It is a change detector for synchronization.

### What “MediaPlayer updates the result set” means

`playlist.items` looks like an array, but is a lazy Objective-C view backed by the live Apple Music database (`MPMediaEntityResultSetArray` / `ML3ContainerQueryResultSet`). While Stats is iterating it, iOS Music can finish indexing, download/remove media, or update a playlist. The result set can then change length or contents under the iterator. Swift requests an index that was valid a moment earlier; the Objective-C layer throws and the app aborts.

### Confirmed failure

Build 243 crash stack:

`PebbleMusicBridge.resumeBridge()` → `reconcileLibraryChangesAfterInterruption()` → `libraryContentSignature()` → `playlist.items.map` → `MPMediaEntityResultSetArray objectAtIndex` → `ML3ContainerQueryResultSet persistentIDAtIndex` → abort.

Evidence:

- `build/diagnostics/crash-audit-20261129/App-2026-11-29-104632.ips`
- `build/diagnostics/crash-audit-20261129/App-2026-11-29-105327.ips`
- `ios/App/App/PebbleMusicBridge.swift`, `reconcileLibraryChangesAfterInterruption()` and `libraryContentSignature()`.

### Planned correction

- Remove full `playlist.items` enumeration from the synchronous foreground/resume path.
- Use `lastModifiedDate` and Media Library notifications only as cheap wake signals.
- Debounce/coalesce playlist reconciliation after the app is active and MediaPlayer has settled.
- Build membership from one stable snapshot path. Never keep or iterate a live query-backed collection across asynchronous boundaries.
- If a snapshot changes or throws while being built, discard it and retry later; do not crash and do not publish a partial roster.
- Persist/compare the stable roster generation/checksum instead of recomputing a full membership string on every resume.
- Add a regression harness that mutates/invalidates the backing result set while reconciliation is requested.

### Implemented 2026-11-29

- Removed `libraryContentSignature()` and all synchronous full playlist traversal from `resumeBridge()`.
- Added `StatsSafePlaylistItems`, an Objective-C snapshot boundary which copies the live `MPMediaEntityResultSetArray` under `@try/@catch`. An invalidated result set now yields no snapshot instead of aborting the process.
- All playlist membership consumers in the bridge use the stable copied array. A failed copy discards the whole roster/snapshot; it does not publish partial playlist contents.
- Foreground playlist reconciliation is deferred by 2.5 seconds, cancelled on background, and compares the completed stable snapshot fingerprint before publishing a library change.
- The native project includes the Objective-C helper and Swift bridging header. Objective-C syntax compilation against the iPhoneOS SDK and Xcode project/package resolution pass.
- Focused lifecycle/player/local-first/playlist regression gate passes 13/13. The production iOS web build passes. A complete signed native build is still pending because this Mac's Xcode 16.4 installation lacks the configured iOS 18.5 platform/runtime; do not treat source verification as device verification.

### Acceptance gate

- 30 foreground/background cycles with Music indexing or playlist changes: zero exception/abort.
- Opening an artist → Apple Music → an album not in the library 20 times: zero crash.
- Playlist membership/order changes still appear in Stats and in the offline roster.
- No full playlist traversal occurs synchronously inside `resumeBridge()`.

---

## 3. Foreground/startup lifecycle storm

Status: fix `VERIFIED` in source/regression harness and present in signed build 246; sleep/wake and rapid-interaction physical acceptance pending.

### What it is for

On app open, foreground, focus, and resume, Stats refreshes native authorization, current playback state, local SQLite deltas, playlist/library state, and visible page data. Each individual refresh has a purpose, but the same transition is currently observed by several independent native and JavaScript listeners.

### Confirmed amplification

- `AppDelegate` calls `resumeBridge()` in both `applicationWillEnterForeground` and `applicationDidBecomeActive`.
- `SceneDelegate` calls it in both `sceneWillEnterForeground` and `sceneDidBecomeActive`.
- JavaScript separately observes combinations of `focus`, `pageshow`, and `visibilitychange` in sync, local-stats, layout/player, and screen modules.
- The existing two-second gate protects only part of `resumeBridge()`; other work can still repeat.

This explains why tapping quickly before startup completes, immediate sleep/wake, or returning from Apple Music magnifies the MediaPlayer, memory, and disk-write failures.

### Planned correction

- Make scene lifecycle the single native owner on iOS; remove duplicate AppDelegate resume work for scene-based operation.
- Add a single-flight/coalescing guard around the entire native resume transaction, not only `refresh()`.
- Introduce one JavaScript foreground coordinator and route current listeners through it.
- Separate cheap immediate work (player state/UI) from heavy deferred work (library/playlist reconciliation and cache refresh).
- Prevent interactive actions that require unfinished native state from racing initial resume; queue or return a visible loading state instead of invoking duplicate work.
- Cancel stale work when a newer generation starts.

### Implemented 2026-11-29

- `SceneDelegate` is now the sole native lifecycle owner: one resume at `sceneDidBecomeActive` and one suspension at `sceneDidEnterBackground`. Duplicate AppDelegate and `sceneWillEnterForeground` bridge calls were removed.
- The whole native resume entry has a one-second activation guard; heavy playlist reconciliation is separately deferred/cancellable.
- Added a shared JavaScript foreground coordinator. It coalesces `focus`, `pageshow`, and visible `visibilitychange` events and suppresses duplicate activation bursts.
- Migrated sync, local-stats sync, layout/native-library refresh, native-player recovery, presentation preferences, gesture preferences, All-time settings, and server-update foreground hooks to the shared coordinator.
- Regression instrumentation proves a three-event activation burst produces one JavaScript transaction; static native assertions prove exactly one scene-owned resume/background hook.
- Focused lifecycle/player/local-first/playlist regression gate passes 13/13 and `build:ios` passes. Physical rapid-launch and sleep/wake acceptance remains pending the integrated signed build.

### Acceptance gate

- One native resume transaction and one JS foreground transaction per real activation, demonstrated by instrumentation.
- Rapid launch/tap stress does not duplicate library scans, snapshot writes, or API cache writes.
- 30 immediate sleep/wake cycles: no reload, black/white flash, crash, or reinitialization from scratch.
- App temperature/CPU no longer climbs during idle foreground use.

---

## 4. WebContent memory, duplicate cached data, and playlist covers

Status: cover and retention fixes `VERIFIED` in source/tests/build and user-approved preview; build 246 passed ten relaunches without a new Jetsam, measured memory/navigation acceptance pending.

### What WebContent memory contains

The reported roughly 945 MB current / 1.57 GB lifetime is not the `.app` download size. It includes the WebView JavaScript heap, decoded API/SQLite objects, transient JSON strings and copies, React/DOM/layout state, decoded images, and backing surfaces for CSS blur/mask/transform/compositing. Separate WebKit GPU processes also retain textures/surfaces.

Evidence:

- `build/diagnostics/crash-audit-20261129/JetsamEvent-2026-11-29-100241.ips`
- `build/diagnostics/crash-audit-20261129/JetsamEvent-2026-11-29-120539.ips`
- `build/diagnostics/crash-audit-20261129/JetsamEvent-2026-11-29-122204.ips`
- `build/diagnostics/crash-audit-20261129/JetsamEvent-2026-11-29-135337.ips`
- `build/diagnostics/crash-audit-20261129/com.apple.WebKit.WebContent.cpu_resource-*.ips`

The black → white flash → black/reload symptom is consistent with WebContent termination/recreation.

### Is the duplicated data a bug?

Yes. Some cached views are legitimately distinct, but the current system retains overlapping full payloads in multiple layers and generations, then packages them all again into the legacy aggregate snapshot. The audited 62.6 MB file contains approximately:

- `api`: 47.7 MB / 37 entries, including multiple 1.3–4.7 MB full page responses;
- `library-metadata`: 14.6 MB / 20 entries, including several old local-track generations;
- `playlist-device-roster`: 2.49 MB;
- smaller artwork/discovery/notification stores.

The aggregate duplicates data already available in localStorage/native SQLite and preserves stale metadata generations. That is not the desired local-first design.

### Data-retention correction

- Item 5 disables the aggregate copy entirely on a verified SQLite install.
- Keep the device playlist roster independent; do not remove its only durable copy until its SQLite/file replacement is verified.
- Prune superseded `library-metadata` generations after the replacement generation commits.
- Bound page-response cache by entry count/bytes and remove unreachable versioned keys.
- Avoid setting/emitting the same cached payload with only a fresh timestamp.
- Inspect heap snapshots after disk-writer removal to find remaining retained large JSON/React graphs; do not guess from lifetime memory alone.

### Playlist-cover contribution

Current assets: 11 JPEG covers at 768×768, about 3.5 MB compressed total. JPEG size is not the main runtime cost: each decoded RGBA cover is about 2.25 MB. The Loved tile currently renders the same cover twice and applies runtime blur/mask/brightness to the footer. A conservative upper-bound estimate is about 49.5 MB for 11 covers × 2 decoded instances × 2.25 MB, before filter/compositing surfaces. WebKit may share some decoded resources, so this is an upper bound, not a measured heap allocation.

Covers are therefore a material contributor, but cannot by themselves explain 1.5+ GB WebContent or the native crash.

### Implemented cover optimization (2026-11-29)

- Preserved all 11 fixed artwork mappings and retained the 768×768 source files outside the app bundle in `design-handoff/playlist-cover-sources/`.
- Re-encoded square detail covers as progressive optimized 512×512 JPEG and generated 512×655 overview tiles.
- The tile footer is pre-baked from an exact reflection of the cover's final row, followed by a short blur/dark transition. The user approved the resulting continuous seam in preview.
- Loved views render exactly one tile `<img>`; the duplicate footer image and runtime blur/mask/filter/compositing layer were removed.
- Playlist detail continues to use the square 512×512 file. The obsolete duplicate PNG was removed from the public bundle.
- Public cover assets decreased from about 3.5 MB to about 1.4 MB even though the bundle now includes both square and tile variants.
- `LastGood` stores now enforce byte and entry limits during startup and writes. Completed library-metadata generations prune superseded persistent and in-memory entries.
- Focused stability/cover/cache tests pass. The only combined-suite failure is the pre-existing date-bound fixture expecting an active monthly comparison after its eligibility window; it is unrelated to this work. `build:ios` passes.

Expected decoded image working set on Loved: roughly 11 × 512 × 655 × 4 = 14.4 MB if all tiles are decoded simultaneously, plus small compositor overhead. Real visible working set should be lower with lazy loading. This is a target estimate, not yet a measured result.

### Top-10 fixed-cover extension (2026-11-30)

- Added fixed artwork for every playlist in the current canonical All-time Top
  10. `01.2 AEP Instru.` retains its previously approved cover; nine new
  covers use the playlist's real artist/album/song membership as prompt
  evidence and deliberately vary palette and composition.
- Each new mapping includes the current Mac ID, iPhone ID and exact normalized
  name fallback, so the artwork survives cross-device roster differences and
  remains fixed even if ranks later move.
- The approved low-memory path is unchanged: 512×512 progressive JPEG for
  playlist detail and one pre-baked 512×655 tile with a continuous reflected,
  blurred and darkened footer for overview/Loved. There is no runtime blur or
  duplicate footer image.
- The full fixed-cover library is now 20 square covers plus 20 tile variants,
  2,636,188 compressed bytes total. A deliberately conservative decoded upper
  bound if all 20 tiles were simultaneously resident is about 26.8 MB, though
  lazy loading should keep the visible working set lower.

### Acceptance gate

- Visual preview matches the approved design: continuous cover/footer, readable metadata, unchanged artwork and badge.
- No runtime CSS blur/filter/mask or second image is used for generated playlist tiles.
- All generated square covers are 512×512; all overview tiles are 512×655.
- No broken cover on Today, Loved playlists, or playlist detail.
- Physical-iPhone WebContent current memory remains below 500 MB during the prior reproduction route and does not trend upward on repeated navigation. Record actual before/after values.
- Ten repeated Today ↔ Loved ↔ playlist-detail loops cause no Jetsam/reload.

---

## 5. Abnormal disk writes and heat

Status: fix `VERIFIED` in source/tests/build and initial physical-iPhone gate; extended write/thermal verification pending.

### Confirmed failure

Resource reports show:

- 1,116.80 MB written in 318 seconds;
- 4,313.76 MB written in 840 seconds.

The heaviest native stack symbolicates to:

`FilesystemPlugin.writeFile` → `FilesystemOperationExecutor.execute` → `IONFILEManager.saveFile`.

Evidence:

- `build/diagnostics/crash-audit-20261129/App.diskwrites_resource-2026-11-29-100044.ips`
- `build/diagnostics/crash-audit-20261129/App.diskwrites_resource-2026-11-29-105851.ips`
- captured device file `build/diagnostics/crash-audit-20261129/offline-snapshot-v1.json`.

The captured `Documents/music-stats/offline-snapshot-v1.json` is 65,614,819 bytes (about 62.6 MB). The reports correspond to roughly 18 and 69 complete rewrites. This is a direct, major explanation for heat and CPU use.

### Root cause

`src/lib/offline-snapshot.ts` subscribes to every registered LastGood store. Any store change schedules a complete `JSON.stringify(currentSnapshot())` and full Capacitor `Filesystem.writeFile`. If data changes during a write, `writeAgain` starts another full rewrite.

`src/app.ts` currently calls `skipLegacyOfflineStoreRestore()` when the SQLite mirror is verified. That skips reading the old file but deliberately leaves future legacy writes enabled. Meanwhile native/local reads refresh timestamps and emit store changes, and foreground duplication amplifies the loop.

This behavior was useful before local-first SQLite existed, but is now an architectural bug. Static playlist-cover files are not written into this snapshot and are not the cause of the gigabytes of writes.

### Planned correction

- Replace `skipLegacyOfflineStoreRestore()` with an explicit verified-mirror mode that disables legacy aggregate subscriptions, timers, pagehide writes, and `writeAgain` for the whole session.
- Once SQLite integrity and the separate playlist roster are verified, delete the stale aggregate file through a narrowly scoped migration/cleanup. Never delete it before the replacement sources are proven readable.
- Preserve the small independent playlist roster or migrate it atomically to its intended durable store.
- Make `LastGoodStore.set()` content-aware: unchanged payload must not forget/remember, serialize localStorage, emit, or schedule persistence merely to refresh a timestamp.
- Add byte/entry retention limits and generation pruning described in item 4.
- Keep a minimal fallback snapshot only for new/unverified installs if still required; it must contain selected small stores, use a long coalescing interval, and never rewrite an all-store 60+ MB aggregate on every cache event.
- Add instrumentation: reason, store name, serialized bytes, write duration, and generation. Do not log payload contents.

### Implemented 2026-11-29

- Verified SQLite startup now calls `disableLegacyOfflineSnapshot()` instead of merely skipping restore.
- That mode disables store-triggered scheduling, explicit scheduling, pagehide/visibility writes, and `writeAgain`, waits for any in-flight write, then deletes the obsolete aggregate file.
- `LastGoodStore.set()` now suppresses storage writes, notifications, and timestamp churn when payload and generation are unchanged.
- The independent playlist roster path remains intact and its large-roster offline tests pass.
- New regression test proves cache churn and explicit scheduling cannot recreate `offline-snapshot-v1.json` after verified-mirror activation.
- Focused gate: 11/11 offline/local-first/roster tests plus the new LastGood dedupe test pass. The production iOS web build passes. Existing Sass/chunk warnings are unchanged and are not failures.
- Build 244 exposed a startup race: the first native-readiness check could arrive before Capacitor/SQLite was ready, selecting the fallback path and leaving the aggregate writer active for the session. The 28.6 MB file was still being rewritten and a Jetsam coalition snapshot showed roughly 1.2 GB across the app and WebContent. Build 244 is superseded and not accepted.
- Startup now suspends legacy writes before the first native call. Established WebView markers skip parsing the obsolete aggregate while native readiness is retried; deletion occurs once SQLite answers. The read gate was also corrected from stale schema 1 to the actual schema 2 used by the importer/native store.
- Signed build 246 was installed without clearing the container. It deleted the 28.6 MB aggregate, preserved the independent 326-byte playlist roster, survived ten terminate-and-relaunch cycles, and did not recreate the aggregate. A post-install SQLite copy passes `PRAGMA quick_check` with 3,180 tracks, 17,282 logical plays, 17,305 observations, and 46 settings. No new Stats/WebContent/Jetsam report appeared during this short gate.

### Required tests

- Verified SQLite startup: zero reads/writes of `offline-snapshot-v1.json`.
- Unverified/new install: required fallback restores once without affecting local-first installs.
- A burst of 100 cache updates coalesces correctly and cannot create an immediate `writeAgain` loop.
- Unchanged `LastGoodStore.set()` does not emit or write.
- Playlist roster remains complete, ordered, checksum-valid, and available offline.

### Acceptance gate

- Physical-iPhone 15-minute reproduction session writes less than 25 MB total for Stats, excluding intentional first-time sync/build install; record the actual resource report.
- No recurring Filesystem aggregate-write stack appears in diagnostics.
- Device remains thermally normal during idle and repeated navigation.
- Sleep/wake does not trigger a large JSON rewrite.
- SQLite `PRAGMA quick_check = ok`, sync cursor/counts remain coherent, and offline pages still render.

---

## Integrated release verification

Run only after items 2–5 are implemented; item 1 may remain deferred if image download remains disabled/not used.

### Automated gates

- Focused tests for offline snapshot, LastGood stores, playlist roster, lifecycle coalescing, native bridge, generated-cover mapping, and local-first player.
- Full relevant client/native test suite.
- Web and iOS production builds.
- Verify final asset graph has no missing/unreachable tile assets.
- Verify signed app resources and Info.plist decisions against the packaged `.app`.

### Preview gates

- User approves Loved tile appearance before device install.
- Today and “Xem tất cả Loved playlist” remain full width and responsive.
- Playlist detail uses generated square cover when available and the prior song-cover stack otherwise.

### Physical-iPhone stress matrix

- 30 cold/warm foreground cycles.
- 30 immediate sleep/wake cycles.
- Rapid taps during launch before data is ready.
- Artist → Go to Apple Music → open an album not in library, 20 repetitions.
- Open each generated-cover playlist and navigate back.
- Repeated Today ↔ Loved ↔ Best album ↔ playlist detail, 10 loops.
- Leave foreground idle for 15 minutes, then background and return.
- Confirm no black/white flash, reload-from-start, crash, abnormal heat, disk-write report, or Jetsam.

Capture post-fix crash/Jetsam/disk-write logs and update this file with exact results. A clean short run is not sufficient to mark `RELEASED`.

## Current worktree/release cautions

- The worktree contains unrelated user changes. Patch only scoped lines/files.
- Generated cover files under `public/playlist-covers/` are currently untracked in this repo; do not lose or replace artwork content.
- iPhone build 254 and Mac build 235 are the currently installed candidates. Mac build 234 is preserved as the current Mac rollback; build 231 was held after its startup black-screen failure. Build 244 failed the physical write gate and build 245 was superseded after the schema-version mismatch was found. Do not call either current candidate fully released until the remaining physical stress matrix passes.
- The temporary cover-optimization source patch begun during the audit was reverted before this plan was written; there is no intentionally half-wired `-tile.jpg` dependency.
- Do not clear the app container or overwrite the user's SQLite store during testing.

## Update log

| Date (Vietnam) | Status | Update | Evidence / next action |
|---|---|---|---|
| 2026-11-29 | `CONFIRMED` | Audited build 243: Photos TCC termination, MediaPlayer playlist result-set abort, lifecycle amplification, WebContent Jetsam/CPU, and 62.6 MB aggregate rewrite loop. | Diagnostic paths and stacks recorded in items 1–5. |
| 2026-11-29 | `DEFERRED` | User deferred Photos/download work and will not save covers now. | Keep item 1 open; do not block non-download stability work. |
| 2026-11-29 | `PLANNED` | Defined deterministic cover optimization: 512 square + 512×655 pre-baked tile, one runtime image, no live blur. | Implement after disk/lifecycle fixes or in the same frozen stability branch; preview before install. |
| 2026-11-29 | `PLANNED` | Defined complete remediation sequence and physical-iPhone acceptance matrix. | Next implementation starts with item 5. |
| 2026-11-29 | `VERIFIED` | Milestone 1 source fix: verified SQLite disables/deletes the 62.6 MB legacy aggregate; unchanged LastGood payloads no longer write or emit. | Focused offline/local-first/roster gate 11/11, dedupe regression 1/1, and `build:ios` pass. Physical disk-write and thermal acceptance remains pending the integrated signed build. |
| 2026-11-29 | `VERIFIED` | Milestone 2 source fix: playlist result sets cross a guarded stable-copy boundary; synchronous resume traversal was removed; native and JavaScript foreground work is coalesced. | Focused gate 13/13, Objective-C iPhoneOS syntax check, Xcode project/package resolution, and `build:ios` pass. Full native signing and physical iPhone stress remain pending; Xcode 16.4 lacks the configured iOS 18.5 platform/runtime. |
| 2026-11-29 | `VERIFIED` | Milestone 3 source/preview fix: fixed playlist covers are optimized to 512 px, overview footers are pre-baked into one image with an approved continuous seam, runtime filters/duplicate images are removed, and large caches are bounded/pruned. | Public cover payload is about 1.4 MB versus 3.5 MB; asset/cache/lifecycle stability tests and `build:ios` pass. User approved preview. Signed build and physical WebContent/Jetsam acceptance remain pending. |
| 2026-11-29 | `CONFIRMED` | Build 244 failed the first physical gate: a transient startup readiness race left the legacy 28.6 MB writer active; the same session produced a high-memory Jetsam coalition snapshot. | Captured in `build/diagnostics/stability-244/`; build 244 is superseded. |
| 2026-11-29 | `VERIFIED` | Milestone 4 initial device gate: fail-safe writer suspension, delayed native verification, and schema-2 read-gate alignment shipped in signed build 246. | 39/39 focused local-first/sync/snapshot tests pass. On Min Phone the aggregate was deleted, remained absent after ten terminate/relaunch cycles, SQLite/container data was preserved, and no new Jetsam appeared. Extended memory, heat, sleep/wake, Apple Music, and navigation stress remain pending. |
| 2026-11-29 | `VERIFIED` | Build 246 idle-storage sample: two complete app-container inventories about four minutes apart showed no growth or modification in SQLite/WAL, WebKit LocalStorage, HTTP cache, or native cache; only the bounded bridge action log changed and its current size decreased by 45 bytes. | No new `diskwrites_resource`, WebContent CPU, Stats crash, or Jetsam report exists after the 22:53 build-246 install. Current live WebContent footprint could not be sampled because Xcode 16.4 cannot mount a Developer Disk Image/Activity Monitor session for iOS 27.2.1; retain the post-build-244 Jetsam value as the last measured value, not a build-246 claim. |
| 2026-11-29 | `VERIFIED` | Cry Thunder duplicate was isolated to one iPhone recovered event plus one Mac library observation of the same playback; the Worker now dedupes that exact cross-device boundary pattern and production row 17294 was removed by a durable reconciliation command. | Backend typecheck and 45/45 native/Last.fm/local-sync tests pass; `/recent` returns one merged Cry Thunder row and zero matching candidate pairs remain. Raise All Thy Horns was preserved. Min Phone was locked, so physical delta/UI verification is still pending and no client build was installed. |
| 2026-11-30 | `VERIFIED IN SOURCE` | Fixed selected-play bonus intent inheritance: durable checkpoints, live completion, baseline recovery, and suspended recovery now require the intended persistent ID/track and a start-time match before attaching an intent. Tail items added with Play Next/Play Last can no longer inherit the selected song's bonus. Missing-art song placeholders were restored to the flat dark square at 0.5 opacity. | The device audit proved Moonshield intent `bonus-intent:109e20fc-bee5-4964-85ed-77f23542bc51` had been attached to Zombie Inc.; 18/18 focused bonus/recovery/UI tests pass, iOS web/Capacitor sync passes, and a direct iPhoneOS Swift typecheck passes. Full Xcode build remains blocked by the known configured-destination error; no iPhone install or historical bonus rewrite was performed. |
| 2026-11-30 | `VERIFIED` | Fixed-cover playlist details now publish their square cover into the same persistent ambient palette/backdrop pipeline as album details; playlists without a generated cover keep the existing theme/stack behavior. The prepare hook runs before paint, includes browser preview, and is declared before loading/error returns to avoid a conditional-hook crash. | Preview of M09 visibly changes to the cover-derived blue/red ambient background. The combined ambient/cover/bonus/recovery gate passes 23/23, production iOS build and Capacitor sync pass, and direct iPhoneOS Swift compilation/linking pass. Because Xcode 16.4 still lacks its configured runtime, build 247 reused build 246's unchanged compiled storyboard/widget/framework resources while replacing the newly compiled Swift executable and current web bundle. Signed Stats 2.0 (247) was installed and launched on Min Phone without clearing its container; CoreDevice confirms build 247. Post-install SQLite `quick_check` is `ok` with 3,181 tracks, 17,285 plays, 17,311 observations, 46 settings, and 3 bonus intents. Extended stress remains pending. |
| 2026-11-30 | `INSTALLED` | Signed iPhone 2.0 (250) was installed in place and launched before the Mac performance work, preserving the existing app container and database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793`. | Pre-install coherent SQLite copy passed `quick_check` with 3,181 tracks, 17,285 plays and 17,311 observations. CoreDevice launched build 250 as PID 5632. No container clear, database replacement, manual sync or artificial playback occurred. |
| 2026-11-30 | `PARTIAL / SUPERSEDED` | Mac lag audit found build 230 parsing the complete 408-playlist/94,178-occurrence roster and repeatedly rebuilding native-library/metadata/semantic projections in WebContent. Build 231 added a metadata-only roster readiness probe, reusable matcher/metadata indexes, incremental semantic signatures, and coalesced semantic persistence. | The focused roster/offline gate passed 25/25 and the production web/Mac build passed, but build 231 failed at startup when persisted semantics made `semanticSignature()` call the later-declared `pidKey` inside its temporal dead zone. Its apparent 67–71 MB WebContent result was invalid because Home never rendered. Build 231 was immediately held and build 230 restored; no database or cache data was changed. |
| 2026-11-30 | `FIXED + INSTALLED` | Mac build 232 moves semantic normalizers before persisted-state initialization and adds a regression import with non-empty semantic localStorage. | The new persisted-startup regression passes 1/1 and the roster/offline gate remains 25/25. Direct staged launch emitted no fatal JavaScript error and a captured window showed the complete Home UI; the installed signed universal build 232 likewise renders Home normally. SQLite remains `quick_check = ok` with 3,181 tracks, 17,285 plays and 17,311 observations. Full rendering measured WebContent near 473 MB with a 753 MB startup peak, proving the earlier low-memory result was a black-screen artifact; the Mac lag/RAM investigation remains open. Build 230 and held build 231 are retained as rollback/audit artifacts. |
| 2026-11-30 | `MITIGATED + INSTALLED` | Mac build 233 changes Top playlists to Top 20 with 7 + 7 + 6 tiles, Home Best album to 6 columns × 3 rows, and the full Best album page to 5 columns. The app-scroll guard now runs in the native Mac shell, defers artwork work during interaction, removes fixed glass filters while scrolling, requests only a 128 px player-backdrop rendition, and skips offscreen Home sections. | Focused layout/scroll/semantic regressions pass 4/4, the universal production build and deep signature pass, and a physical capture verifies the final Top 20 7/7/6 layout without the rejected per-tile containment experiment. Installed SQLite remains `quick_check = ok` with 3,181 tracks, 17,285 plays and 17,311 observations. This is a concrete scroll mitigation, not full lag closure: WebContent still reached about 824 MB after loading cover-heavy pages, so decoded-cover memory and physical scroll smoothness remain open for a follow-up performance pass. Final executable/archive SHA-256 are `005e92cf…` / `de2f04be…`; build 232 is preserved as rollback. |
| 2026-11-30 | `INSTALLED` | Mac build 234 narrows the All-time playlist page and navigation label from Top 20 to Top 18 and changes its grid to an even 6 + 6 + 6 layout. All build-233 scroll mitigations and the separate five-column Loved/full-Best layouts remain unchanged. | Focused layout/scroll/semantic regressions pass 4/4, the signed universal production build passes deep verification, and the installed database remains `quick_check = ok` with 3,181 tracks, 17,285 plays and 17,311 observations. Executable/archive SHA-256 are `445ca3fd…` / `562bddc1…`; build 233 is preserved as rollback. The iPhone browser preview was rebuilt from the current source and is serving on `127.0.0.1:4190` with both shell and app routes returning 200. |
| 2026-11-30 | `VERIFIED IN PREVIEW` | iPhone Top playlist now shows Top 20 in a two-column edge-to-edge grid, removes the duplicate in-page heading, and updates the page switcher to `Top 20 Playlist`; Home now labels its rolling song chart `Top bài hát · 15 ngày`. Mac remains Top 18 in a 6 + 6 + 6 grid. | Focused phone and Mac regressions pass 4/4 and the production web build passes. Internal full-app verification at 479 px measured exactly 20 tiles, zero duplicate `.sec` headings, two 239.5 px columns, and zero left/right grid margin. A missing `DESKTOP_SHELL` import found during live-route verification was fixed before this final build. No iPhone package/install was performed. |
| 2026-11-30 | `VERIFIED IN PREVIEW` | Playlist-detail song rows now show `☷ Npl` immediately after library-added age. The value uses the same persistent-ID-first, exact-metadata-fallback membership rule as `Playlist Included`, counts each playlist once, and excludes playlist names containing `Plt` or `Spl` case-insensitively. | A shared one-pass roster index avoids rescanning the full playlist graph per song. Focused matching/exclusion tests pass 2/2, the production web build passes, and Internal verification shows Moonshield as `1996  +1y  ☷ 2pl` in the requested second-row position. No iPhone package/install was performed. |
| 2026-11-30 | `INSTALLED` | Playlist membership metadata was tightened to `☷Npl` without a space and is omitted entirely when the filtered count is zero. Signed iPhone 2.0 (251) was installed in place and launched on Min Phone. | Focused regression and production iOS build pass; the packaged asset graph has zero missing entry references, app/widget both report build 251, and deep signature verification passes. Installation preserved database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793`; coherent pre/post copies both pass `quick_check` and retain 3,181 tracks, 17,285 plays and 17,311 observations. The installed build is running as PID 5847. Executable/IPA SHA-256 are `5e30e3f7…` / `dd88a1c1…`. |
| 2026-11-30 | `VERIFIED IN SOURCE + PREVIEW` | Playlist membership metadata now renders as plain `Npl` with no icon, excludes the exact playlist name `Test`, and treats duplicate normalized playlist names as one logical playlist in both the count and the `Playlist Included` list. | The iPhone roster contains two distinct IDs for `N_Sad melodic death metal`, each with the same 109-item sequence; the previous ID-based set therefore counted and displayed it twice. Focused matching/exclusion/deduplication tests pass 2/2, the production web build passes, and Internal preview shows plain `1pl`/`2pl`/`3pl` text with no icon. The full playlist test file is 60/61 because of an unrelated pre-existing VM source-shape assertion; this scoped change introduces no focused failure. No new iPhone package/install was performed. |
| 2026-11-30 | `VERIFIED IN SOURCE + PREVIEW` | The filtered `Npl` membership metadata is now shared by ordinary song rows and song detail, not only playlist detail. It follows Last played when present, otherwise Date added, and remains hidden at zero. Home Loved generated-cover footers move one pixel toward the bottom to reduce the lower gap and lower the title/footer group slightly. | Membership indexes are cached per immutable roster/exclusion set so repeated rows do not rescan the full playlist graph. Focused placement/order/CSS tests pass 3/3, the prior matching gate passes 2/2, and the production web build passes. Internal Home preview verifies Dreamscape as `+2mo · ▷1d · 1pl` and Moonshield as `+1y · ▷19h · 2pl`; Recent rows also show counts where nonzero. Repository-wide typecheck still reports 24 pre-existing unrelated errors and no error in the new membership files. No iPhone package/install was performed. |
| 2026-11-30 | `INSTALLED` | Signed iPhone 2.0 (252) installs the globally shared plain `Npl` metadata, logical-name deduplication/Test exclusion, temporal placement rule, and the approved one-pixel Home Loved footer adjustment. | Focused placement/order/CSS tests pass 3/3, the iOS production build and Capacitor sync pass, packaged entry references are complete, app/widget both report build 252, and the deep signature verifies. Installation preserved database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793`; coherent pre/post SQLite/WAL/SHM hashes are identical, `quick_check` is `ok`, and counts remain 3,181 tracks, 17,285 plays, 17,311 observations, seven bonus events, zero pending native exports and the same three pre-existing pending intents at cursor 7,752. Executable/IPA SHA-256 are `86939a41…` / `78488307…`. Extended stress remains pending. |
| 2026-11-30 | `VERIFIED IN SOURCE + PREVIEW` | Playlist membership counts and the `Playlist Included` list now also exclude names beginning with `N_` or `M_`, in addition to the existing Plt/Spl/Test rules. Saved/Recommended album placeholders without artwork now follow the approved Best-album pattern: centered title only, with no artist/year subtitle. | Focused membership/menu and placeholder tests pass 6/6 and the production web build passes. Live Internal Saved releases verification shows each missing-art tile contains only its centered album title; artist/year remain available in the button accessibility label. Installed iPhone remains build 252; this newer source has not been packaged or installed. |
| 2026-11-30 | `VERIFIED IN SOURCE + PREVIEW` | Corrected the membership split: numerical `Npl` still excludes `N_`/`M_`, Plt/Spl, Test and duplicate logical names, while `Playlist Included` retains `N_`/`M_` entries and excludes only Plt/Spl/Test. `Npl` now uses gray/white/cyan/sage/pale-yellow for counts 1/2/3/4/>4. Saved releases “Songs To Play” rows now include the standard 46 px cover at left, with native Apple persistent-ID artwork fallback on iPhone. | Focused membership, palette, placement and artwork tests pass 8/8 and the production web build passes. Internal preview verifies the left artwork slots; native PID fallback is packaged only when a later iPhone build is made. Installed iPhone remains build 252; this source has not been packaged or installed. |
| 2026-11-30 | `INSTALLED` | Signed iPhone 2.0 (253) installs the corrected `Npl` count/list split, five-step count palette, Saved releases song covers, native Apple-PID artwork fallback, and the previously approved title-only missing-album placeholder. | Focused gates pass 8/8, iOS production build/Capacitor sync pass, packaged entry references are complete, app/widget both report build 253, and deep signature verification passes. Installation preserved database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793`; pre-install and post-launch coherent copies pass `quick_check` and retain 3,181 tracks, 17,285 plays, 17,311 observations, seven bonus events and zero pending native exports. Ordinary startup advanced local-sync cursor 7,752→7,781 and acknowledged the three previously pending intents without changing canonical counts. The app is running as PID 6232. Executable/IPA SHA-256 are `9061e6b3…` / `3a4ef695…`. Extended stress remains pending. |
| 2026-11-30 | `VERIFIED IN SOURCE` | Clarified the membership split after build 253: Plt, Spl, `N_`, `M_` and exact `Test` are excluded only from numerical `Npl`; every containing playlist remains visible in the `Playlist Included` menu. Duplicate logical names remain collapsed in both views. | Focused menu/count/palette/placement/artwork tests pass 8/8 and the production iOS web build passes. Installed build 253 predates this final menu correction; no new package/install was performed. |
| 2026-11-30 | `VERIFIED IN SOURCE + PREVIEW` | Mac and iPhone playlist ranking now wait for the same canonical server projection in native builds, reject an implausibly partial startup cache, and refresh the projection through the coalesced foreground coordinator. Seven fixed artworks were added so the audited canonical ranks 11–20 all resolve on both Mac and iPhone; the three ranks that already had fixed covers were retained. Each new design follows the playlist's actual genre/artist membership and has a 512 px square plus a pre-baked 512×655 tile. | Canonical-rank consistency and cover asset/mapping gates pass 6/6; the production iOS web build passes. The complete public fixed-cover set is 27 square/tile pairs (54 JPEGs, about 3.6 MB). Internal preview loads the new art. Repository-wide typecheck still reports the same 24 pre-existing unrelated errors in 13 files; none is in the canonical-rank/cache or cover mapping changes. No signed package/install was performed. |
| 2026-11-30 | `INSTALLED` | Installed the canonical-rank/cache fix and complete rank-11–20 fixed-cover mapping as signed iPhone build 254 and universal Mac build 235. | iPhone package contains 54 cover JPEGs, passes deep signature and IPA integrity checks, installed in place with database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793`, and launched as PID 6298. Its coherent post-launch SQLite copy passes `quick_check` and preserves 3,181 tracks, 17,285 plays and 17,311 observations. Mac build 235 passes deep signature/universal arm64+x86_64 checks, contains the same 54 assets, is installed and visibly renders Home instead of a black screen; its SQLite store passes `quick_check` with the same counts. Mac 234 is preserved as rollback. iPhone executable/IPA SHA-256 are `49e10f47…` / `e57220a2…`; Mac executable/ZIP are `26cc7aaa…` / `b720028b…`. The first iPhone install attempt was rejected before mutation because a repack omitted `application-identifier`; the corrected artifact was re-signed with the preserved app/widget entitlements and installed successfully. Extended stress remains pending. |
| 2026-11-30 | `VERIFIED IN SOURCE` | Closed three post-install playlist regressions: native Top 20/18 now rejects a truncated canonical cache even before device projection metadata is hydrated; native Loved trusts only the durable current favourite-ID store, so an old bundled `favourite:true` cannot resurrect an unfavourited playlist; and Wintersun Plt now has a dedicated fixed cover. | Focused cache/cover gates pass 5/5, targeted Loved/current-cover gates pass 3/3, and production web plus iOS builds pass. The Wintersun artwork is stored as a 1254 px source JPEG and optimized to 512×512 plus 512×655 tile, bringing the public set to 28 pairs. The full playlist test file retains two unrelated pre-existing source-shape/CSS assertion failures; neither touches these changes. No signed package/install was performed. |
| 2026-11-30 | `FIXED + INSTALLED` | Closed the empty-Loved regression, Recent missing-art regression, and Mac Top-playlist layout gap. An empty native favourite-ID preference is now treated as uninitialized and merged with the reviewed nine-playlist baseline (which excludes unfavourited M01 Atavistia Plt and Wintersun Plt); Recent rows carry Apple persistent IDs and use the native artwork endpoint when cached/server artwork is absent; Mac Top playlists hides the duplicate `Top…` heading and extends its six-column grid to both content edges. | Focused Loved/artwork/rank/cover gates pass 9/9. Superseding signed iPhone 2.0 (256) and universal Mac 2.0 (237) are installed and running; deep signatures pass, Mac is arm64+x86_64, and both stores pass `quick_check` with 3,181 tracks, 17,285 plays and 17,311 observations. iPhone installation preserved database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793`; no container clear or database replacement occurred. Executable/archive SHA-256 are iPhone `71284c65…` / `6b9ac316…` and Mac `9b921ae1…` / `0b453b94…`; Mac 236 is preserved as rollback. |
| 2026-11-30 | `CORRECTED + INSTALLED` | Physical iPhone follow-up proved build 256 still showed no Loved playlists. The reviewed baseline contained Mac hex playlist IDs while the iPhone roster uses different decimal IDs, and MediaPlayer's always-present `favourite:false` (`.onTheGo`, not Music Loved state) still overrode name matching. The final projection now carries each reviewed ID with its unique cross-device name and applies that projection before the unrelated native false. M01 Atavistia Plt and Wintersun Plt remain absent from the baseline. | Focused Loved/artwork/rank/cover gates pass 10/10 against the actual nine iPhone roster names. Build 257 was installed briefly but superseded after the second override was found; signed iPhone 2.0 (258) is now installed and launched in place. Database UUID remains `A9C64922-D2F9-4CC4-9809-DF12D9A38793`; the copied store passes `quick_check` with 3,181 tracks, 17,285 plays and 17,311 observations. Executable/IPA SHA-256 are `de58f7ef…` / `60fdc3bc…`; no container clear or database replacement occurred. |
| 2026-11-30 | `EXPANDED + INSTALLED` | Added M01 OLD MELODEATH METAL and M02 MELODEATH BALLAD to the reviewed Loved projection, bringing it from nine to eleven playlists. Each entry carries the real Mac hex ID, real iPhone decimal ID and canonical cross-device name; Atavistia and Wintersun remain excluded. | Focused Loved/artwork/rank/cover gates remain 10/10. Signed iPhone 2.0 (259) and universal Mac 2.0 (238) are installed and launched; iPhone preserved database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793`, while Mac signature/arm64+x86_64 checks pass and its SQLite store remains `quick_check = ok` with 3,181 tracks, 17,285 plays and 17,311 observations. iPhone executable/IPA SHA-256 are `5208d015…` / `c6b728b1…`; Mac executable/ZIP are `e50d9e9f…` / `9a65dce8…`. Apple MediaPlayer/ITLibrary still does not expose the Music playlist Favorite flag, so Apple Music Fav/Unfav changes cannot automatically drive this projection; app-side Favorite controls remain the live mutable source. |

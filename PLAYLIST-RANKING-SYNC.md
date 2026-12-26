# Playlist ranking cross-device sync

Updated: 2026-11-30 (Asia/Ho_Chi_Minh)

## Objective

Make Mac and iPhone use one canonical playlist ranking input, while retaining
each device's local playlist ID for navigation. Do not tune L1-L5 thresholds
until cross-device input parity has been measured in production.

## Plan

- [x] Audit the Mac/iPhone eligibility gap and identify roster, preference,
  formula, duplicate-membership and tie-break differences.
- [x] Synchronize ranking formula, keyword rules, hidden state and explicit
  ranking exclusions through the account settings endpoint.
- [x] Deduplicate playlist membership before All-time aggregation by canonical
  Apple persistent ID, with normalized title/artist/album fallback.
- [x] Replace roster-position tie-breaks with normalized playlist identity.
- [x] Add per-device ranking projections and a server-computed canonical rank.
- [x] Keep the projection lease alive with a bounded seven-day refresh rather
  than writing on every app launch.
- [x] Apply additive production migration and deploy the Worker.
- [x] Publish current Mac/iPhone projections and the pending iPhone hidden-state
  command through normal authenticated endpoints.
- [x] Verify that common playlists return the same rank on both devices and
  record the remaining device-only membership differences.
- [x] Build/install signed Mac and iPhone clients, then verify ordinary startup
  sync without clearing either app container.
- [ ] Re-evaluate L1-L5 only after stable shared-input production evidence.

## Checkpoints

### 2026-11-30 — Playlist-owned Last played source

- Playlist tiles previously labelled `Lần nghe cuối` from the newest
  `last_played` value of any member song. That could attribute a play launched
  from an album, artist or another playlist to every playlist containing the
  song.
- Native playlist usage aggregation now exports the latest completion timestamp
  from a valid session owned by that exact playlist as `usageLastPlayedAt` on
  both iPhone and Mac.
- Device ranking projections now carry the same timestamp in their existing
  JSON payload. The server takes the newest value across device aliases, so the
  next published projection can give Mac and iPhone the same playlist-owned
  Last played value without a schema migration.
- Tile/detail metadata prefers that playlist-session timestamp whenever at least
  one valid usage session exists. Member-song recency remains only the fallback
  for historical playlists with no recorded session.
- The Mac playlist snapshot cache is invalidated after a new playlist-session
  completion so the next snapshot cannot retain the previous timestamp for its
  normal 60-second cache window.
- Native/session, playlist aggregation and server projection gates pass for the
  new behavior; server typecheck and all 9 projection tests pass. The
  targeted suite passed 62/65 with its three pre-existing unrelated layout/source
  assertions still failing. The web production build passes.

### 2026-11-30 — Song effective total, Recent 15 and Dragonforce cover

- Song detail now uses the effective play metric for `Tổng lượt nghe`, matching
  the bonus summary. For the audited `TR01206` case, three canonical plays plus
  `0.5x` bonus are therefore presented as `3.5` instead of the stale projected
  fallback value `2`.
- Home `Vừa nghe` now defaults to 15 songs while preserving an explicit custom
  section count when the user has configured one.
- Added the optimized `Dragonforce Plt` generated cover in square and tile
  variants and mapped it by normalized playlist name.
- Apple Music library monitoring uses `MPMediaLibraryDidChange` while the app is
  alive and compares `lastModifiedDate` after startup/foreground. This is not a
  zero-miss real-time guarantee: iOS can suspend notifications and playlist-only
  edits do not consistently advance the library timestamp. Explicit Apple Music
  library sync remains the authoritative full-snapshot recovery path. A bounded
  low-frequency playlist fingerprint audit is the recommended automatic safety
  net if stronger eventual convergence is required; the removed per-app-switch
  full scan has not been restored.
- Focused UI/effective-metric/cover gates pass 13/13 and the web production build
  passes. The broad repository suite remains non-green at 782/873 and the
  existing project-wide TypeScript check still reports unrelated errors, so no
  signed client install was made from this source checkpoint.

### 2026-11-30 — M1 source and focused gates complete

- Audit baseline: Mac had 94 eligible playlists and iPhone had 89. Six were
  Mac-only; one was iPhone-only. Listening statistics matched, but device roster
  membership and one pending iPhone hidden preference differed.
- Server now stores device projections and computes one deterministic canonical
  rank from the more complete same-name membership. Ambiguous duplicate names
  remain separate by member fingerprint.
- Client renders the server rank against its local playlist ID and keeps a
  cached offline copy. Local ranking remains the fallback before the first
  canonical response.
- Formula and reversible hidden/rank-excluded fields are account synchronized.
- All-time and 15-day membership aggregation now ignore duplicate occurrences.
- L1-L5 thresholds are unchanged.
- Server typecheck and 15 focused projection/settings tests pass.
- Client playlist/ranking/settings/preference focused gates pass. The repository
  still has 25 pre-existing TypeScript errors outside the changed ranking files;
  the two new ranking-file errors found during implementation were fixed.

### 2026-11-30 — M2 production schema and Worker live

- Additive migration `0041_playlist_rank_device_projections.sql` is applied.
- Migration invariance passed: tracks remained 3,181, plays remained 17,285
  and local-sync cursor remained 7,357. The new table started with zero rows.
- Production Worker version `8f5e2b3d-0928-4452-9eb6-be6ba1f12bcf` is live.
  Dry/final upload size is 585,606 bytes (gzip 130.86 KiB), SHA-256
  `a69e2bc13c9dd0ddb91cf2f114b31e775fedaf30f2cba914adeb3847a99c4dbb`.
- Health is 200; the projection route is 401 without authentication and 200
  with the account token. It returns the shared default formula and no ranks
  before device projections arrive.
- The previously pending iPhone `B_Đã Nghe hidden=true` command was accepted
  through the authenticated preference endpoint and is now account-wide.

### 2026-11-30 — M3 client packaging started

- iOS web/Capacitor assets are synced and build **248** is reserved.
- The native Swift build passes. The local Xcode 16.4 installation can compile
  the iOS 18.5 code but its Interface Builder component currently reports the
  platform as unavailable, so the unchanged compiled icon/storyboard resources
  are reused from the previously audited bundle before re-signing and auditing
  the complete app, matching the established release workflow.
- Mac build **230** is reserved. Final packaging, audits and installs are in
  progress; no app container has been cleared.

### 2026-11-30 — M4 Mac installed and first real projection published

- Signed universal Mac build **230** passed deep signature and arm64/x86_64
  checks. The runtime graph was cleaned to `mac.html` plus its reachable
  assets and fixed playlist covers; standalone preview/browser entries were
  removed from the signed bundle.
- Build 230 was installed in place with Mac 229 and a coherent pre-install
  SQLite backup preserved in the release packet. The app container was not
  cleared.
- Post-open SQLite remains `quick_check = ok`: 3,181 tracks, 17,285 plays,
  17,311 observations, cursor 7,358, and the checksum-identical roster of 408
  playlists / 94,178 occurrences.
- Mac published the first production projection normally: 261 matched local
  playlists and 92 ranking-eligible canonical rows. Production now has one
  real device projection; no synthetic projection was inserted.
- Signed iPhone build **248** has nine reachable JS/CSS assets, no stale
  preview wrapper, a byte-identical IPA payload, a valid profile through
  2026-12-04, and deep app/widget signatures. Installation is pending because
  CoreDevice currently reports the paired **Min Phone** as unavailable; the
  available **Min Phone Test** was intentionally not modified.
- Final focused gates pass: 60/60 client playlist/ranking/settings/preference
  tests, 15/15 server projection/settings tests, and server typecheck.

### 2026-11-30 — M5 iPhone installed and two-device parity verified

- Signed iPhone 2.0 (**248**) was installed in place on the paired **Min Phone**
  over build 247. CoreDevice retained database UUID
  `A9C64922-D2F9-4CC4-9809-DF12D9A38793`; no container was deleted or reset.
- Coherent pre/post database copies are byte-identical, including the empty WAL,
  and both pass `quick_check`: 3,181 tracks, 17,285 plays, 17,311 observations,
  cursor 7,372, and the checksum-identical iPhone roster of 385 playlists /
  46,040 occurrences.
- The iPhone published 252 matched playlist projections normally. Production
  now holds both real device projections: Mac 261 and iPhone 252.
- The canonical result contains 95 ranked rows. Eighty-nine shared rows carry
  aliases for both devices and therefore resolve to the exact same canonical
  rank on Mac and iPhone.
- Remaining roster-only results are five Mac-only canonical rows. The duplicate
  display name `N_Sad melodic death metal` remains two distinct canonical rows
  because each device itself exposes two same-name aliases but the member
  fingerprints differ; merging those ambiguous memberships by name would risk
  combining different playlists.
- Post-sync audit of Mac-only `Wintersun Plt` confirmed that Stats sync itself
  completed, but iOS MediaPlayer still did not expose that playlist. The Mac
  playlist contains 30 entries: 24 cloud-resolvable entries and six duplicate
  local entries whose Music cloud status is `error`. The Stats button reads the
  current iPhone Apple Music roster and uploads it; it does not create or repair
  Apple Music Cloud playlists. Until Music syncs the playlist itself, the
  canonical row remains Mac-only.
- Formula and L1-L5 thresholds remain unchanged. L1-L5 re-evaluation remains a
  later evidence-based task, not part of this rollout.

### 2026-11-30 — M6 manual Apple Music sync connection fix staged

- The iPhone's manual Apple Music library action still bypassed the process-owned
  Capacitor bridge and called the WebKit loopback socket directly. When that
  foreground socket was unavailable, WebKit produced the generic “Could not
  connect to server” message before any request reached the Worker.
- `/library-sync` is now allowed by `StatsMusicPlugin`, and the web client routes
  the long-running enumeration/upload through `nativePlayerRequest` with a
  150-second bound. The server sync format and library data logic are unchanged.
- Focused bridge/library-sync tests pass 43/43. Signed iPhone build **249** was
  installed in place over build 248 on **Min Phone** with database UUID
  `A9C64922-D2F9-4CC4-9809-DF12D9A38793` preserved.
- Coherent pre/post copies both pass `quick_check`; ordinary startup advanced
  cursor 7,386 → 7,396 while 3,181 tracks, 17,285 plays, 17,311 observations,
  and the checksum-identical 385-playlist / 46,040-occurrence roster remained
  unchanged. The app was relaunched normally and is running as build 249.

### 2026-11-30 — Read-only Apple Music Cloud-error playlist audit

- A live, read-only Music.app audit found 60 library tracks with Apple Music
  Cloud status `error`. Forty-three are concentrated in the Wintersun demo
  material; the remainder include other Wintersun demo tracks, `Lethe 1.1`,
  and `Những Nẻo Đường Phù Sa (Rock remix)`.
- `Wintersun Plt` is now clean: 24 items and zero `error` occurrences. The six
  duplicate error items previously blocking its cloud propagation are gone.
- Eighteen ordinary/manual playlists still reference one or more error tracks:
  `AT fT04/24`, `YY 2024`, ` ALL TIME Top 25 Artists`, `MM 09/2024`,
  `WW 36 30/8-8/9/2024`, `MM 04/2024`, `MM 11/2024`, `A_Wintersun`,
  `MM 10/2024`, `MM 12/2024`, `MM 25/03`, `02.7 Legendary Demos`, `ARCHIVE`,
  `MM 25/01`, `YY 2025/01`, `01.6 ROCK VIET Cover`, `BXH T09/24`, and
  `BXH T12-24`.
- Thirteen smart/system playlists also surface the same library errors. These
  are derived views rather than independent playlist corruption; `Music` and
  `Songdata` necessarily contain all 60 error tracks.
- No playlist or track was changed by this audit.

### 2026-11-30 — Internal Music queue cleanup and Home Loved metadata staged

- The two Mac Music.app transport playlists (`Sổ Nghe Nhạc Queue` and
  `Sổ Nghe Nhạc Queue 2`, including their internal description markers) are
  now treated as reserved temporary state. They are excluded from native
  playlist snapshots, the persisted web roster, Loved playlists and every
  ranking/display surface.
- Queue reconstruction now removes every inactive internal slot after the new
  active slot starts, rather than relying only on the current process's
  in-memory previous slot. This closes the relaunch case that left numbered
  queue playlists behind.
- Startup reconciliation is maintenance-only and runs two seconds later on the
  existing serialized Mac Music queue, after the bridge listener is already
  active. It is not on the Mac launch critical path and the iPhone does not
  execute this macOS bridge code.
- Only Home > Loved playlist generated-artwork tiles lower their title/metadata
  cluster by 4 px (bottom padding 9 px → 5 px). The full Loved-playlists page
  and playlist detail surfaces retain their existing layout.
- Focused queue/roster/Home-layout tests pass 5/5, the exact Mac Swift source
  set typechecks, and the web production build passes. Existing Swift warnings
  are unrelated. The local offline preview wrapper currently renders only its
  black shell without a phone iframe, so visual wrapper verification remains
  pending; no client was packaged or installed at this source checkpoint.

### 2026-11-30 — Read-only playlist-ranking semantics audit

- The synced live formula is still the default: coverage target 20 tracks,
  coverage exponent 0.5, recency exponent 1.5, and recency breakpoints
  30/90/180/365 days. All-time ranking intentionally does not apply recency or
  a level multiplier.
- Current All-time score is `mean lifetime plays of every member track ×
  sqrt(min(track count, 20) / 20)`. Track plays are global: playing a song from
  an album, another playlist or the queue raises every playlist containing that
  song. The score therefore measures the strength/popularity of a playlist's
  contents, not how often that playlist itself was selected.
- The reported bias is confirmed. A playlist stops receiving additional size
  credit at 20 tracks, so the defect is not an unbounded sum, but large
  playlists reach full coverage and can stay high indefinitely when their
  member tracks have high lifetime averages—even if the playlist was never
  started.
- The current native event schema records track, intent, start reason and source
  position but no playlist/session identity. Existing history therefore cannot
  reliably reconstruct past playlist usage. No formula coefficient alone can
  distinguish “played from this playlist” from “same song played elsewhere.”
- Recommended next ranking version: persist explicit playlist session identity
  for app-initiated play/shuffle, rank primarily by observed playlist sessions
  and session depth, and retain the current content score only as a small prior
  or tie-break. Historical rows should remain labelled legacy/estimated rather
  than fabricated from track membership. No ranking setting or production data
  was changed by this audit.

### 2026-11-30 — Hybrid playlist-ranking transition accepted

- The user accepted usage-based playlist ranking but requires Top 25 to remain
  fully populated while new session evidence accumulates.
- Version 2 will use a confidence-weighted hybrid rather than abruptly placing
  every newly observed playlist above every legacy row. Both content and usage
  scores are normalized within the same eligible roster. Per-playlist evidence
  uses `p = min(1, validSessions / 8)`. The whole roster uses `G = min(1,
  totalValidSessions / 24)`. Final score is `(1-G) × legacy + G × (0.90 ×
  usage × p + 0.10 × legacy)`. Zero-session rows keep their exact legacy score
  only at cold start, then decline as the roster accumulates real usage.
- A valid session must be more than a tap: it starts from an explicit playlist
  Play/Shuffle action and must produce at least one accepted completed play.
  Session depth records completed distinct playlist members, preventing an
  accidental start or immediate skip from dominating ranking.
- This transition has complete cold-start behavior: immediately after rollout
  global confidence is zero and Top 25 is identical to legacy ranking. Because
  every otherwise-eligible playlist always has a legacy component, Top 25 stays
  populated while evidence accumulates. Rows move progressively rather than on
  the first tap; mature rows are 90% usage-backed. Legacy history is preserved
  and never presented as direct playlist usage.
- Sessions must carry device ID, local playlist ID, normalized name and member
  fingerprint so the existing canonical alias layer can merge Mac/iPhone
  activity without merging ambiguous same-name playlists. No implementation or
  production ranking change has been made at this design checkpoint.

### 2026-11-30 — Hybrid ranking implementation milestone 1: durable Usage capture

- Added additive local SQLite tables for playlist usage sessions, their frozen
  member IDs and idempotent completed-play membership. Existing play, roster
  and sync tables are unchanged.
- Only an explicit playlist Play/Shuffle starts a session. Starting an album,
  standalone track or replacement queue closes the active session; adding Up
  Next items does not fabricate a new session.
- A session becomes valid only after an accepted native completion whose exact
  persistent ID belongs to the frozen session roster. Distinct completed
  members contribute depth, capped after five members so very large playlists
  are not structurally advantaged.
- iPhone and Mac now record the same aggregate fields (`usageSessions` and
  `usageDepthSum`) in their native playlist projections. Completion insertion
  is keyed by native event ID, so retry/recovery cannot count the same play
  twice.
- The shared Mac Swift source set typechecks successfully. The server typecheck
  also passes after accepting/sanitizing the additive projection fields. No
  server deployment, client package, install or production-data mutation has
  occurred at this milestone.

### 2026-11-30 — Hybrid ranking implementation milestone 2: scoring complete

- The canonical server projection and offline client fallback now use the same
  eligible roster and the same transition formula. The legacy content input is
  still `Play Average × sqrt(min(trackCount, 20) / 20)` under the synchronized
  formula settings.
- Usage raw score is `ln(1 + validSessions) × (0.6 + 0.4 × averageDepth)`.
  The logarithm prevents raw session volume from growing without bound; depth
  distinguishes repeatedly opening a playlist from actually continuing into
  its members.
- Legacy and Usage raw scores are converted to tie-aware percentile scores on
  the same 0–100 scale. Per-playlist confidence is `p = min(1, validSessions /
  8)` and global transition is `G = min(1, totalValidSessions / 24)`. Final
  score is `(1-G) × legacy + G × (0.90 × usage × p + 0.10 × legacy)`.
- Old device projections that do not yet contain Usage fields are accepted as
  zero-session rows. Old canonical server responses are also accepted by the
  new client, using the previous score as the legacy fallback. This allows a
  staged server/client rollout without an empty ranking or crash.
- Cross-device canonical aliases add Mac and iPhone session/depth totals while
  still choosing membership from the more complete roster and retaining the
  existing same-name/fingerprint ambiguity guard.
- Verification passed: server projection/typecheck 8/8; playlist, hybrid and
  native session tests 59/59; focused projection bridge tests 4/4; Mac shared
  Swift typecheck; direct iPhoneOS 18.5 SDK typecheck of the modified native
  source set; and both web and iOS production asset builds. The Xcode scheme
  build could not select a destination because this host reports the iOS 18.5
  platform runtime as unavailable, despite the SDK being present; the direct
  device-SDK compiler gate passed. Existing unrelated client-wide TypeScript
  diagnostics remain unchanged and the production Vite builds pass.
- No Worker deployment, client packaging/install, live ranking write or
  production-data mutation has occurred at this source-complete checkpoint.

### 2026-11-30 — Hybrid ranking implementation milestone 3: faster global transition

- Replaced the per-row-only transition, which could leave an unused legacy
  leader frozen at rank 1, with a roster-wide 24-session transition.
- An unused playlist's legacy influence is now 100% at cold start, 77.5% after
  6 valid sessions anywhere in the eligible roster, 55% after 12, 32.5% after
  18, and 10% after 24. It can therefore fall even when its own score never
  changes.
- Individual playlists still need eight valid sessions for full Usage
  confidence. This prevents one tap/completion from receiving the full Usage
  percentile while allowing the overall ranking to adapt within a practical
  number of listening sessions.
- The client explanation now shows both the selected playlist's confidence and
  the roster-wide transition percentage, so the temporary score remains
  auditable rather than looking like a silent rank change.
- Final verification passed: server typecheck and projection tests 9/9;
  playlist/native-usage client tests 59/59; and both web and iOS production
  asset builds. Client-wide TypeScript still reports the same unrelated
  pre-existing diagnostics outside `src/lib/playlists.ts`; the modified
  ranking module introduces no diagnostic. No Worker deploy, package/install
  or production-data mutation occurred at this milestone.

### 2026-11-30 — App-managed Loved playlist milestone 1: merged heart action

- Added an independent per-playlist `favorite` preference alongside
  `rankExcluded` and `hidden`. It uses the same per-field last-write-wins stamp,
  offline native outbox, idempotent command ID and Mac/iPhone server merge, so
  changing Loved state does not replace either of the other preferences.
- A stored `favorite:false` is authoritative over the old snapshot/bundled
  Loved baseline. This makes Unfavorite durable instead of allowing a stale
  `favourite:true` snapshot to restore the playlist on the next render.
- The old Pebble text action and the new Loved action are one heart-only button.
  On iPhone one tap updates both the synchronized app preference and Pebble's
  native favorite set; Mac/web update the shared app preference.
- Playlist action order is now two rows: `Hide from ranking`, `Go to Top
  playlist`, `Open in Music`; then `Dislike/hide`, `Love/Favorite`. The same
  order is used on Home, the full playlist list and Top playlists.
- Existing native databases migrate the preference-outbox CHECK constraint in
  place while preserving pending commands. Focused server preference tests pass
  11/11, native preference/outbox tests pass 2/2, the three menu variants pass
  their focused order/merge checks, and iOS/web production asset builds pass.
  The live 479 px preview was also inspected and shows the intended 3 + 2 grid
  with a pressed heart for a currently loved playlist.
- Production Worker version `0be9a7d8-0cef-45e2-aaeb-6a99921a5de3` is deployed
  at 100%. The audited dry bundle is 573.67 KiB/gzip 131.33 KiB and its
  generated `index.js` SHA-256 is `67950214e2864d573aaa9b062e5f20b5b31c49a7936a874a106352553601234d`.
  Health and authenticated playlist-settings reads return 200. No synthetic
  preference command was sent, so verification changed no Loved state.
- Signed client packaging/install remains a separate checkpoint.

### 2026-11-30 — Mac Playlist Included context-menu correction

- On Mac, selecting `Playlist Included` no longer dismisses the song context
  menu and opens a full-app-width bottom sheet. The existing anchored context
  menu now replaces its action content in place with the included-playlist
  list, retaining the same 390 px menu geometry and anchor position.
- The replacement view keeps playlist rank, name, path and track count, keeps
  nested playlist menus, and adds a Back action to return to the song menu.
  The iPhone sheet path is unchanged.
- The focused interaction regression passes, the web production build passes,
  and the live Mac full-app preview was exercised from a real song context
  menu through `Playlist Included`; its resulting dialog remained anchored and
  compact. The two unrelated pre-existing assertions in the broader visibility
  file (preview fixture pattern and missing-cover feather expectation) remain
  outside this change.

### 2026-11-30 — Shared Playlist Included menu and client install checkpoint

- Extended the same in-place `Playlist Included` replacement view to iPhone:
  the active song shortcut sheet now swaps its action body for the included-
  playlist list and Back returns to the original actions. It no longer opens
  the separate full-width included-playlist dialog on either native client.
- The focused interaction assertion passes. The only two failures in the
  broader visibility file remain the already-recorded unrelated preview regex
  and obsolete missing-cover feather expectation; both production Vite builds
  completed successfully.
- Signed iPhone 2.0 (260) and universal Mac 2.0 (239) passed deep signature,
  architecture, profile-expiry, archive-integrity and reachable-asset checks.
  iPhone executable/IPA SHA-256 values are `3bedd95460ca…` / `92865df39c78…`;
  Mac executable/ZIP values are `d1875dc8bac9…` / `fa272752b784…`.
- Both packages were installed in place. iPhone retained database UUID
  `A9C64922-D2F9-4CC4-9809-DF12D9A38793`; its coherent pre/post copies pass
  `quick_check`, retain 3,181 tracks, and advanced normally from 17,285 plays /
  17,311 observations to 17,288 / 17,314 after launch sync. Mac pre/post
  `quick_check` passes with counts unchanged at 3,181 tracks, 17,293 plays and
  17,319 observations, and the installed executable exactly matches the
  audited release hash. The previous Mac 238 app is preserved in the Mac 239
  release directory, and both clients were relaunched after verification.

### 2026-11-30 — TR03237 cross-device duplicate audit

- One real iPhone playback of `TR03237` (`While your lips are still red`) was
  materialized twice at the exact same completion second, 17:02:15 Vietnam:
  canonical server play `17299` is the explicit iOS native event and `17300`
  is a Mac `native-library` observation propagated from the Apple Music
  library. Track, artist, album and completion all match; this is not a real
  consecutive replay.
- The existing cross-device guard recognizes library/library pairs by their
  capture timestamp and recovered/library pairs by playback boundaries. It
  does not yet recognize an explicit UUID iOS native event paired with a Mac
  library observation, so this shape passed through as two canonical plays.
- Bonus evaluation then saw two adjacent identical track IDs and correctly
  applied its configured chain-length-2 amount to the bad input: 300
  milli-plays and 81.6 seconds, displayed as `0.3x · +1m`. The intentional
  start award (`0.5x`) belongs to iOS play `17299`; the discovery-streak award
  (`0.2x`) is separately evidenced by the prior-day play. No row or bonus was
  deleted/revoked during this audit.

### 2026-11-30 — TR03237 prevention and consecutive-replay v2 rollout

- Native import now recognizes an exact canonical cross-device pair made of a
  direct iPhone completion plus a Mac `native-library` observation as one
  capture. The guard requires matching track/artist/album identity, different
  devices, completion boundaries within one second, and a library event ID
  whose embedded millisecond timestamp corroborates that completion. Direct
  events never absorb other direct events, and pairs whose completions differ
  by two seconds remain separate.
- Native twin lookup now considers both start and completion windows. This is
  required because the Mac library side reconstructs start from catalog
  duration while the direct iPhone side retains the true playback/intent
  start; those starts may differ even when Apple reports the same completion.
- Consecutive replay v2 applies to plays completed from Unix second
  `1796034057` onward: the first play has no replay bonus, the second adjacent
  play receives 200 milli-plays, and every adjacent play from the third onward
  receives 100 milli-plays. The explicit boundary preserves historical
  awards if later adjacency reconciliation revisits them.
- Focused bonus/native coverage and server typecheck pass: 47/47 checks,
  including iPhone→Mac, Mac→iPhone, completion-distance rejection, the full
  `0 / 0.2 / 0.1 / 0.1` ladder, and historical-boundary preservation.
- Production Worker `d9dea466-6333-4e2d-ba0f-bb892fc0a58a` is live at 100%.
  The audited dry bundle is 574.43 KiB/gzip 131.54 KiB; generated `index.js`
  is 588,216 bytes with SHA-256
  `7097b2e593f40d006d0290adf2a6984390d0b6ab23faa128a39bdd5730dbbf6c`.
  Health, native-version, bonus-settings, schema-2 manifest and usage probes
  returned successfully; usage status is `ok`, and the bounded post-rollout
  error tail stayed empty while all five production probes ran.
- Per user instruction, rollout performed no manual Last.fm sync, play
  reconciliation, existing-row deletion or bonus revocation. The already
  duplicated `17299`/`17300` rows and their old award remain for manual review.

### 2026-11-30 — Consecutive-replay v2 reverted by user decision

- The temporary `0 / 0.2 / 0.1+` ladder above was superseded immediately at
  the user's request. The active and final ladder is again: first play `0`,
  second consecutive play `0.3x`, third `0.2x`, and every play from the fourth
  onward `0.1x`.
- The direct-iPhone plus Mac-cloud-library dedupe remains unchanged. Only the
  reward ladder was reverted; no protection against duplicate native capture
  was removed.
- Focused bonus/native coverage passes 46/46 and server typecheck passes.
  Production Worker `a4fbe768-a82f-431d-a9a4-e2760e54e0f8` is live at 100%.
  The final dry bundle is 574.26 KiB/gzip 131.47 KiB; generated `index.js` is
  588,046 bytes with SHA-256
  `cfc7a82c14efbbd7712bc9affbb50994d2dc14955407366a7f12dff529f17c31`.
  Health, native-version, enabled bonus-settings, schema-2 manifest and usage
  probes all passed; usage status is `ok`.
- No existing play or bonus row was changed, deleted, reconciled or revoked.

### 2026-11-30 — Direct song Play now credits its source playlist

- The audited iPhone playback of `TR03237` at 17:02 did not credit
  `04.3 Sweet Vocal`: the device database contained zero
  `playlist_usage_sessions`, and both post-play Mac/iOS production projections
  still reported `usageSessions = 0`, `usageDepthSum = 0` and
  `confidence = 0` for that playlist. The historical play was not backfilled.
- Root cause was the song shortcut's main Play action. Even inside a playlist,
  it called native `/track-action` as a standalone song; native correctly ended
  any previous playlist session, so only whole-playlist Play/Shuffle and
  `Phát từ đây` could previously create Usage.
- Direct Play now carries the source playlist ID on both its first lookup and
  Apple-catalog fallback. iPhone and Mac native code resolve the selected
  persistent ID, load the live Apple Music playlist, and start Usage only when
  that exact selected item is currently a member. A missing playlist, stale
  ID, catalog-only item, or non-member remains standalone and cannot award the
  wrong playlist.
- Completion behavior is unchanged: the session becomes valid and gains depth
  only after native completion of a member. Queue additions such as Play Next,
  Phát sau and Add Last do not open a playlist session.
- Focused client/native coverage passes 44/44. Web and iOS asset builds pass;
  the four-file iPhone native bridge/store typecheck passes against the iOS SDK
  with its Objective-C safe-playlist bridge; and the universal signed Mac app
  builds successfully. Existing compiler deprecation/unused-value warnings are
  unchanged and outside this fix.
- No server deploy, playback, Last.fm sync, reconciliation, database edit,
  Usage backfill or client installation was performed for this checkpoint.

### 2026-11-30 — Loved playlist card metadata correction

- Home Loved and the full Loved page no longer use the rolling 15-day
  playlist row as their card metric source. That row counted only songs heard
  in the window, which made a 14-song playlist such as `M09 MELODEATH METAL`
  display `1♪`, and exposed its play average (`2.5x`) instead of ranking score.
- Loved cards now use the All-time hybrid ranking row. Their first metadata
  value is the live playlist roster size (`playlist.items.length`), their
  second value is the playlist ranking score in points (`đ`), and the last
  played value remains unchanged. The same presentation is used on Home and
  the full Loved page, with or without generated artwork.
- Focused Loved-card coverage passes 1/1 and the production iOS web bundle
  builds successfully. No playlist roster, ranking input, server state or
  installed client was mutated.

### 2026-11-30 — Ranking badge opacity and client install checkpoint

- Ranking badge backgrounds now use `rgba(8, 9, 13, 0.75)` across song,
  album, playlist, widget-preview and native-art contexts. The sole exception
  is a song row whose real artwork is actively rendered with the soft-focus
  blur treatment; that artwork's adjacent rank badge retains the previous
  `0.5` opacity. Missing/error artwork does not receive the exception.
- Focused CSS regression coverage passes 2/2. Web, iOS asset sync and the
  universal signed Mac build pass; the iOS asset graph has zero missing
  references. Two older unrelated snapshot expectations remain outside this
  narrowly scoped gate.
- Universal Mac 2.0 (240) is installed and running. The packaged executable
  SHA-256 is `ef9d95f449b40d0174d7bf85e34e088d592159f49803cc7af880dc44b6a01806`;
  the release ZIP SHA-256 is
  `fdf03100cf87f0d87ccf4f37277477ecbe19a6fd702b768af99aefe06e043d14`.
  Its pre/post SQLite stores both pass `quick_check` and retain 3,181 tracks,
  17,293 plays, 17,319 observations and one playlist roster. Mac 239 is
  preserved in the release directory as rollback.
- Signed iPhone 2.0 (261) is installed in place on Min Phone without removing
  the app or container. Its executable/IPA SHA-256 values are
  `ea39a03932cf5a7f5d8cd355123b661d8d0c3f8f9c3d52f6b9ba36cd8468c592` and
  `65a12bada262f22cbb5218f17abb1216a2113cea6527e5d270ae78af1dfe45b9`.
  Container database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793` is
  preserved. The pre/post-install database is byte-identical, passes
  `quick_check`, and retains 3,181 tracks, 17,288 plays, 17,314 observations
  and one playlist roster. Automatic launch was denied only because the phone
  was locked; installation itself and the post-install data audit succeeded.
- No playback, Last.fm sync, reconciliation, bonus command, direct database
  edit or container reset was performed.

### 2026-11-30 — Manual native refresh, heat reduction and Pebble removal

- Long-pressing the floating player button on iPhone now runs one explicit
  native MediaPlayer play-count scan, schedules a single settled retry after
  2.5 seconds, flushes the native completion outbox, refreshes server data and
  redraws Recent. Newly completed native rows therefore no longer require an
  app kill/relaunch to become visible.
- The manual scan is song-only and does not traverse playlist occurrences.
  Ordinary foreground refresh is throttled from two seconds to 30 seconds,
  and an unchanged Apple Music library no longer schedules the full playlist
  fingerprint/reconciliation pass on every app switch. This repeated
  foreground work was the strongest current heat source. The copied device
  preference showed the former Pebble keep-alive was already disabled, so
  silent audio was not attributed as the active cause of this specific heat
  report.
- Pebble support is removed from the shipped runtime: the visible sort/action,
  preview JS/CSS assets, bootstrap/settings/playlists/keepalive/watch routes,
  watch telemetry, silent-audio background mode and background local server
  are absent. Existing Pebble favorite/default/exclusion IDs are migrated once
  into the app-owned `statsFavoritePlaylistIDs` store and the legacy keys are
  removed, preserving Loved playlists without retaining Pebble behavior.
- Focused manual-refresh/removal coverage passes 2/2. Web and iOS production
  asset builds, Capacitor sync, the Release iPhone native build, universal Mac
  build, deep signatures and `git diff --check` pass. The final iPhone asset
  graph contains no `pebble-ios.js` or `pebble-ios.css`.
- Signed iPhone 2.0 (263) is installed and running on Min Phone. Container
  database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793` is preserved. Pre/post
  SQLite audits both pass `quick_check` and retain 3,181 tracks, 17,288 plays,
  17,314 observations and one playlist roster. The final executable/IPA
  SHA-256 values are `9576c51e9f85521d1da8032c5bdf4f64539ea195e0c8f170b14f70edffaf251e`
  and `d2a8cd726df987ebe8b1b3e533e6f8670924033fa0b3d2aac60b35c7fc70e055`.
- Universal Mac 2.0 (242) is installed and running. Pre/post SQLite audits both
  pass `quick_check` and retain 3,181 tracks, 17,293 plays, 17,319 observations
  and one playlist roster. Its executable/ZIP SHA-256 values are
  `e7163a24792b9313b3f32b4d254899861a6ea541c15a660e48172cd68fc4bb12`
  and `bc94cd604ec31e4ede96bd44c94b79293bed56cd935e49838ed274d7e5b26182`;
  installed Mac 241 is preserved as rollback.
- No playback, manual Last.fm sync, reconciliation, bonus command, direct
  database edit or container reset was performed during this checkpoint.

### 2026-11-30 — Playlist-session Last played deploy and install

- Playlist `Last played` now comes from the latest valid completed playlist
  usage session. A member song's newer independent play no longer advances the
  playlist timestamp; playlists without a valid usage session retain the old
  member-song fallback. iPhone and Mac export the same session timestamp, and
  the server canonical projection keeps the newest device value.
- Production Worker version `148e6ae8-274e-4b7f-8acd-927fd9565e9b` is live;
  `/health` returns 200. Server typecheck, the 9/9 projection gate, native
  playlist-usage coverage and the focused effective-metric/Recent/cover gates
  pass. No schema migration was required because the timestamp is stored in
  the existing projection JSON.
- Signed iPhone 2.0 (264) is installed and running on Min Phone. The container
  database UUID `A9C64922-D2F9-4CC4-9809-DF12D9A38793` is preserved. Pre/post
  SQLite copies both pass `quick_check` and retain 3,181 tracks, 17,292 plays,
  17,318 observations and one playlist roster. Executable/IPA SHA-256 values
  are `8e3b584cd11338f95470578bb8c8da6828dfbe25762e9ddbdbed7e817bb204f2`
  and `0b06c9f6edde7e58f06cb3ab3492764dafec4ada13a5cfa2b93f0697d3c64a93`.
- Universal Mac 2.0 (243) is installed and running. Its pre-install SQLite
  copy passes `quick_check` with 3,181 tracks, 17,293 plays, 17,319
  observations and one roster. The ordinary first launch consumed the current
  server delta, so the post copy also passes `quick_check` at 17,297 plays and
  17,323 observations with tracks and roster unchanged. Executable/ZIP
  SHA-256 values are `a9dc00b7536b84eaf2f6f9d6e57d41947d1bb219d3104d2c565a016c971e91a6`
  and `27284c017a7d1b8f5b83944ca7619a556d61ad52b26fcc752114252732646b92`;
  installed Mac 242 is preserved as rollback.
- No playback, manual Last.fm sync, reconciliation, bonus command, direct
  database edit or container reset was performed during deployment/install.


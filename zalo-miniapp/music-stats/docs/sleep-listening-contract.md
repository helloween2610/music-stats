# Sleep listening — fixed queue denominator

## Cập nhật 09/12/2026 — source, chưa cài native

Theo yêu cầu mới, phiên nghe ngủ tự tắt/reset sau N lượt hoàn tất được ghi bền, với N là số bài đã chốt lúc bật. Mỗi event chỉ đếm một lần; lượt cuối vẫn giữ sleep context và mức credit cũ. Queue chỉnh sửa không đổi mẫu số; skip không được coi là completion. Tiến độ lưu theo thiết bị, callback phiên cũ không giảm phiên mới. Quy tắc này thay thế yêu cầu cũ giữ bật tới khi tắt tay. Mac/iPhone dùng chung helper; chưa cài lên thiết bị trong thay đổi này.

User decision 2026-12-07: snapshot the full queue count (including current item) on enable and keep it until explicitly disabled. Queue edits, advancement, replacement and repeat never change this session's denominator. Enable is idempotent; disable then enable creates a new session. Empty/unreadable queues cannot enable the mode.

The moon control is below lyrics in Now Playing. Active control displays per-play credit. Formula in integer milli-plays: max(100, round(10/N) * 100), using ordinary nearest rounding (ties upwards). N=3 and N=4 yield 300; N=7 or greater yields 100. N=1 yields 1000.

An observed completion while the mode is active preserves one raw play and gets a separate immutable deduction of 1000-creditMilli. Enabling applies to the current item if it completes after activation; disabling before its completion leaves that completion normal. Existing contextual song weights apply to the remaining credit; monthly inactivity deductions remain separate. A sleep completion cannot generate listening bonuses that would exceed its share.

Native session state is per-device UserDefaults. It survives WebView/native restarts. Direct iPhone completions and observed Mac process completions carry sleepContext through the durable event/outbox, CloudKit and Worker. Sleep mode is not inferred from playlist names or Apple count deltas. From the 2026-12-11 background fix, iOS single-play AP recovery may carry Sleep when its exact persistent ID belongs to the frozen same-device queue and its completion falls in the recorded Sleep interval. Unknown count gaps, unmatched members, legacy sessions lacking a frozen roster and other-device baseline imports remain unclassified. Recognition happens on foreground reconciliation, not continuously while suspended; this is not a guarantee that all background plays can be identified.

Worker stores one immutable settings row sleep-play:v1:<canonical play id>. It joins the original play for score/history; raw count and listening duration stay unchanged. Existing settings snapshot/delta transports it to native mirrors. AP-first/native-first and cross-device matching keep one adjustment. Manual merge transfers it before removing the donor. Migration 0057 invalidates ranking caches and removes the annotation on play deletion so reused IDs cannot inherit it. Ingestion retries repair a raw-insert/annotation-write interruption before acknowledgement.

Song detail includes a separate Nghe ngủ history entry and its frozen queue count, plus the amount in Khoản trừ. No retroactive sleep classification. Turning off the mode affects future completions, not historical deductions. Individual sleep deductions can be revoked from song detail, preserving their original amount and evidence in history. The ranking switch Trừ do nghe ngủ (sleep_enabled_v1, default on) disables/enables deduction effects without changing the per-device active session or its denominator. Re-enabling never restores revoked deductions. Sleep evidence continues to suppress listening bonuses; revocation does not retroactively award bonuses.

## Verification and delivery status

2026-12-07 source/preview implementation only. Server not deployed, migration 0057 not applied remotely, native apps not installed. Existing app builds remain unchanged. Before native release, deploy server + migration, then build/sign/install updated shells through the usual preserved-data workflow.

- Server focused suites: 90 passing before three additional sleep cases; all 9 final sleep cases pass, covering rounding, retries, raw/effective count separation, AP order, Mac completion, repeat plays, deletion/reused ID, immutable denominator, bonus withdrawal and manual merge.
- Compiled isolated native SQLite test: fixed denominator across repeated enable, raw +1 versus ranking +0.3, durable export, disabling preserves history, canonical mirror/ledger does not double subtract.
- Existing compiled native inactivity, bonus mirror and Mac completion tracker checks pass. Two older source-text assertions in native-bonus-local-first and mac-native-completion still expect pre-411 recovery code; those were not modified by this feature.
- Client/server typechecks, web/iOS web production builds, unsigned iOS Release build and macOS Swift typecheck pass. Worker dry-run build passes.
- Browser preview: moon at x457/y323 below lyrics x457/y286; nine-item queue toggles on to 0.1x and back off. No playback command issued.
- Evidence: build/audits/sleep-listening-20261207 and server/build/audits/sleep-listening-20261207.

## Settings and revocation follow-up

2026-12-07: active amount label centered at icon center (x472), lowered 6px. Ranking settings includes Trừ do nghe ngủ. Server/native projections return original versus applied deduction separately so disabled/revoked history remains visible. Sleep revocation uses stable sleep-native:<evidence-event-id>; duplicate transport and off/on retain revocation. Local commands remain pending across offline/reload and ACK-before-delta; missing server sleep evidence is retryable. Same-batch AP/native matching preserves the native evidence event id.

32 server bonus/sleep tests and the expanded compiled native SQLite toggle/revoke test pass; both typechecks and web/iOS web builds pass. Browser verifies centered amount and enabled settings control; did not toggle live ranking settings or revoke live user evidence. Still preview/source only, no server deployment or native install.

## iPhone413 release

2026-12-07 iPhone413 sleep mode installed in place. Worker2712d0c1-d2e9-47bf-a809-adf916f65c2e and additive0057 deployed; live settings confirms sleep enabled. Frozen queue denominator, moon below lyrics with centered amount, ranking sleep switch and per-event revoke included, plus latest shared frontend including >=3-song related playlists.94 server tests/client+server typechecks/iOS web+native Release/deep strict signature pass;267 source hashes unchanged. Identified Stats412 PID5745 stopped before coherent backup. Before/after SQLite quick_check ok, all table hashes unchanged: tracks3209, plays17450, observations17491. UUID A9C64922-D2F9-4CC4-9809-DF12D9A38793 retained;412 rollback retained. First launch transport timed out; retry explicitly denied Locked. Installed, NOT launched/physical listening tested. No playback command, live sleep toggle/revoke or direct userDB edit.

## 2026-12-11 background recovery

New iOS Sleep sessions persist queue member PIDs alongside their fixed denominator. The last32 session records retain manual-stop boundaries and deduplicated completion progress. Reconciliation plans eligible single-counter completions chronologically, excludes existing native overlap, writes Sleep into the same SQLite transaction as the recovered event/outbox, then consumes session progress. SQLite failure consumes nothing; durable event replay repairs a crash between commit and progress persistence. Native callback/outbox preserve the planned context. No extra play is manufactured. Stop preserves already-completed evidence but excludes later completions. The Nth completion retains credit; further completions do not.

Existing pre-fix sessions have no frozen roster: switch Sleep off/on once after upgrading. No automatic backfill or historical edits. Physical screen-off playback acceptance remains pending; compiled fixture tests cover recovery, unrelated member, counter gap, other-device import, manual stop, N limit, retry and transaction failure.

## 2026-12-11 override: auto-off after recovery

After a successful SQLite recovery batch carrying at least one Sleep context, automatically disable that restored active session, even below N completions. Preserve its stop boundary for delayed evidence predating recovery. A failed transaction or a batch without Sleep evidence does not disable the mode. A newer session enabled during reconciliation is never disabled by an older batch. Direct observed completions retain the existing N-completion auto-off rule. Source-only follow-up to installed iPhone480/Mac397.

# Bonus lượt phát — Phase 2 source checkpoint

Status: migration `0039` and corrected Worker `bd81d34d-48f7-4e23-8fb7-d4af84fa3f2c` are deployed in production on 2026-11-28; **clients are not installed, all four rules remain disabled, and no bonus event, command, intent, enable, revoke, or backfill was created by rollout**.

## Frozen product contract

- Values use integer milli-plays (`1000 = 1 lượt`), never floating-point storage.
- Rules are independent: `intentional_start` (+500), `consecutive_replay` (+300/+200/+100), `daily_loyalty` (+100), and `discovery_streak` (+200).
- Disabling a rule stops future awards and excludes its historical events from effective ranking without deleting the audit rows. Re-enabling restores earlier active awards but does not backfill the disabled interval.
- The legacy API field `plays` and legacy `hours` remain raw. Ranking responses add `rawPlays`, `bonusPlays`, `effectivePlays`, `rawDurationMs`, `bonusDurationMs`, and `effectiveDurationMs`; ordering uses the effective values. `bonus*` remains the unrevoked audit total even while its rule is disabled, whereas `effective*` includes only currently enabled rule types. Bonus duration is the immutable award-time snapshot, not a later track-duration lookup.
- A revoke creates a durable tombstone. Replaying, reconciling, deleting, restoring, or receiving the same command from another device cannot regenerate a revoked award.

## Data and sync contract

- Additive migration `0039_bonus_play_events.sql` adds immutable rule epochs, bonus events, trigger links, revocation tombstones, idempotent commands, factual play-start evidence, effective projections, cache revisions, and schema-2 local-sync entities.
- Existing schema-1 clients retain the original tables and can advance their cursor across unsupported bonus changes. Schema 2 adds `bonus_events` and `bonus_rule_settings`.
- Settings and revoke commands carry a stable `commandId`; replay returns the recorded result and a conflicting payload is rejected. Native play acknowledgements identify accepted start intents.
- Evaluation occurs after canonical play insertion/promotion/reconciliation/deletion and bounded metadata correction. Award IDs are deterministic from rule epoch plus stable canonical play/day evidence.

## Source verification

- Server TypeScript typecheck passes.
- Focused server gate passes 62/62, including fixed amounts, disabled-rule audit behavior, award-time duration snapshots, late insertion/reordering, tombstones, duplicate callbacks, Last.fm-to-native promotion, VN 29→30-day boundary, schema-1/schema-2 compatibility, command replay/conflict, cache revisions, stale rank-snapshot replacement, raw/effective route parity, and production-shaped D1 bind-limit coverage for default/scoped song history.
- Ranking projection coverage includes rolling/all-time/period songs, song history ranking, artists, albums, album history, and Overview totals/lists/series. Playlist ranking is client-derived from its member tracks: it now orders and displays explicit effective totals, preserves raw audit fields, and invalidates on raw/bonus/effective play or duration changes. As in the existing product, this is membership-based aggregation; it does not claim that a play originated from every playlist containing that track.
- Client focused gate passes 90/90 plus the web build. The combined native/client integration gate passes 94/94; iOS SDK and Mac Swift typechecks, the web build, and the source diff-check are green. Native schema-2 mirrors, durable intent/command outboxes (including Mac read/ACK), disabled-rule audit parity, effective period/history/Overview reranking, and guarded settings rollback were independently reviewed with no release blocker found.

## Safe rollout order

1. Preserve the reviewed source freeze and its server/client/native gate logs.
2. Inventory production and require `0039` to be the sole pending migration; capture canonical counts, local-sync cursor/checksum, and current Worker ID.
3. Apply the additive migration; verify schema, counts, cursor, checksum, and legacy schema-1 responses are unchanged.
4. Build and deploy the exact reviewed Worker; probe health/auth/local-sync schema 1 and 2 without generating plays or commands.
5. Package/install reviewed clients, prove offline reads and outbox replay, then enable rules only through explicit user settings. No historical backfill is permitted.

Rollback the Worker if probes fail; leave the additive migration and all rules disabled. Revocation and audit data must never be discarded during rollback.

## Phase 3 production evidence

- Migration invariance was proven at cursor 2,329/checksum `b2e2f770…` before ordinary cron traffic: canonical counts and schema-1 output did not change; bonus events/tombstones/commands/epochs were zero and four disabled rule rows existed.
- The first candidate was held after `/history/songs` exposed a 101-bind D1 query and was rolled back. The fix chunks bonus-history track IDs at 90 and checks every modified dynamic builder against the 100-bind ceiling.
- The corrected deterministic bundle is 547,461 bytes/SHA-256 `5923f7ce…`; deployment `9e99b9d9-1bf6-45a2-a21b-043a2058b6aa` serves Worker `bd81d34d…` at 100%.
- Post-deploy schema-1/schema-2, auth, status, history and representative effective projection probes passed. With all rules disabled, every checked effective value equals raw and bonus is zero. No synthetic event or command was used.
- Client artifacts remain held until their refreshed manifests and independent byte review complete; this server checkpoint is not client-install acceptance.

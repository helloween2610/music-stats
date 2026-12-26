import type { Env } from "./index";
import { vnToday } from "./charts";

export type IntegrityWindow = "30" | "90" | "all";

function addDays(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86400000).toISOString().slice(0, 10);
}

/**
 * Read-only Data Integrity report (F28).
 * Never mutates plays, bonus_events, tracks, aliases, or sync_state.
 */
export async function integrityReport(env: Env, window: IntegrityWindow) {
  const asOf = vnToday();
  const from = window === "30" ? addDays(asOf, -29) : window === "90" ? addDays(asOf, -89) : env.LASTFM_FROM;

  const [
    playsRes,
    bonusRes,
    syncRes,
    baselineRes,
    aliasConflictRes,
    invariantsRes,
  ] = await env.DB.batch<any>([
    env.DB.prepare(
      `WITH canonical AS (
         SELECT p.*
         FROM plays p
         WHERE p.play_date BETWEEN ?1 AND ?2
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                 AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
             ) AND NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native'
                 AND lower(trim(n.artist)) = lower(trim(p.artist))
                 AND lower(trim(n.title)) = lower(trim(p.title))
                 AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                     AND COALESCE(p.lastfm_uts, p.played_at) + 180
             )
           ))
       )
       SELECT p.id, p.source, p.played_at, p.completed_at, p.play_date, p.hour, p.minute,
              p.title, p.artist, p.track_id, p.native_event_id, p.apple_music_event_id,
              p.native_device, p.lastfm_uts, p.reconciliation_reviewed_at,
              t.title AS track_title, COALESCE(t.album_artist, t.artist) AS track_artist
       FROM canonical p
       LEFT JOIN tracks t ON t.id = p.track_id
       ORDER BY p.play_date DESC, COALESCE(p.played_at, p.completed_at, 0) DESC, p.id DESC
       LIMIT 10000`,
    ).bind(from, asOf),
    env.DB.prepare(
      `SELECT rule_type, track_id, award_local_date, award_completed_at, evidence_json
       FROM bonus_events
       WHERE award_local_date BETWEEN ?1 AND ?2 AND revoked_at IS NULL
         AND rule_type IN ('intentional_start', 'sleep')`,
    ).bind(from, asOf),
    env.DB.prepare(
      `SELECT key, value, updated_at FROM sync_state
       WHERE key IN ('last_sync', 'last_library_sync', 'play_reconciliation_started_at', 'lastfm_last_sync')`,
    ),
    env.DB.prepare(
      `SELECT COALESCE(SUM(plays_to_12_2024), 0) AS baseline_total,
              (SELECT COUNT(*) FROM plays WHERE play_date IS NULL OR play_date = '') AS undated_plays
       FROM tracks`,
    ),
    env.DB.prepare(
      `SELECT a.key_artist, a.key_title, a.track_id, a.origin
       FROM aliases a
       LEFT JOIN tracks t ON t.id = a.track_id
       WHERE t.id IS NULL
       LIMIT 100`,
    ),
    env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM (
            SELECT native_event_id FROM plays WHERE native_event_id IS NOT NULL GROUP BY native_event_id HAVING COUNT(*) > 1
          )) +
         (SELECT COUNT(*) FROM (
            SELECT apple_music_event_id FROM plays WHERE apple_music_event_id IS NOT NULL GROUP BY apple_music_event_id HAVING COUNT(*) > 1
          )) AS duplicate_source_events,
         (SELECT COUNT(*) FROM (
            SELECT rule_type, award_key FROM bonus_events WHERE revoked_at IS NULL GROUP BY rule_type, award_key HAVING COUNT(*) > 1
          )) AS bonus_slot_duplicates,
         (SELECT COUNT(*) FROM bonus_events b
            WHERE b.revoked_at IS NULL
              AND EXISTS (
                SELECT 1 FROM bonus_award_tombstones t
                WHERE t.event_id = b.event_id OR (t.rule_type = b.rule_type AND t.award_key = b.award_key)
              )
          ) AS revoked_reawarded,
         (SELECT COUNT(*) FROM bonus_events b
            WHERE b.revoked_at IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM bonus_event_triggers tr
                WHERE tr.bonus_event_id = b.event_id AND tr.play_id IS NOT NULL
              )
          ) AS orphan_active_bonus,
         (SELECT COUNT(*) FROM track_ranking_snapshot WHERE ranking_plays < 0 OR ranking_duration_ms < 0) AS negative_ranking,
         (SELECT COUNT(*) FROM track_ranking_snapshot
            WHERE effective_plays > 0 AND inactivity_plays > (effective_plays * 0.10 + 0.002)
          ) AS inactivity_over_cap`,
    ),
  ]);

  const inv = invariantsRes.results?.[0] ?? {};
  const invariants = {
    duplicateSourceEvents: Number(inv.duplicate_source_events ?? 0),
    bonusSlotDuplicates: Number(inv.bonus_slot_duplicates ?? 0),
    revokedReawarded: Number(inv.revoked_reawarded ?? 0),
    orphanActiveBonus: Number(inv.orphan_active_bonus ?? 0),
    negativeRanking: Number(inv.negative_ranking ?? 0),
    inactivityOverCap: Number(inv.inactivity_over_cap ?? 0),
  };

  const reconciliationCutoff = Number(
    (syncRes.results || []).find((r: any) => r.key === "play_reconciliation_started_at")?.value || 0,
  );
  const lastSyncRow = (syncRes.results || [])
    .filter((r: any) => r.updated_at)
    .sort((a: any, b: any) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];

  return {
    schemaVersion: 2,
    computedAt: new Date().toISOString(),
    window,
    range: { from, to: asOf },
    lastSyncAt: lastSyncRow?.updated_at ?? null,
    reconciliationCutoff,
    baselineTotal: Number(baselineRes.results?.[0]?.baseline_total ?? 0),
    undatedPlays: Number(baselineRes.results?.[0]?.undated_plays ?? 0),
    invariants,
    plays: playsRes.results || [],
    bonusEvidence: bonusRes.results || [],
    danglingAliases: aliasConflictRes.results || [],
  };
}

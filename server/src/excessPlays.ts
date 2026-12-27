import type { Env } from "./index";
import { listSongMerges } from "./songMerges";
import { evaluateBonusForPlayIds } from "./bonusPlays";
import { invalidateHistoricalMonthsFrom } from "./history";

export interface ExcessPlayRow {
  trackId: string;
  direction: "higher" | "lower";
  title: string;
  artist: string;
  album: string;
  base24: number;
  playsSince: number;
  appRaw: number;
  applePlays: number;
  diff: number;
  countSyncRows: number;
  lastPlayDate: string | null;
}

const IGNORED_SETTING_KEY = "excess_plays_ignored_track_ids";
const BASELINE_OFFSETS_KEY = "excess_plays_baseline_offsets";
const MIN_DISCREPANCY_AGE_DAYS = 3;

function vnCutoffDate(daysAgo: number): string {
  const vnMs = Date.now() + 7 * 3600 * 1000 - daysAgo * 86400 * 1000;
  return new Date(vnMs).toISOString().slice(0, 10);
}

async function loadIgnoredTrackIds(db: D1Database): Promise<Set<string>> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = ?1")
    .bind(IGNORED_SETTING_KEY)
    .first<{ value: string | null }>();
  if (!row?.value) return new Set();
  try {
    const parsed = JSON.parse(row.value);
    if (Array.isArray(parsed)) {
      return new Set(parsed.map((v) => String(v || "").trim()).filter(Boolean));
    }
  } catch {}
  return new Set();
}

async function loadBaselineOffsets(db: D1Database): Promise<Record<string, number>> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = ?1")
    .bind(BASELINE_OFFSETS_KEY)
    .first<{ value: string | null }>();
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(row.value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        const n = Number(v);
        if (k && Number.isFinite(n) && n > 0) out[k] = Math.trunc(n);
      }
      return out;
    }
  } catch {}
  return {};
}

export async function snapshotExcessPlaysBaseline(
  env: Pick<Env, "DB" | "LASTFM_FROM">,
): Promise<{ ok: true; baselinedCount: number; totalOffset: number }> {
  const rows = await listExcessPlaysRaw(env);
  const existing = await loadBaselineOffsets(env.DB);
  const next: Record<string, number> = { ...existing };
  for (const r of rows) {
    if (r.diff > 0) {
      next[r.trackId] = Math.max(next[r.trackId] || 0, r.diff);
    }
  }
  await env.DB.prepare(
    `INSERT INTO settings(key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
    .bind(BASELINE_OFFSETS_KEY, JSON.stringify(next))
    .run();
  const values = Object.values(next);
  return {
    ok: true,
    baselinedCount: values.length,
    totalOffset: values.reduce((a, b) => a + b, 0),
  };
}

export async function setExcessPlayIgnored(
  env: Pick<Env, "DB">,
  input: { trackId?: unknown; ignored?: unknown },
): Promise<{ error: string } | { ok: true; trackId: string; ignored: boolean; ignoredCount: number }> {
  const trackId = typeof input.trackId === "string" ? input.trackId.trim() : "";
  if (!trackId) return { error: "track_id_required" };
  const ignored = input.ignored !== false;
  const set = await loadIgnoredTrackIds(env.DB);
  if (ignored) set.add(trackId);
  else set.delete(trackId);
  const next = [...set].sort();
  await env.DB.prepare(
    `INSERT INTO settings(key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
    .bind(IGNORED_SETTING_KEY, JSON.stringify(next))
    .run();
  return { ok: true, trackId, ignored, ignoredCount: next.length };
}

async function listExcessPlaysRaw(env: Pick<Env, "DB" | "LASTFM_FROM">, cutoffDate?: string): Promise<ExcessPlayRow[]> {
  const [merges, ignoredIds] = await Promise.all([
    listSongMerges(env.DB),
    loadIgnoredTrackIds(env.DB),
  ]);
  const mergedIds = new Set<string>();
  for (const m of merges) {
    if (m.sourceId) mergedIds.add(m.sourceId);
    if (m.targetId) mergedIds.add(m.targetId);
  }

  const maxDate = cutoffDate ?? "9999-12-31";
  const sql = `
    WITH p_since AS (
      SELECT p.track_id,
             COUNT(*) AS plays_since,
             SUM(CASE WHEN p.native_event_id LIKE 'apple-music:count:%' THEN 1 ELSE 0 END) AS count_sync_rows,
             MAX(p.play_date) AS last_play_date
      FROM plays p
      JOIN tracks t2 ON t2.id = p.track_id
      WHERE p.track_id IS NOT NULL
        AND p.play_date >= ?1
        AND p.play_date <= ?2
        AND (
          t2.date_added IS NULL
          OR (
            p.played_at IS NOT NULL
            AND p.played_at >= CAST(strftime('%s', replace(t2.date_added, 'T', ' '), '-7 hours') AS INTEGER)
          )
          OR (
            p.played_at IS NULL
            AND p.play_date >= substr(t2.date_added, 1, 10)
          )
        )
      GROUP BY p.track_id
    )
    SELECT t.id AS trackId,
           t.title AS title,
           COALESCE(t.album_artist, t.artist) AS artist,
           COALESCE(t.album, '') AS album,
           COALESCE(t.plays_to_12_2024, 0) AS base24,
           COALESCE(p.plays_since, 0) AS playsSince,
           COALESCE(t.plays_to_12_2024, 0) + COALESCE(p.plays_since, 0) AS appRaw,
           COALESCE(t.apple_plays, 0) AS applePlays,
           COALESCE(p.plays_since, 0) - COALESCE(t.apple_plays, 0) AS diff,
           COALESCE(p.count_sync_rows, 0) AS countSyncRows,
           p.last_play_date AS lastPlayDate
    FROM tracks t
    LEFT JOIN p_since p ON p.track_id = t.id
    WHERE t.in_library = 1
      AND LOWER(COALESCE(t.title, '')) NOT LIKE '%archive%'
      AND LOWER(COALESCE(t.album, '')) NOT LIKE '%archive%'
      AND LOWER(COALESCE(t.comments, '')) NOT LIKE '%archive%'
      AND COALESCE(p.plays_since, 0) > COALESCE(t.apple_plays, 0)
    ORDER BY diff DESC, p.last_play_date DESC, t.title ASC
  `;

  const res = await env.DB.prepare(sql).bind(env.LASTFM_FROM, maxDate).all<ExcessPlayRow>();
  return (res.results ?? [])
    .filter((row) => !mergedIds.has(row.trackId) && !ignoredIds.has(row.trackId))
    .map((row) => ({
      trackId: String(row.trackId),
      direction: "higher" as const,
      title: String(row.title ?? ""),
      artist: String(row.artist ?? ""),
      album: String(row.album ?? ""),
      base24: Number(row.base24 ?? 0),
      playsSince: Number(row.playsSince ?? 0),
      appRaw: Number(row.appRaw ?? 0),
      applePlays: Number(row.applePlays ?? 0),
      diff: Number(row.diff ?? 0),
      countSyncRows: Number(row.countSyncRows ?? 0),
      lastPlayDate: row.lastPlayDate ? String(row.lastPlayDate) : null,
    }));
}

async function listDeficitPlaysRaw(
  env: Pick<Env, "DB" | "LASTFM_FROM">,
  mergedIds: Set<string>,
  ignoredIds: Set<string>,
  cutoffDate: string,
): Promise<ExcessPlayRow[]> {
  const sql = `
    WITH p_since AS (
      SELECT track_id,
             COUNT(*) AS plays_since,
             MAX(play_date) AS last_play_date
      FROM plays
      WHERE track_id IS NOT NULL AND play_date >= ?1
      GROUP BY track_id
    )
    SELECT t.id AS trackId,
           t.title AS title,
           COALESCE(t.album_artist, t.artist) AS artist,
           COALESCE(t.album, '') AS album,
           COALESCE(t.plays_to_12_2024, 0) AS base24,
           COALESCE(p.plays_since, 0) AS playsSince,
           COALESCE(t.plays_to_12_2024, 0) + COALESCE(p.plays_since, 0) AS appRaw,
           COALESCE(t.apple_plays, 0) AS applePlays,
           COALESCE(t.apple_plays, 0) - (COALESCE(t.plays_to_12_2024, 0) + COALESCE(p.plays_since, 0)) AS diff,
           0 AS countSyncRows,
           COALESCE(p.last_play_date, substr(t.last_played, 1, 10)) AS lastPlayDate
    FROM tracks t
    LEFT JOIN p_since p ON p.track_id = t.id
    WHERE t.in_library = 1
      AND LOWER(COALESCE(t.title, '')) NOT LIKE '%archive%'
      AND LOWER(COALESCE(t.album, '')) NOT LIKE '%archive%'
      AND LOWER(COALESCE(t.comments, '')) NOT LIKE '%archive%'
      AND COALESCE(t.apple_plays, 0) > (COALESCE(t.plays_to_12_2024, 0) + COALESCE(p.plays_since, 0))
      AND COALESCE(p.last_play_date, substr(t.last_played, 1, 10), '0000-00-00') <= ?2
    ORDER BY diff DESC, t.last_played DESC, t.title ASC
  `;
  const res = await env.DB.prepare(sql).bind(env.LASTFM_FROM, cutoffDate).all<ExcessPlayRow>();
  return (res.results ?? [])
    .filter((row) => !mergedIds.has(row.trackId) && !ignoredIds.has(row.trackId))
    .map((row) => ({
      trackId: String(row.trackId),
      direction: "lower" as const,
      title: String(row.title ?? ""),
      artist: String(row.artist ?? ""),
      album: String(row.album ?? ""),
      base24: Number(row.base24 ?? 0),
      playsSince: Number(row.playsSince ?? 0),
      appRaw: Number(row.appRaw ?? 0),
      applePlays: Number(row.applePlays ?? 0),
      diff: Number(row.diff ?? 0),
      countSyncRows: 0,
      lastPlayDate: row.lastPlayDate ? String(row.lastPlayDate) : null,
    }));
}

export async function listExcessPlays(env: Pick<Env, "DB" | "LASTFM_FROM">): Promise<ExcessPlayRow[]> {
  const cutoffDate = vnCutoffDate(MIN_DISCREPANCY_AGE_DAYS);
  const [merges, ignoredIds, offsets, higherRaw] = await Promise.all([
    listSongMerges(env.DB),
    loadIgnoredTrackIds(env.DB),
    loadBaselineOffsets(env.DB),
    listExcessPlaysRaw(env, cutoffDate),
  ]);
  const mergedIds = new Set<string>();
  for (const m of merges) {
    if (m.sourceId) mergedIds.add(m.sourceId);
    if (m.targetId) mergedIds.add(m.targetId);
  }
  const lowerRows = await listDeficitPlaysRaw(env, mergedIds, ignoredIds, cutoffDate);
  const higherRows = higherRaw
    .map((row) => {
      const offset = offsets[row.trackId] ?? 0;
      return {
        ...row,
        diff: row.diff - offset,
      };
    })
    .filter((row) => row.diff > 0);

  return [...higherRows, ...lowerRows].sort(
    (a, b) => b.diff - a.diff || (b.lastPlayDate || "").localeCompare(a.lastPlayDate || "") || a.title.localeCompare(b.title),
  );
}

export async function addDeficitPlays(
  env: Env,
  input: { trackId?: unknown; amount?: unknown },
): Promise<
  | { error: string }
  | {
      ok: true;
      trackId: string;
      added: number;
      appRawAfter: number;
      applePlays: number;
      diffAfter: number;
    }
> {
  const trackId = typeof input.trackId === "string" ? input.trackId.trim() : "";
  const requested = Number(input.amount);
  if (!trackId) return { error: "track_id_required" };
  if (!Number.isInteger(requested) || requested < 1) return { error: "invalid_amount" };

  const merges = await listSongMerges(env.DB);
  if (merges.some((m) => m.sourceId === trackId || m.targetId === trackId)) {
    return { error: "merged_track_excluded" };
  }

  const track = await env.DB.prepare(
    `SELECT t.id, t.in_library, t.title, t.album, t.comments,
            COALESCE(t.plays_to_12_2024, 0) AS base24, COALESCE(t.apple_plays, 0) AS apple_plays,
            (SELECT COUNT(*) FROM plays p WHERE p.track_id = t.id AND p.play_date >= ?2) AS plays_since
     FROM tracks t WHERE t.id = ?1`,
  )
    .bind(trackId, env.LASTFM_FROM)
    .first<{
      id: string;
      in_library: number;
      title: string | null;
      album: string | null;
      comments: string | null;
      base24: number;
      apple_plays: number;
      plays_since: number;
    }>();

  if (!track) return { error: "track_not_found" };
  if (Number(track.in_library) !== 1) return { error: "track_not_in_library" };
  const isArchive = [track.title, track.album, track.comments].some((v) =>
    String(v ?? "").toLowerCase().includes("archive"),
  );
  if (isArchive) return { error: "archive_track_excluded" };

  const base24 = Number(track.base24 ?? 0);
  const playsSince = Number(track.plays_since ?? 0);
  const applePlays = Number(track.apple_plays ?? 0);
  const appRaw = base24 + playsSince;
  const maxAddable = Math.max(0, applePlays - appRaw);

  if (maxAddable <= 0) return { error: "no_deficit_plays" };
  if (requested > maxAddable) return { error: "amount_exceeds_diff" };

  await env.DB.prepare(
    `UPDATE tracks
     SET plays_to_12_2024 = COALESCE(plays_to_12_2024, 0) + ?1,
         updated_at = datetime('now')
     WHERE id = ?2`,
  )
    .bind(requested, trackId)
    .run();

  await invalidateHistoricalMonthsFrom(env.DB, env.LASTFM_FROM);

  const appRawAfter = appRaw + requested;
  return {
    ok: true,
    trackId,
    added: requested,
    appRawAfter,
    applePlays,
    diffAfter: Math.max(0, applePlays - appRawAfter),
  };
}

interface PlayCandidate {
  id: number;
  played_at: number;
  completed_at: number | null;
  play_date: string;
  source: string;
  native_event_id: string | null;
  apple_music_event_id: string | null;
}

export async function reduceExcessPlays(
  env: Env,
  input: { trackId?: unknown; amount?: unknown },
): Promise<
  | { error: string }
  | {
      ok: true;
      trackId: string;
      reduced: number;
      deletedPlays: number;
      reducedBaseline: number;
      appRawAfter: number;
      applePlays: number;
      diffAfter: number;
    }
> {
  const trackId = typeof input.trackId === "string" ? input.trackId.trim() : "";
  const requested = Number(input.amount);
  if (!trackId) return { error: "track_id_required" };
  if (!Number.isInteger(requested) || requested < 1) return { error: "invalid_amount" };

  const merges = await listSongMerges(env.DB);
  if (merges.some((m) => m.sourceId === trackId || m.targetId === trackId)) {
    return { error: "merged_track_excluded" };
  }

  const track = await env.DB.prepare(
    `SELECT t.id, t.in_library, t.title, t.album, t.comments, t.date_added,
            COALESCE(t.plays_to_12_2024, 0) AS base24, COALESCE(t.apple_plays, 0) AS apple_plays,
            (SELECT COUNT(*) FROM plays p
             WHERE p.track_id = t.id
               AND p.play_date >= ?2
               AND (
                 t.date_added IS NULL
                 OR (
                   p.played_at IS NOT NULL
                   AND p.played_at >= CAST(strftime('%s', replace(t.date_added, 'T', ' '), '-7 hours') AS INTEGER)
                 )
                 OR (
                   p.played_at IS NULL
                   AND p.play_date >= substr(t.date_added, 1, 10)
                 )
               )) AS plays_since
     FROM tracks t WHERE t.id = ?1`,
  )
    .bind(trackId, env.LASTFM_FROM)
    .first<{
      id: string;
      in_library: number;
      title: string | null;
      album: string | null;
      comments: string | null;
      date_added: string | null;
      base24: number;
      apple_plays: number;
      plays_since: number;
    }>();

  if (!track) return { error: "track_not_found" };
  if (Number(track.in_library) !== 1) return { error: "track_not_in_library" };
  const isArchive = [track.title, track.album, track.comments].some((v) =>
    String(v ?? "").toLowerCase().includes("archive"),
  );
  if (isArchive) return { error: "archive_track_excluded" };

  const offsets = await loadBaselineOffsets(env.DB);
  const baselineOffset = offsets[trackId] ?? 0;
  const base24 = Number(track.base24 ?? 0);
  const playsSince = Number(track.plays_since ?? 0);
  const applePlays = Number(track.apple_plays ?? 0);
  const appRaw = base24 + playsSince;
  const maxReducible = Math.max(0, playsSince - applePlays - baselineOffset);

  if (maxReducible <= 0) return { error: "no_excess_plays" };
  if (requested > maxReducible) return { error: "amount_exceeds_diff" };

  let remaining = requested;
  const toDelete: PlayCandidate[] = [];

  // 1. Delete synthetic apple-music:count:* rows first (most recent first, on/after date_added)
  const dateAddedClause = `AND (
    ?4 IS NULL
    OR (played_at IS NOT NULL AND played_at >= CAST(strftime('%s', replace(?4, 'T', ' '), '-7 hours') AS INTEGER))
    OR (played_at IS NULL AND play_date >= substr(?4, 1, 10))
  )`;
  if (remaining > 0 && playsSince > 0) {
    const countRows = (
      await env.DB.prepare(
        `SELECT id, played_at, completed_at, play_date, source, native_event_id, apple_music_event_id
         FROM plays
         WHERE track_id = ?1 AND play_date >= ?2 AND native_event_id LIKE 'apple-music:count:%'
           ${dateAddedClause}
         ORDER BY COALESCE(completed_at, played_at, 0) DESC, id DESC
         LIMIT ?3`,
      )
        .bind(trackId, env.LASTFM_FROM, remaining, track.date_added)
        .all<PlayCandidate>()
    ).results ?? [];
    for (const r of countRows) {
      toDelete.push(r);
      remaining -= 1;
    }
  }

  // 2. Delete remaining logged plays (oldest since MAX(LASTFM_FROM, date_added) first; never touch pre-2025 baseline or pre-library plays)
  const reducedBaseline = 0;
  if (remaining > 0) {
    const alreadyIds = new Set(toDelete.map((r) => r.id));
    const loggedRows = (
      await env.DB.prepare(
        `SELECT id, played_at, completed_at, play_date, source, native_event_id, apple_music_event_id
         FROM plays
         WHERE track_id = ?1 AND play_date >= ?2 AND source IN ('native', 'lastfm')
           AND (native_event_id IS NULL OR native_event_id NOT LIKE 'apple-music:count:%')
           ${dateAddedClause}
         ORDER BY COALESCE(completed_at, played_at, 0) ASC, id ASC
         LIMIT ?3`,
      )
        .bind(trackId, env.LASTFM_FROM, remaining, track.date_added)
        .all<PlayCandidate>()
    ).results ?? [];
    for (const r of loggedRows) {
      if (!alreadyIds.has(r.id) && remaining > 0) {
        toDelete.push(r);
        remaining -= 1;
      }
    }
  }

  const actualReduced = toDelete.length + reducedBaseline;
  if (actualReduced === 0) return { error: "nothing_to_reduce" };

  // Collect at most 4 immediate neighboring plays of this track for bonus re-evaluation
  const deletedIdSet = new Set(toDelete.map((r) => r.id));
  const nextRowIds = new Set<number>();
  const earliestDeleted = toDelete[0];
  if (earliestDeleted) {
    const next = (
      await env.DB.prepare(
        `SELECT id FROM plays WHERE track_id = ?1 AND
         (COALESCE(completed_at, played_at) > ?2 OR (COALESCE(completed_at, played_at) = ?2 AND id > ?3))
         ORDER BY COALESCE(completed_at, played_at), id LIMIT 4`,
      )
        .bind(trackId, earliestDeleted.played_at, earliestDeleted.id)
        .all<{ id: number }>()
    ).results ?? [];
    for (const v of next) {
      const nid = Number(v.id);
      if (!deletedIdSet.has(nid)) nextRowIds.add(nid);
    }
  }

  const stmts: D1PreparedStatement[] = [];
  if (toDelete.length > 0) {
    for (const row of toDelete) {
      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO apple_music_count_deleted(play_key, track_id, at)
           SELECT COALESCE(native_event_id, 'id:' || id || ':' || played_at), track_id, COALESCE(completed_at, played_at)
           FROM plays WHERE id = ?1 AND track_id IS NOT NULL`,
        ).bind(row.id),
      );
    }
    const ids = toDelete.map((r) => r.id);
    const placeholders = ids.map((_, idx) => `?${idx + 1}`).join(",");
    stmts.push(env.DB.prepare(`DELETE FROM plays WHERE id IN (${placeholders})`).bind(...ids));

    const apTombstones = toDelete
      .flatMap((row) => [
        row.apple_music_event_id,
        row.native_event_id?.startsWith("apple-music:") ? row.native_event_id : null,
      ])
      .filter((v): v is string => !!v);
    for (const eventId of apTombstones) {
      stmts.push(
        env.DB.prepare("INSERT OR IGNORE INTO apple_music_deleted_events(event_id) VALUES (?1)").bind(eventId),
      );
    }
  }

  if (reducedBaseline > 0) {
    stmts.push(
      env.DB.prepare(
        `UPDATE tracks
         SET plays_to_12_2024 = MAX(0, COALESCE(plays_to_12_2024, 0) - ?1),
             updated_at = datetime('now')
         WHERE id = ?2`,
      ).bind(reducedBaseline, trackId),
    );
  }

  await env.DB.batch(stmts);

  if (nextRowIds.size > 0) {
    await evaluateBonusForPlayIds(env, [...nextRowIds]).catch((err) => {
      console.warn("excessPlays bonus re-eval skipped:", String(err));
    });
  }

  const earliestDate =
    reducedBaseline > 0
      ? env.LASTFM_FROM
      : toDelete
          .map((r) => r.play_date)
          .filter(Boolean)
          .sort()[0] ?? null;
  if (earliestDate) {
    await invalidateHistoricalMonthsFrom(env.DB, earliestDate);
  }

  const playsSinceAfter = Math.max(0, playsSince - actualReduced);
  const appRawAfter = Math.max(0, appRaw - actualReduced);
  return {
    ok: true,
    trackId,
    reduced: actualReduced,
    deletedPlays: toDelete.length,
    reducedBaseline,
    appRawAfter,
    applePlays,
    diffAfter: Math.max(0, playsSinceAfter - applePlays - baselineOffset),
  };
}

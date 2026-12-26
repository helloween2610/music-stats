// Monthly all-time rank history (Lark "R AT Song data+", 1.3 R AT MM, 1.4 SONG R AT MM).
//
// History up to the last month imported from Lark stays as Lark recorded it: those snapshots show
// the library as it was then (comments, exclusions, durations), which today's data can't replay.
// From the month after, the server takes its own snapshot of the all-time chart (top 300) on the
// first sync after the month ends; like Lark's pasted list, every song gets its own position. Rise = rank in last month's snapshot − rank now (Lark
// "R AT Rise (Realtime)"); its arrow follows Lark's "R AT Rise (Realtime) Group".
import type { Env } from "./index";
import { allTimeSql } from "./alltime";
import { allTimeRankingFormulaSignature, DEFAULT_ALL_TIME_RANKING_FORMULA, getAllTimeRankingSettings } from "./alltimeRankingSettings";
import { songsAt } from "./memos";

const SNAPSHOT_SIZE = 300;
const SOURCE_ORDER = "CASE source WHEN 'r_at_song' THEN 0 WHEN 'computed' THEN 1 ELSE 2 END";

/** "2026-09" ↔ "T09/26" (Lark's month label). */
export const toLabel = (ym: string) => `T${ym.slice(5, 7)}/${ym.slice(2, 4)}`;
export const fromLabel = (label: string) => `20${label.slice(4, 6)}-${label.slice(1, 3)}`;

const monthEnd = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const nextMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
};

// Recompute ranking-only deductions even in months without a play.
function inactivityMonths(asOf:string){
  const result:string[]=[];
  for(let month='2026-07';month<asOf.slice(0,7);month=nextMonth(month))result.push(month);
  return result;
}

/** Take any missing monthly song snapshots up to the month before `today`. Returns months added. */
export async function ensureSnapshots(env: Env, today: string): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT DISTINCT period FROM rank_snapshots WHERE kind = 'song'").all<{ period: string }>();
  if (!results.length) return [];
  const have = new Set(results.map((r) => fromLabel(r.period)));
  const lastClosed = new Date(Date.parse(today.slice(0, 7) + "-01T00:00:00Z") - 86400000).toISOString().slice(0, 7);
  const added: string[] = [];
  for (let ym = nextMonth([...have].sort().at(-1)!); ym <= lastClosed; ym = nextMonth(ym)) {
    if (have.has(ym)) continue;
    await env.DB.prepare(
      `INSERT OR REPLACE INTO rank_snapshots (kind, period, rank, entity_id, label, source)
       SELECT 'song', ?5, ROW_NUMBER() OVER (ORDER BY rank, track_id), track_id, title, 'computed'
       FROM (${allTimeSql("at")} ORDER BY rank LIMIT ?3)`,
    )
      .bind(monthEnd(ym), env.LASTFM_FROM, SNAPSHOT_SIZE, null, toLabel(ym))
      .run();
    added.push(toLabel(ym));
  }
  return added;
}

/** Lark "R AT Rise (Realtime) Group". */
export function riseArrow(rank: number, previous: number | null): string {
  if (previous === null) return rank < 101 ? "^^" : "";
  const rise = previous - rank;
  if (rise > 0 && rank <= 10) return "^^^";
  if (rise > 9) return "^^";
  if (rise > 0) return "^";
  if (rise >= -4) return "-";
  return "v";
}

export interface SongHistoryRow {
  rank: number;
  track_id: string;
  title: string;
  artist: string | null;
  level: number;
  plays: number;
  minutes: number;
  lastPlayedAt: number | null;
  previous: number | null;
  rise: number | null;
  arrow: string;
  lastMonth: { period: string; rise: number | null; arrow: string } | null;
  best: { rank: number; period: string } | null;
  monthsInTop100: number;
  history: { period: string; rank: number }[];
}

export interface ScopedSongHistoryRow {
  track_id: string;
  lastPlayedAt: number | null;
  best: { rank: number; period: string } | null;
  history: { period: string; rank: number }[];
}

type SongRankPoint = { period: string; rank: number };

/**
 * Fill closed listening months that predate the first saved snapshot. Saved/imported snapshots
 * remain authoritative; replay is only a fallback for a month where this song was actually heard.
 */
export async function completeSongRankHistory(
  env: Env,
  trackId: string,
  asOf: string,
  playedMonths: { month: string; plays?: number }[],
  saved: SongRankPoint[],
): Promise<SongRankPoint[]> {
  const byMonth = new Map<string, SongRankPoint>();
  for (const point of saved) {
    const ym = /^T\d{2}\/\d{2}$/.test(point.period) ? fromLabel(point.period) : point.period.slice(0, 7);
    const previous = byMonth.get(ym);
    if (!previous || point.rank < previous.rank) byMonth.set(ym, { period: toLabel(ym), rank: point.rank });
  }

  const currentMonth = asOf.slice(0, 7);
  const missing = [...new Set(playedMonths
    .filter((row) => (row.plays ?? 0) > 0 && /^\d{4}-\d{2}$/.test(row.month))
    .map((row) => row.month)
    .filter((ym) => ym < currentMonth && monthEnd(ym) >= env.LASTFM_FROM && !byMonth.has(ym)))];

  if (missing.length) {
    const replayed = await loadHistoricalMonthRanks(env, missing, [trackId]);
    for (const row of replayed) {
      if (row.rank) byMonth.set(fromLabel(row.period), { period: row.period, rank: row.rank });
    }
  }

  return [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, point]) => point);
}

/** Rank snapshots for the handful of songs visible on a detail screen. */
export async function scopedSongHistory(env: Env, trackIds: string[], months: number, asOf = new Date().toISOString().slice(0, 10)): Promise<{ periods: string[]; rows: ScopedSongHistoryRow[] }> {
  const ids = [...new Set(trackIds.map((id) => id.trim()).filter(Boolean))].slice(0, 80);
  if (!ids.length) return { periods: [], rows: [] };
  const placeholders = ids.map((_, index) => `?${index + 1}`).join(", ");
  const bonusMonths=new Set((await env.DB.prepare(`SELECT DISTINCT substr(award_local_date,1,7) month FROM bonus_events
    WHERE track_id IN (${placeholders}) AND award_local_date<=?${ids.length+1}`).bind(...ids,asOf).all<{month:string}>()).results.map(row=>row.month));
  const { results: saved } = await env.DB.prepare(
    `SELECT entity_id AS track_id, period, MIN(rank) AS rank
     FROM rank_snapshots
     WHERE kind = 'song' AND entity_id IN (${placeholders})
     GROUP BY entity_id, period`,
  ).bind(...ids).all<{ track_id: string; period: string; rank: number }>();

  // Saved snapshots intentionally contain only the Top 300. For visible songs,
  // replay months where the song was actually played so its history can include
  // real ranks below that snapshot boundary.
  const { results: played } = await env.DB.prepare(
    `SELECT track_id,substr(play_date,1,7) month,SUM(play_milli)/1000.0 plays
     FROM effective_plays
     WHERE track_id IN (${placeholders}) AND play_date <= ?${ids.length + 1}
     GROUP BY track_id, month`,
  ).bind(...ids, asOf).all<{ track_id: string; month: string; plays: number }>();
  const { results: lastPlayed } = await env.DB.prepare(
    `WITH play_last AS (
       SELECT track_id,
              MAX(COALESCE(played_at, CAST(strftime('%s', play_date || ' ' || printf('%02d:%02d:00', COALESCE(hour, 0), COALESCE(minute, 0)), '-7 hours') AS INTEGER))) AS lastPlayedAt
       FROM plays
       WHERE track_id IN (${placeholders}) AND play_date <= ?${ids.length + 1}
       GROUP BY track_id
     )
     SELECT t.id AS track_id,
            NULLIF(MAX(
              COALESCE(p.lastPlayedAt, 0),
              COALESCE(CASE
                WHEN t.last_played IS NOT NULL AND substr(t.last_played, 1, 10) <= ?${ids.length + 1}
                THEN CAST(strftime('%s', replace(t.last_played, 'T', ' '), '-7 hours') AS INTEGER)
              END, 0)
            ), 0) AS lastPlayedAt
     FROM tracks t
     LEFT JOIN play_last p ON p.track_id = t.id
     WHERE t.id IN (${placeholders})`,
  ).bind(...ids, asOf).all<{ track_id: string; lastPlayedAt: number | null }>();
  const lastPlayedById = new Map(lastPlayed.map((row) => [row.track_id, row.lastPlayedAt]));
  for(const month of inactivityMonths(asOf))bonusMonths.add(month);
  const savedMonths=new Set(saved.filter(row=>!bonusMonths.has(fromLabel(row.period))).map(row=>`${row.track_id}\u001f${fromLabel(row.period)}`));
  const missingMonths = new Set<string>(inactivityMonths(asOf));
  for (const row of played) {
    if (row.plays > 0 && row.month < asOf.slice(0, 7) && monthEnd(row.month) >= env.LASTFM_FROM && !savedMonths.has(`${row.track_id}\u001f${row.month}`)) {
      missingMonths.add(row.month);
    }
  }
  const replayedRows = await loadHistoricalMonthRanks(env, [...missingMonths], ids);
  const replayed = replayedRows.map((row) => ({ track_id: row.entity_id, period: row.period, rank: row.rank }));
  const results=[...saved.filter(row=>!bonusMonths.has(fromLabel(row.period))),...replayed];
  const allPeriods = [...new Set(results.map((row) => row.period))]
    .sort((a, b) => fromLabel(a).localeCompare(fromLabel(b)));
  const periods = allPeriods.slice(-months);
  const included = new Set(periods);
  const byTrack = new Map<string, { period: string; rank: number }[]>();
  for (const row of results) {
    const points = byTrack.get(row.track_id) ?? [];
    points.push({ period: row.period, rank: row.rank });
    byTrack.set(row.track_id, points);
  }
  for (const points of byTrack.values()) points.sort((a, b) => fromLabel(a.period).localeCompare(fromLabel(b.period)));
  return {
    periods,
    rows: ids.map((track_id) => {
      const points = byTrack.get(track_id) ?? [];
      const best = points.reduce<{ rank: number; period: string } | null>((value, point) =>
        !value || point.rank < value.rank || (point.rank === value.rank && fromLabel(point.period) < fromLabel(value.period)) ? point : value, null);
      return { track_id, lastPlayedAt: lastPlayedById.get(track_id) ?? null, best, history: points.filter((point) => included.has(point.period)) };
    }),
  };
}

/**
 * Invalidate cached recalculated rankings for closed months from `fromDate` (YYYY-MM-DD or YYYY-MM)
 * onward. Passing no date invalidates all cached historical months (e.g. baseline, rank_weight,
 * no_rating, or rule/formula changes). Safe no-op if migration 0065 has not been applied yet.
 */
export async function invalidateHistoricalMonthsFrom(db: D1Database, fromDate?: string | null): Promise<void> {
  try {
    const ym = typeof fromDate === "string" && /^\d{4}-\d{2}/.test(fromDate) ? fromDate.slice(0, 7) : null;
    if (ym) {
      await db.prepare("DELETE FROM historical_month_rank_meta WHERE period >= ?1").bind(ym).run();
    } else {
      await db.prepare("DELETE FROM historical_month_rank_meta").run();
    }
  } catch {
    // Table may not exist in older local test DBs.
  }
}

async function historicalMonthFingerprintBase(env: Env): Promise<string> {
  const [rulesRes, settingsRes, formula] = await Promise.all([
    env.DB.prepare("SELECT rule_type, enabled FROM bonus_rule_settings ORDER BY rule_type").all<{ rule_type: string; enabled: number }>(),
    env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('inactivity_enabled_v1','sleep_enabled_v1')").all<{ key: string; value: string }>(),
    getAllTimeRankingSettings(env.DB),
  ]);
  const ruleSig = (rulesRes.results ?? []).map(r => `${r.rule_type}=${r.enabled}`).join(",");
  const settingsMap = new Map((settingsRes.results ?? []).map(r => [r.key, r.value]));
  const inact = settingsMap.get("inactivity_enabled_v1") ?? "true";
  const sleep = settingsMap.get("sleep_enabled_v1") ?? "true";
  return `hmr-v1|${env.LASTFM_FROM}|r=${ruleSig}|i=${inact}|s=${sleep}|f=${allTimeRankingFormulaSignature(formula)}`;
}

async function loadHistoricalMonthRanks(
  env: Env,
  months: string[],
  focusIds: string[],
): Promise<{ entity_id: string; period: string; rank: number }[]> {
  if (!months.length || !focusIds.length) return [];
  try {
    const baseFp = await historicalMonthFingerprintBase(env);
    const monthsJson = JSON.stringify(months);
    const metaRows = (await env.DB.prepare(
      "SELECT period, fingerprint FROM historical_month_rank_meta WHERE period IN (SELECT value FROM json_each(?1))",
    ).bind(monthsJson).all<{ period: string; fingerprint: string }>()).results ?? [];
    const metaByPeriod = new Map(metaRows.map(r => [r.period, r.fingerprint]));
    const staleMonths = months.filter(ym => metaByPeriod.get(ym) !== `${baseFp}|${ym}`);

    if (staleMonths.length) {
      const baseSql = allTimeSql("at", DEFAULT_ALL_TIME_RANKING_FORMULA);
      const selectIdx = baseSql.lastIndexOf("SELECT ROW_NUMBER()");
      if (selectIdx >= 0) {
        const withClause = baseSql.slice(0, selectIdx);
        const insertSql = `${withClause}
          INSERT INTO historical_month_rank_cache (period, track_id, rank)
          SELECT ?3, id, ROW_NUMBER() OVER (ORDER BY score DESC, rank_ts_log DESC, pc DESC, dur DESC)
          FROM scored WHERE excluded = 0
        `;
        const nowSec = Math.floor(Date.now() / 1000);
        await Promise.all(staleMonths.map(async (ym) => {
          const fp = `${baseFp}|${ym}`;
          await env.DB.batch([
            env.DB.prepare("DELETE FROM historical_month_rank_cache WHERE period = ?1").bind(ym),
            env.DB.prepare(insertSql).bind(monthEnd(ym), env.LASTFM_FROM, ym),
            env.DB.prepare(
              `INSERT OR REPLACE INTO historical_month_rank_meta (period, fingerprint, row_count, rebuilt_at)
               VALUES (?1, ?2, (SELECT COUNT(*) FROM historical_month_rank_cache WHERE period = ?1), ?3)`,
            ).bind(ym, fp, nowSec),
          ]);
        }));
      }
    }

    const focusJson = JSON.stringify(focusIds);
    const rows = (await env.DB.prepare(
      `SELECT period, track_id, rank FROM historical_month_rank_cache
       WHERE period IN (SELECT value FROM json_each(?1))
         AND track_id IN (SELECT value FROM json_each(?2))`,
    ).bind(monthsJson, focusJson).all<{ period: string; track_id: string; rank: number }>()).results ?? [];
    return rows.map(r => ({ entity_id: r.track_id, period: toLabel(r.period), rank: r.rank }));
  } catch {
    const out: { entity_id: string; period: string; rank: number }[] = [];
    await Promise.all(months.map(async (ym) => {
      const byId = new Map((await songsAt(env, monthEnd(ym))).map((row) => [row.track_id, row.rank]));
      for (const track_id of focusIds) {
        const rank = byId.get(track_id);
        if (rank) out.push({ entity_id: track_id, period: toLabel(ym), rank });
      }
    }));
    return out;
  }
}

/** Current all-time top `top`, each with its monthly ranks over the last `months` snapshots. */
export async function songHistory(env: Env, asOf: string, top: number, months: number): Promise<{ periods: string[]; rows: SongHistoryRow[] }> {
  const chart = await songsAt(env, asOf, DEFAULT_ALL_TIME_RANKING_FORMULA);
  const current = top < 0 ? chart : chart.slice(0, top);
  if (!current.length) return { periods: [], rows: [] };
  const currentIds = JSON.stringify(current.map(row => row.track_id));
  const lastPlays = await env.DB.prepare(`SELECT p.track_id,
        MAX(COALESCE(p.played_at, CAST(strftime('%s', p.play_date || ' ' || printf('%02d:%02d:00', COALESCE(p.hour,0), COALESCE(p.minute,0)), '-7 hours') AS INTEGER))) AS lastPlayedAt
      FROM json_each(?1) ids CROSS JOIN plays p ON p.track_id = ids.value
      WHERE p.play_date <= ?2 GROUP BY p.track_id`)
    .bind(currentIds, asOf).all<{ track_id: string; lastPlayedAt: number | null }>();
  const lastPlayedById = new Map(lastPlays.results.map(row => [row.track_id, row.lastPlayedAt]));

  // One JSON binding avoids recomputing source precedence for each batch of tracks.
  const { results: snaps } = await env.DB.prepare(
      `WITH pref AS (SELECT period, MIN(${SOURCE_ORDER}) AS pr FROM rank_snapshots WHERE kind = 'song' GROUP BY period)
       SELECT s.period, s.rank, s.entity_id FROM rank_snapshots s
       JOIN pref ON pref.period = s.period AND pref.pr = ${SOURCE_ORDER.replaceAll("source", "s.source")}
       WHERE s.kind = 'song' AND s.entity_id IN (SELECT value FROM json_each(?1))`,
    ).bind(currentIds).all<{ period: string; rank: number; entity_id: string }>();

  // The visible Top 100 can be recomputed from monthly listening even when a
  // historical snapshot was never saved for that month. Keep this scoped to
  // the visible chart; the broader history rows remain snapshot-backed.
  const focus = current.slice(0, 100);
  const focusIds = focus.map((row) => row.track_id);
  // D1 accepts at most 100 bound variables. Keep the date parameter plus a
  // bounded ID chunk; the default Top 100 must never produce ?101.
  const bonusMonths = new Set<string>();
  for (let start = 0; start < focusIds.length; start += 90) {
    const ids = focusIds.slice(start, start + 90);
    const marks = ids.map((_, index) => `?${index + 1}`).join(",");
    const rows = (await env.DB.prepare(`SELECT DISTINCT substr(award_local_date,1,7) month FROM bonus_events
      WHERE track_id IN (${marks}) AND award_local_date<=?${ids.length + 1}`).bind(...ids, asOf).all<{ month: string }>()).results;
    for (const row of rows) bonusMonths.add(row.month);
  }
  const played: { track_id: string; month: string; plays: number }[] = [];
  for (let start = 0; start < focusIds.length; start += 90) {
    const ids = focusIds.slice(start, start + 90);
    const result = await env.DB.prepare(
      `SELECT track_id,substr(play_date,1,7) month,SUM(play_milli)/1000.0 plays
       FROM effective_plays WHERE track_id IN (${ids.map((_, i) => `?${i + 1}`).join(", ")}) AND play_date <= ?${ids.length + 1}
       GROUP BY track_id, month`,
    ).bind(...ids, asOf).all<{ track_id: string; month: string; plays: number }>();
    played.push(...result.results);
  }
  for(const month of inactivityMonths(asOf))bonusMonths.add(month);
  const savedFocus=new Set(snaps.filter(row=>focusIds.includes(row.entity_id)&&!bonusMonths.has(fromLabel(row.period))).map(row=>`${row.entity_id}\u001f${fromLabel(row.period)}`));
  const missingFocusMonths = new Set<string>(inactivityMonths(asOf));
  for (const row of played) {
    if (row.plays > 0 && row.month < asOf.slice(0, 7) && monthEnd(row.month) >= env.LASTFM_FROM && !savedFocus.has(`${row.track_id}\u001f${row.month}`)) missingFocusMonths.add(row.month);
  }
  if(bonusMonths.size)for(let index=snaps.length-1;index>=0;index--)if(focusIds.includes(snaps[index].entity_id)&&bonusMonths.has(fromLabel(snaps[index].period)))snaps.splice(index,1);
  const asOfYm = asOf.slice(0, 7);
  if (asOf === monthEnd(asOfYm)) {
    const asOfLabel = toLabel(asOfYm);
    for (let index = snaps.length - 1; index >= 0; index--) {
      if (focusIds.includes(snaps[index].entity_id) && snaps[index].period === asOfLabel) snaps.splice(index, 1);
    }
    for (const row of focus) {
      if (row.rank) snaps.push({ entity_id: row.track_id, period: asOfLabel, rank: row.rank });
    }
  }
  const replayedSnaps = await loadHistoricalMonthRanks(env, [...missingFocusMonths], focusIds);
  for (const row of replayedSnaps) snaps.push(row);
  const allPeriods = [...new Set(snaps.map((s) => s.period))].sort((a, b) => fromLabel(a).localeCompare(fromLabel(b)));
  const periods = allPeriods.slice(-months);
  const lastPeriod = allPeriods.at(-1) ?? null;
  const prevPeriod = allPeriods.at(-2) ?? null;
  const byTrack = new Map<string, Map<string, number>>();
  for (const s of snaps) {
    if (!byTrack.has(s.entity_id)) byTrack.set(s.entity_id, new Map());
    const m = byTrack.get(s.entity_id)!;
    m.set(s.period, Math.min(m.get(s.period) ?? Infinity, s.rank));
  }

  const rows = current.map((r) => {
    const h = byTrack.get(r.track_id) ?? new Map<string, number>();
    const previous = lastPeriod ? h.get(lastPeriod) ?? null : null;
    const beforeLast = prevPeriod ? h.get(prevPeriod) ?? null : null;
    let best: SongHistoryRow["best"] = null;
    for (const [period, rank] of h) {
      if (!best || rank < best.rank || (rank === best.rank && fromLabel(period) < fromLabel(best.period))) best = { rank, period };
    }
    return {
      ...r,
      lastPlayedAt: lastPlayedById.get(r.track_id) ?? null,
      previous,
      rise: previous === null ? null : previous - r.rank,
      arrow: riseArrow(r.rank, previous),
      // the last finished month: snapshot before it → its snapshot
      lastMonth: previous === null ? null : {
        period: lastPeriod!,
        rise: beforeLast === null ? null : beforeLast - previous,
        arrow: riseArrow(previous, beforeLast),
      },
      best,
      monthsInTop100: [...h.values()].filter((v) => v <= 100).length,
      history: periods.filter((p) => h.has(p)).map((p) => ({ period: p, rank: h.get(p)! })),
    };
  });
  return { periods, rows };
}

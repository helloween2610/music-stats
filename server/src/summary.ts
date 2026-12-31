// Headline numbers for the "Hôm nay" and "Tổng quan" screens.
//
// Totals follow Lark's AT dashboard:
//   plays   = Apple baseline "Plays to 12/2024" + plays linked to a track since LASTFM_FROM
//   songs   = library tracks with a date added
//   artists = artists whose first track (lowest Track ID) has a date added
//   albums  = albums with ≥ 5 tracks whose first track has a date added
//   genres  = genres whose first track has a date added
// Fixed vs Lark: Lark only counted additions in years present in its calendar table
// ("Date data+", which has no 2026 row), so tracks added this year were left out.
// Week / month / year cards (Lark MUSIC CHARTS): plays, distinct tracks and distinct artists among
// plays linked to a library track; weeks run Monday–Sunday. "vs previous" compares the period so far
// with the whole previous period, as Lark does (Weekly 31 vs 109 → −71.56%). The progress
// comparison uses the same weekday/day-of-month in the previous period.
// Fixed vs Lark: Monthly cards showed 0 after T05/26 (calendar table stopped), and the Yearly Tracks /
// Artists cards were stuck on year 2025 (1,082 / 198) while Yearly Plays showed 2026.
import type { Env } from "./index";
import { sleepCreditSQL } from "./sleepListening";

const addDays = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

function periods(asOf: string) {
  const d = new Date(asOf + "T00:00:00Z");
  const monday = addDays(asOf, -((d.getUTCDay() + 6) % 7));
  const monthStart = asOf.slice(0, 8) + "01";
  const prevMonthStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const prevMonthEnd = addDays(monthStart, -1);
  const monthDayOffset = Number(asOf.slice(8, 10)) - 1;
  const prevMonthProgress = addDays(prevMonthStart, monthDayOffset);
  const year = d.getUTCFullYear();
  return {
    week: { from: monday, to: asOf, prevFrom: addDays(monday, -7), prevTo: addDays(monday, -1), progressPrevTo: addDays(asOf, -7) },
    month: { from: monthStart, to: asOf, prevFrom: prevMonthStart, prevTo: prevMonthEnd, progressPrevTo: prevMonthProgress > prevMonthEnd ? prevMonthEnd : prevMonthProgress },
    year: { from: `${year}-01-01`, to: asOf, prevFrom: `${year - 1}-01-01`, prevTo: `${year - 1}-12-31` },
  };
}

async function peakProgressPlays(env: Env, asOf: string) {
  const d = new Date(asOf + "T00:00:00Z");
  const monday = addDays(asOf, -((d.getUTCDay() + 6) % 7));
  const weekday = (d.getUTCDay() + 6) % 7;
  const monthStart = asOf.slice(0, 8) + "01";
  const dayOfMonth = Number(asOf.slice(8, 10));
  const row = await env.DB.prepare(
    `WITH per_day AS (
       SELECT p.play_date, COUNT(*) AS n FROM plays p
       WHERE p.track_id IS NOT NULL AND p.play_date < ?1 AND (${sleepCreditSQL("p")}) >= 1000
       GROUP BY p.play_date
     ), weekly AS (
       SELECT date(play_date, '-' || ((CAST(strftime('%w', play_date) AS INTEGER) + 6) % 7) || ' days') AS period,
              SUM(n) AS plays
       FROM per_day
       WHERE play_date < ?1 AND ((CAST(strftime('%w', play_date) AS INTEGER) + 6) % 7) <= ?3
       GROUP BY period
     ), monthly AS (
       SELECT substr(play_date, 1, 7) AS period, SUM(n) AS plays
       FROM per_day
       WHERE play_date < ?2 AND CAST(substr(play_date, 9, 2) AS INTEGER) <= ?4
       GROUP BY period
     )
     SELECT (SELECT MAX(plays) FROM weekly) AS week_plays,
            (SELECT MAX(plays) FROM monthly) AS month_plays`,
  ).bind(monday, monthStart, weekday, dayOfMonth)
    .first<{ week_plays: number | null; month_plays: number | null }>();
  return { week: row?.week_plays ?? 0, month: row?.month_plays ?? 0 };
}

async function periodStats(env: Env, p: { from: string; to: string; prevFrom: string; prevTo: string; progressPrevTo?: string }) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS plays, COUNT(DISTINCT p.track_id) AS tracks,
            COUNT(DISTINCT COALESCE(t.album_artist, t.artist)) AS artists,
            COALESCE(SUM(COALESCE(t.duration_s,0)) * 1000, 0) AS rawDurationMs,
            (SELECT COALESCE(SUM(audit_bonus_milli),0)/1000.0 FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?1 AND ?2) AS bonusPlays,
            (SELECT COALESCE(SUM(play_milli),0)/1000.0 FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?1 AND ?2) AS effectivePlays,
            (SELECT COALESCE(SUM(audit_bonus_duration_ms),0) FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?1 AND ?2) AS bonusDurationMs,
            (SELECT COALESCE(SUM(contribution_duration_ms),0) FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?1 AND ?2) AS effectiveDurationMs,
            (SELECT COUNT(*) FROM plays p2 WHERE p2.track_id IS NOT NULL AND p2.play_date BETWEEN ?3 AND ?4 AND (${sleepCreditSQL("p2")}) >= 1000) AS prev_plays,
            (SELECT COALESCE(SUM(audit_bonus_milli),0)/1000.0 FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?3 AND ?4) AS prev_bonus_plays,
            (SELECT COALESCE(SUM(play_milli),0)/1000.0 FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?3 AND ?4) AS prev_effective_plays,
            (SELECT COUNT(*) FROM plays p3 WHERE p3.track_id IS NOT NULL AND p3.play_date BETWEEN ?3 AND ?5 AND (${sleepCreditSQL("p3")}) >= 1000) AS progress_prev_plays,
            (SELECT COALESCE(SUM(audit_bonus_milli),0)/1000.0 FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?3 AND ?5) AS progress_prev_bonus_plays,
            (SELECT COALESCE(SUM(play_milli),0)/1000.0 FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?3 AND ?5) AS progress_prev_effective_plays
     FROM plays p JOIN tracks t ON t.id = p.track_id
     WHERE p.play_date BETWEEN ?1 AND ?2 AND (${sleepCreditSQL("p")}) >= 1000`,
  )
    .bind(p.from, p.to, p.prevFrom, p.prevTo, p.progressPrevTo ?? p.prevTo)
    .first<{ plays: number; tracks: number; artists: number; rawDurationMs: number; bonusPlays: number; effectivePlays: number; bonusDurationMs: number; effectiveDurationMs: number; prev_plays: number; prev_bonus_plays:number; prev_effective_plays:number; progress_prev_plays: number; progress_prev_bonus_plays:number; progress_prev_effective_plays:number }>();
  const r = row!;
  return {
    from: p.from,
    to: p.to,
    plays: r.plays,
    rawPlays: r.plays,
    bonusPlays: r.bonusPlays,
    effectivePlays: r.effectivePlays,
    rawDurationMs: r.rawDurationMs,
    bonusDurationMs: r.bonusDurationMs,
    effectiveDurationMs: r.effectiveDurationMs,
    tracks: r.tracks,
    artists: r.artists,
    previousPlays: r.prev_plays,
    previousRawPlays: r.prev_plays,
    previousBonusPlays: r.prev_bonus_plays,
    previousEffectivePlays: r.prev_effective_plays,
    change: r.prev_plays ? Math.round((r.plays / r.prev_plays - 1) * 10000) / 100 : null,
    effectiveChange: r.prev_effective_plays ? Math.round((r.effectivePlays / r.prev_effective_plays - 1) * 10000) / 100 : null,
    progressPreviousPlays: r.progress_prev_plays,
    progressPreviousRawPlays: r.progress_prev_plays,
    progressPreviousBonusPlays: r.progress_prev_bonus_plays,
    progressPreviousEffectivePlays: r.progress_prev_effective_plays,
    progressChange: r.progress_prev_plays ? Math.round((r.plays / r.progress_prev_plays - 1) * 10000) / 100 : null,
    effectiveProgressChange: r.progress_prev_effective_plays ? Math.round((r.effectivePlays / r.progress_prev_effective_plays - 1) * 10000) / 100 : null,
  };
}

export async function summary(env: Env, asOf: string) {
  const row = await env.DB.prepare(
    `WITH dated AS (SELECT id FROM tracks WHERE date_added IS NOT NULL AND date_added <= ?1 || 'T23:59'),
     first_artist AS (SELECT MIN(id) id FROM tracks WHERE artist_id IS NOT NULL GROUP BY artist_id),
     first_album AS (SELECT MIN(id) id, COUNT(*) items FROM tracks WHERE album_id IS NOT NULL GROUP BY album_id),
     first_genre AS (SELECT MIN(id) id FROM tracks WHERE genre_id IS NOT NULL GROUP BY genre_id),
     raw_log AS (SELECT
       COUNT(*) rawPlays,
       COALESCE(SUM(COALESCE(t.duration_s, 0)) * 1000, 0) rawDurationMs
       FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
       WHERE p.track_id IS NOT NULL AND p.play_date BETWEEN ?2 AND ?1 AND (${sleepCreditSQL("p")}) >= 1000),
     contribution AS (SELECT
       COALESCE(SUM(audit_bonus_milli),0)/1000.0 bonusPlays,
       COALESCE(SUM(play_milli),0)/1000.0 effectivePlays,
       COALESCE(SUM(audit_bonus_duration_ms),0) bonusDurationMs,
       COALESCE(SUM(contribution_duration_ms),0) effectiveDurationMs
       FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?2 AND ?1),
     baseline AS (SELECT COALESCE(SUM(plays_to_12_2024),0) plays,
       COALESCE(SUM(plays_to_12_2024*COALESCE(duration_s,0)*1000),0) durationMs FROM tracks)
     SELECT
       baseline.plays+raw_log.rawPlays AS plays,
       baseline.plays+raw_log.rawPlays AS rawPlays,
       contribution.bonusPlays,
       baseline.plays+contribution.effectivePlays AS effectivePlays,
       baseline.durationMs+raw_log.rawDurationMs AS rawDurationMs,
       contribution.bonusDurationMs,
       baseline.durationMs+contribution.effectiveDurationMs AS effectiveDurationMs,
       (SELECT COUNT(*) FROM dated) AS songs,
       (SELECT COUNT(*) FROM first_artist JOIN dated USING (id)) AS artists,
       (SELECT COUNT(*) FROM first_album JOIN dated USING (id) WHERE items >= 5) AS albums,
       (SELECT COUNT(*) FROM first_genre JOIN dated USING (id)) AS genres
     FROM baseline CROSS JOIN raw_log CROSS JOIN contribution`,
  )
    .bind(asOf, env.LASTFM_FROM)
    .first<Record<string, number>>();
  const per = periods(asOf);
  const [week, month, yearStats, peak] = await Promise.all([
    periodStats(env, per.week),
    periodStats(env, per.month),
    periodStats(env, per.year),
    peakProgressPlays(env, asOf),
  ]);
  return {
    asOf,
    week: { ...week, peakProgressPlays: peak.week },
    month: { ...month, peakProgressPlays: peak.month },
    year: yearStats,
    total: {
      plays: row!.plays, rawPlays: row!.rawPlays, bonusPlays: row!.bonusPlays, effectivePlays: row!.effectivePlays,
      rawDurationMs: row!.rawDurationMs, bonusDurationMs: row!.bonusDurationMs, effectiveDurationMs: row!.effectiveDurationMs,
      songs: row!.songs, artists: row!.artists, albums: row!.albums, genres: row!.genres,
    },
  };
}

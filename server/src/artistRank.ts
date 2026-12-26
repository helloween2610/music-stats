import {artistRankEligibleSql} from './artistRankingSettings';
// Artist charts, matching Lark "2. ARTIST" / "Artist Evolution":
//   at          hours = Σ duration × (Apple baseline + plays since LASTFM_FROM) over the artist's tracks
//   ft0424      hours of every logged play; for No Clear Mind / I Am No Hero only plays that aren't
//               excluded count; artists whose plays are all excluded get no rank (Lark "Artist R AT (fT04/24)*")
//   7d, 1m, 100d plays in the last N days, ties broken by hours
//   week, month hours in the calendar period (week: see the competitor rule in artistSql)
// tracks = songs played in the window (all-time: library songs with any play), shown as "n bài".
// Artist = the track's album artist (Lark groups by "Album Artist"). Ties share a rank.
import type { Env } from "./index";
import { EXCLUDED_PLAY_SQL, PLAY_SEQ_SQL } from "./periodRank";

export type ArtistWindow = "at" | "ft0424" | "7d" | "1m" | "100d" | "week" | "month";

export interface ArtistRow {
  rank: number;
  artist: string;
  plays: number;
  rawPlays: number;
  bonusPlays: number;
  effectivePlays: number;
  hours: number;
  rawDurationMs: number;
  bonusDurationMs: number;
  effectiveDurationMs: number;
  tracks: number;
}

const ROLLING = { "7d": 7, "1m": 30, "100d": 100 } as const;

/** Binds: ?1 = asOf, ?2 = LASTFM_FROM, ?3 = period start (week/month), ?4 = limit. */
export function artistSql(window: ArtistWindow) {
  const who = "COALESCE(t.album_artist, t.artist)";
  const eligible=artistRankEligibleSql(who);
  if (window === "at") {
    return `
      WITH since AS (SELECT track_id, SUM(play_milli) / 1000.0 AS n,
                     SUM(CASE WHEN source<>'bonus' THEN play_milli ELSE 0 END)/1000.0 raw_n,
                     SUM(audit_bonus_milli)/1000.0 bonus_n,
                     SUM(CASE WHEN source<>'bonus' THEN contribution_duration_ms ELSE 0 END) raw_ms,
                     SUM(audit_bonus_duration_ms) bonus_ms,SUM(contribution_duration_ms) effective_ms FROM effective_plays
                     WHERE track_id IS NOT NULL AND play_date >= ?2 AND play_date <= ?1 GROUP BY track_id),
      a AS (SELECT ${who} AS artist,
                   SUM(t.plays_to_12_2024 + COALESCE(s.n, 0)) AS plays,
                   SUM(t.plays_to_12_2024 + COALESCE(s.raw_n,0)) rawPlays,
                   SUM(COALESCE(s.bonus_n,0)) bonusPlays,
                   SUM(COALESCE(t.duration_s,0)*t.plays_to_12_2024*1000+COALESCE(s.effective_ms,0))/3600000.0 effectiveHours,
                   SUM(COALESCE(t.duration_s,0)*t.plays_to_12_2024*1000+COALESCE(s.raw_ms,0))/3600000.0 rawHours,
                   SUM(COALESCE(s.bonus_ms,0))/3600000.0 bonusHours,
                   SUM(t.plays_to_12_2024 + COALESCE(s.n, 0) > 0) AS tracks
            FROM tracks t LEFT JOIN since s ON s.track_id = t.id
            WHERE ${eligible} AND ${who} IS NOT NULL AND ?3 IS NOT NULL GROUP BY 1)
      SELECT RANK() OVER (ORDER BY effectiveHours DESC) AS rank, artist, rawPlays AS plays,rawPlays,bonusPlays,plays effectivePlays,
             ROUND(rawHours,1) AS hours, CAST(rawHours*3600000 AS INTEGER) rawDurationMs,
             CAST(bonusHours*3600000 AS INTEGER) bonusDurationMs,CAST(effectiveHours*3600000 AS INTEGER) effectiveDurationMs,tracks
      FROM a WHERE effectiveHours > 0 AND rawPlays >= 30 ORDER BY rank LIMIT ?4`;
  }
  if (window === "ft0424") {
    // Lark ranks an artist only if at least one of their plays isn't excluded (so TCS / NHAC and
    // Ludovico Einaudi / PIANO drop out); hours still count every play except for the two special artists.
    return `
      WITH x AS (
        SELECT ${who} artist,p.track_id,p.play_milli,p.audit_bonus_milli,p.contribution_duration_ms,p.audit_bonus_duration_ms,p.source,COALESCE(t.duration_s,0) dur,
               COALESCE(${EXCLUDED_PLAY_SQL}, 0) AS excl,
               (${who} LIKE '%No Clear%' OR ${who} LIKE '%I Am No%') AS special
        FROM effective_plays p JOIN tracks t ON t.id = p.track_id
        WHERE ${eligible} AND p.play_date<=?1 AND p.play_milli>0 AND ?2 IS NOT NULL AND ?3 IS NOT NULL),
      a AS (
        SELECT artist, SUM(CASE WHEN special AND excl THEN 0 ELSE play_milli END) / 1000.0 AS plays,
               SUM(CASE WHEN source<>'bonus' AND NOT(special AND excl) THEN play_milli ELSE 0 END)/1000.0 rawPlays,
               SUM(CASE WHEN NOT(special AND excl) THEN audit_bonus_milli ELSE 0 END)/1000.0 bonusPlays,
               SUM(CASE WHEN special AND excl THEN 0 ELSE contribution_duration_ms END)/3600000.0 effectiveHours,
               SUM(CASE WHEN source<>'bonus' AND NOT(special AND excl) THEN contribution_duration_ms ELSE 0 END)/3600000.0 rawHours,
               SUM(CASE WHEN NOT(special AND excl) THEN audit_bonus_duration_ms ELSE 0 END)/3600000.0 bonusHours,
               COUNT(DISTINCT track_id) AS tracks
        FROM x WHERE artist IS NOT NULL GROUP BY artist HAVING SUM(excl = 0) > 0)
      SELECT RANK() OVER (ORDER BY effectiveHours DESC) AS rank, artist,rawPlays AS plays,rawPlays,bonusPlays,plays effectivePlays,
             ROUND(rawHours,1) hours,CAST(rawHours*3600000 AS INTEGER) rawDurationMs,
             CAST(bonusHours*3600000 AS INTEGER) bonusDurationMs,CAST(effectiveHours*3600000 AS INTEGER) effectiveDurationMs,tracks
      FROM a ORDER BY rank LIMIT ?4`;
  }
  if (window === "week") {
    // Lark "Artist R WW*": rank by hours in the week, but an artist only counts as someone ahead
    // when their first play of the week isn't excluded (their hours cell is blank otherwise).
    return `
      WITH x AS (
        SELECT ${who} artist,p.track_id,p.play_milli,p.audit_bonus_milli,p.contribution_duration_ms,p.audit_bonus_duration_ms,p.source,COALESCE(t.duration_s,0) dur,${PLAY_SEQ_SQL} seq,
               COALESCE(${EXCLUDED_PLAY_SQL}, 0) AS excl
        FROM effective_plays p JOIN tracks t ON t.id = p.track_id
        WHERE ${eligible} AND p.play_date BETWEEN ?3 AND ?1 AND p.play_milli>0 AND ?2 IS NOT NULL),
      a AS (SELECT artist,SUM(play_milli)/1000.0 plays,SUM(contribution_duration_ms)/3600000.0 effectiveHours,MIN(seq) first_seq,
                   SUM(CASE WHEN source<>'bonus' THEN play_milli ELSE 0 END)/1000.0 rawPlays,
                   SUM(audit_bonus_milli)/1000.0 bonusPlays,
                   SUM(CASE WHEN source<>'bonus' THEN contribution_duration_ms ELSE 0 END)/3600000.0 rawHours,
                   SUM(audit_bonus_duration_ms)/3600000.0 bonusHours,
                   COUNT(DISTINCT track_id) AS tracks
            FROM x WHERE artist IS NOT NULL GROUP BY artist),
      comp AS (SELECT a.effectiveHours FROM a JOIN x ON x.artist = a.artist AND x.seq = a.first_seq WHERE x.excl = 0)
      SELECT 1 + (SELECT COUNT(*) FROM comp WHERE comp.effectiveHours > a.effectiveHours + 1e-9) AS rank,
             artist,rawPlays AS plays,rawPlays,bonusPlays,plays effectivePlays,ROUND(rawHours,1) hours,
             CAST(rawHours*3600000 AS INTEGER) rawDurationMs,CAST(bonusHours*3600000 AS INTEGER) bonusDurationMs,
             CAST(effectiveHours*3600000 AS INTEGER) effectiveDurationMs,tracks
      FROM a ORDER BY rank,effectiveHours DESC LIMIT ?4`;
  }
  let where: string;
  let order = "effectiveHours DESC";
  if (window in ROLLING) {
    where = `p.play_date BETWEEN date(?1, '-${ROLLING[window as keyof typeof ROLLING]} days') AND ?1`;
    order = "effectivePlays DESC, effectiveHours DESC";
  } else {
    where = "p.play_date BETWEEN ?3 AND ?1";
  }
  return `
    WITH a AS (
      SELECT ${who} AS artist, SUM(p.play_milli) / 1000.0 AS effectivePlays,
             SUM(CASE WHEN p.source<>'bonus' THEN p.play_milli ELSE 0 END)/1000.0 rawPlays,
             SUM(p.audit_bonus_milli)/1000.0 bonusPlays,
             SUM(p.contribution_duration_ms)/3600000.0 effectiveHours,
             SUM(CASE WHEN p.source<>'bonus' THEN p.contribution_duration_ms ELSE 0 END)/3600000.0 rawHours,
             SUM(p.audit_bonus_duration_ms)/3600000.0 bonusHours,
             COUNT(DISTINCT p.track_id) AS tracks
      FROM effective_plays p JOIN tracks t ON t.id = p.track_id
      WHERE ${eligible} AND ${where} AND p.play_milli>0 AND ?2 IS NOT NULL AND ?3 IS NOT NULL
      GROUP BY 1)
    SELECT RANK() OVER (ORDER BY ${order}) AS rank,artist,rawPlays AS plays,rawPlays,bonusPlays,effectivePlays,
           ROUND(rawHours,1) hours,CAST(rawHours*3600000 AS INTEGER) rawDurationMs,
           CAST(bonusHours*3600000 AS INTEGER) bonusDurationMs,CAST(effectiveHours*3600000 AS INTEGER) effectiveDurationMs,tracks
    FROM a WHERE artist IS NOT NULL ORDER BY rank LIMIT ?4`;
}

export async function artistChart(env: Env, window: ArtistWindow, asOf: string, periodFrom: string, limit: number) {
  const { results } = await env.DB.prepare(artistSql(window)).bind(asOf, env.LASTFM_FROM, periodFrom, limit).all<ArtistRow>();
  return results;
}

import {sleepTotalsSQL} from './sleepListening';
// All-time song ranks, matching Lark "1.1 SONG AT" (R AT) and "1.2 SONG AT (fT4-24)" (R AT).
//
// plays:   at     = Apple baseline "Plays to 12/2024" + plays since LASTFM_FROM
//          ft0424 = every logged play (the log starts in April 2024)
// level:   songs under 6 min by plays (lv1 = 1–9, one level per 10 plays up to lv10 = 90–99),
//          songs of 6 min or more by minutes listened (one level per 60 min up to lv10 = 540–599);
//          then lv12 = 100–119 plays / 600–719 min, lv15 = 120–149 / 720–899, lv20 = 150+ / 900+
// Eligibility starts at 3 raw plays; contextual weight only affects level and rank.
// score:   level × 10000 + 1 + number of songs in the same level with fewer weighted minutes
//          (excluded songs still count here, as in Lark)
// rank:    by score; "at" breaks ties by minutes since April 2024; ties share a rank
// exclude: comments "Archive", genre NHAC / PIANO. "Stop rating" remains ranked,
//          but its play count is frozen at stop_rating_at.
// Verified against Lark's exported values: 1.1 3173/3173, 1.2 1231/1231 (scripts/validate_alltime.py).
// Difference: Lark ranked only songs someone had added to 1.1/1.2 by hand; this ranks every library track.
import type { Env } from "./index";
import { inactivityCTEs } from '../../shared/inactivity-ranking';
import { inactivityInputs } from './inactivityRanking';
import { DEFAULT_ALL_TIME_RANKING_FORMULA, getAllTimeRankingSettings, type AllTimeRankingFormula } from "./alltimeRankingSettings";

export type AllTimeMode = "at" | "ft0424";

export function allTimeSql(mode: AllTimeMode, input: AllTimeRankingFormula = DEFAULT_ALL_TIME_RANKING_FORMULA) {
  const formula = input;
  const pc = mode === "at" ? "pc_at" : "pc_log";
  const rawPc = mode === "at" ? "raw_pc_at" : "raw_pc_log";
  const bonusPc = mode === "at" ? "bonus_pc_at" : "bonus_pc_log";
  const tieBreak = ", rank_ts_log DESC, pc DESC, dur DESC";
  return `
    WITH RECURSIVE ${inactivityInputs(mode)},${inactivityCTEs(formula)},${sleepTotalsSQL(mode)}, counts AS (
      SELECT p.track_id, SUM(p.play_milli) / 1000.0 AS pc_log,
             SUM(CASE WHEN p.play_date >= ?2 THEN p.play_milli ELSE 0 END) / 1000.0 AS pc_since
             ,SUM(CASE WHEN p.source<>'bonus' THEN p.play_milli ELSE 0 END) / 1000.0 AS raw_pc_log
             ,SUM(p.audit_bonus_milli) / 1000.0 AS bonus_pc_log
             ,SUM(CASE WHEN p.source<>'bonus' AND p.play_date>=?2 THEN p.play_milli ELSE 0 END) / 1000.0 AS raw_pc_since
             ,SUM(CASE WHEN p.play_date>=?2 THEN p.audit_bonus_milli ELSE 0 END) / 1000.0 AS bonus_pc_since
             ,SUM(CASE WHEN p.source<>'bonus' THEN p.contribution_duration_ms ELSE 0 END) raw_ms_log
             ,SUM(p.audit_bonus_duration_ms) bonus_ms_log,SUM(p.contribution_duration_ms) effective_ms_log
             ,SUM(CASE WHEN p.source<>'bonus' AND p.play_date>=?2 THEN p.contribution_duration_ms ELSE 0 END) raw_ms_since
             ,SUM(CASE WHEN p.play_date>=?2 THEN p.audit_bonus_duration_ms ELSE 0 END) bonus_ms_since
             ,SUM(CASE WHEN p.play_date>=?2 THEN p.contribution_duration_ms ELSE 0 END) effective_ms_since
      FROM effective_plays p JOIN tracks cutoff ON cutoff.id = p.track_id
      WHERE p.track_id IS NOT NULL
        AND p.play_date <= ?1
        AND (cutoff.stop_rating_at IS NULL
          OR p.play_date < substr(cutoff.stop_rating_at, 1, 10)
          OR (p.play_date = substr(cutoff.stop_rating_at, 1, 10)
            AND (p.played_at IS NULL OR p.played_at <= CAST(strftime('%s', replace(cutoff.stop_rating_at, 'T', ' '), '-7 hours') AS INTEGER))))
      GROUP BY p.track_id
    ),
    base AS (
      SELECT t.id, t.title, COALESCE(t.album_artist, t.artist) AS artist,
             -- '' instead of NULL so the exclusion test is never NULL
             COALESCE(t.album_artist, '') AS album_artist, COALESCE(t.album, '') AS album,
             COALESCE(t.comments, '') AS comments, t.no_rating, COALESCE(t.genre, '') AS genre, COALESCE(t.duration_s, 0) AS dur,
             COALESCE(c.pc_log, 0) AS pc_log,
             COALESCE(c.raw_pc_log,0) AS raw_pc_log,COALESCE(c.bonus_pc_log,0) AS bonus_pc_log,
             COALESCE(t.rank_weight_override, t.rank_weight_custom, t.rank_weight, 1) AS rank_weight,
             t.plays_to_12_2024 + COALESCE(c.pc_since, 0) AS pc_at,
             t.plays_to_12_2024 + COALESCE(c.raw_pc_since,0) AS raw_pc_at,
             COALESCE(c.bonus_pc_since,0) AS bonus_pc_at,
             COALESCE(c.raw_ms_log,0) raw_ms_log,COALESCE(c.bonus_ms_log,0) bonus_ms_log,COALESCE(c.effective_ms_log,0) effective_ms_log,
             COALESCE(t.duration_s,0)*t.plays_to_12_2024*1000+COALESCE(c.raw_ms_since,0) raw_ms_at,
             COALESCE(c.bonus_ms_since,0) bonus_ms_at,
             COALESCE(t.duration_s,0)*t.plays_to_12_2024*1000+COALESCE(c.effective_ms_since,0) effective_ms_at
      FROM tracks t LEFT JOIN counts c ON c.track_id = t.id
      WHERE t.title NOT LIKE '%archive%' AND COALESCE(t.album, '') NOT LIKE '%archive%'
    ),
    m AS (
      SELECT base.*,COALESCE(sl.sleep_plays,0) sleep_plays,COALESCE(sl.sleep_ms,0) sleep_ms,COALESCE(d.inactivity_milli,0)/1000.0 inactivity_plays,COALESCE(d.inactivity_ms,0) inactivity_ms,
             ${pc} pc,MAX(0,(${pc}-COALESCE(sl.sleep_plays,0))*rank_weight-COALESCE(d.inactivity_milli,0)/1000.0) rank_pc,
             ${mode === "at" ? "effective_ms_at" : "effective_ms_log"}/60000.0 ts,
             MAX(0,(${mode === "at" ? "effective_ms_at" : "effective_ms_log"}-COALESCE(sl.sleep_ms,0))*rank_weight-COALESCE(d.inactivity_ms,0))/60000.0 rank_ts,
             effective_ms_log/60000.0 ts_log,(effective_ms_log-COALESCE(sl.sleep_log_ms,0))*rank_weight/60000.0 rank_ts_log
      FROM base LEFT JOIN decay_totals d ON d.track_id=base.id LEFT JOIN sleep_totals sl ON sl.track_id=base.id
    ),
    lv AS (
      SELECT *,
        CASE WHEN dur < ${formula.shortMinutes * 60} THEN
          CASE WHEN rank_pc >= ${formula.shortLevel20} THEN 20 WHEN rank_pc >= ${formula.shortLevel15} THEN 15 WHEN rank_pc >= ${formula.shortLevel12} THEN 12
               WHEN rank_pc > 0 THEN CAST(rank_pc / ${formula.shortLevelStepPlays} AS INTEGER) + 1 END
        ELSE
          CASE WHEN rank_ts >= ${formula.longLevel20Minutes} THEN 20 WHEN rank_ts >= ${formula.longLevel15Minutes} THEN 15 WHEN rank_ts >= ${formula.longLevel12Minutes} THEN 12
               WHEN rank_ts > 0 THEN CAST(rank_ts / ${formula.longLevelStepMinutes} AS INTEGER) + 1 END
        END AS lv,
        (    comments LIKE '%Archive%' OR no_rating = 1
          OR genre LIKE '%NHAC%' OR genre LIKE '%PIANO%') AS excluded
      FROM m WHERE pc >= ${formula.eligibilityPlays}
    ),
    scored AS (
      SELECT *, lv * ${formula.levelScoreBase} + RANK() OVER (PARTITION BY lv ORDER BY rank_ts) AS score
      FROM lv WHERE lv IS NOT NULL
    )
    SELECT ROW_NUMBER() OVER (ORDER BY score DESC${tieBreak}) AS rank,
           id AS track_id, title, artist, lv AS level, ${rawPc} AS plays,
           ${rawPc} AS rawPlays,${bonusPc} AS bonusPlays,pc AS effectivePlays,
           CAST(${mode === "at" ? "raw_ms_at" : "raw_ms_log"} AS INTEGER) rawDurationMs,
           CAST(${mode === "at" ? "bonus_ms_at" : "bonus_ms_log"} AS INTEGER) bonusDurationMs,
           CAST(${mode === "at" ? "effective_ms_at" : "effective_ms_log"} AS INTEGER) effectiveDurationMs,
           ROUND(ts) AS minutes, rank_weight,inactivity_plays inactivityPlays,inactivity_ms inactivityDurationMs,
           sleep_plays sleepPlays,sleep_ms sleepDurationMs,rank_pc rankingPlays,rank_ts*60000.0 rankingDurationMs
    FROM scored WHERE excluded = 0`;
}

export interface AllTimeRow {
  rank: number;
  track_id: string;
  title: string;
  artist: string | null;
  level: number;
  plays: number;
  rawPlays:number; bonusPlays:number; effectivePlays:number;
  rawDurationMs:number; bonusDurationMs:number; effectiveDurationMs:number;
  minutes: number;
  rank_weight: number;
  inactivityPlays:number; inactivityDurationMs:number;
  sleepPlays?:number; sleepDurationMs?:number;
  rankingPlays:number; rankingDurationMs:number;
}

const SNAPSHOT_SELECT = `
  SELECT rank, track_id, title, artist, level, plays,
         raw_plays AS rawPlays, bonus_plays AS bonusPlays, effective_plays AS effectivePlays,
         raw_duration_ms AS rawDurationMs, bonus_duration_ms AS bonusDurationMs, effective_duration_ms AS effectiveDurationMs,
         minutes, rank_weight,
         inactivity_plays AS inactivityPlays, inactivity_duration_ms AS inactivityDurationMs,
         sleep_plays AS sleepPlays, sleep_duration_ms AS sleepDurationMs,
         ranking_plays AS rankingPlays, ranking_duration_ms AS rankingDurationMs
  FROM track_ranking_snapshot
  WHERE mode = ?1
  ORDER BY rank
  LIMIT ?2
`;

function currentVnDay() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

async function ensureD1TrackRankingSnapshot(
  env: Env,
  mode: AllTimeMode,
  asOf: string,
  formula: AllTimeRankingFormula,
): Promise<boolean> {
  try {
    const [metaRes, verRes] = await env.DB.batch([
      env.DB.prepare("SELECT fingerprint FROM track_ranking_snapshot_meta WHERE mode = ?1").bind(mode),
      env.DB.prepare("SELECT value FROM settings WHERE key = 'data_version'"),
    ]);
    const dataVersion = String((verRes.results?.[0] as { value?: string } | undefined)?.value ?? "0");
    const expectedFp = `trs-v1|${mode}|${asOf}|${env.LASTFM_FROM}|v=${dataVersion}|f=${JSON.stringify(formula)}`;
    const currentFp = (metaRes.results?.[0] as { fingerprint?: string } | undefined)?.fingerprint;
    if (currentFp === expectedFp) return true;

    const nowSec = Math.floor(Date.now() / 1000);
    const baseSql = allTimeSql(mode, formula);
    const selectIdx = baseSql.lastIndexOf("SELECT ROW_NUMBER()");
    if (selectIdx < 0) return false;
    const withClause = baseSql.slice(0, selectIdx);
    const finalSelect = baseSql.slice(selectIdx).replace(
      "SELECT ROW_NUMBER()",
      "SELECT ?3 AS mode, ROW_NUMBER()",
    );
    const insertSql = `${withClause}
      INSERT INTO track_ranking_snapshot (
        mode, rank, track_id, title, artist, level, plays,
        raw_plays, bonus_plays, effective_plays,
        raw_duration_ms, bonus_duration_ms, effective_duration_ms,
        minutes, rank_weight,
        inactivity_plays, inactivity_duration_ms,
        sleep_plays, sleep_duration_ms,
        ranking_plays, ranking_duration_ms
      )
      ${finalSelect}
    `;
    await env.DB.batch([
      env.DB.prepare("DELETE FROM track_ranking_snapshot WHERE mode = ?1").bind(mode),
      env.DB.prepare(insertSql).bind(asOf, env.LASTFM_FROM, mode),
      env.DB.prepare(
        `INSERT OR REPLACE INTO track_ranking_snapshot_meta (mode, fingerprint, as_of, lastfm_from, row_count, rebuilt_at)
         VALUES (?1, ?2, ?3, ?4, (SELECT COUNT(*) FROM track_ranking_snapshot WHERE mode = ?1), ?5)`,
      ).bind(mode, expectedFp, asOf, env.LASTFM_FROM, nowSec),
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function allTimeChart(env: Env, mode: AllTimeMode, asOf: string, limit: number, formulaOverride?: AllTimeRankingFormula) {
  const formula = formulaOverride ?? await getAllTimeRankingSettings(env.DB);
  if (asOf === currentVnDay() && await ensureD1TrackRankingSnapshot(env, mode, asOf, formula)) {
    const { results } = await env.DB.prepare(SNAPSHOT_SELECT)
      .bind(mode, limit)
      .all<AllTimeRow>();
    return results;
  }
  const { results } = await env.DB.prepare(`${allTimeSql(mode, formula)} ORDER BY rank LIMIT ?3`)
    .bind(asOf, env.LASTFM_FROM, limit)
    .all<AllTimeRow>();
  return results;
}

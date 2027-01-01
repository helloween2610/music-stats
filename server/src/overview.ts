import {artistRankEligibleSql} from './artistRankingSettings';
// "Tổng quan" screen (Lark dashboard AT / AT fT04-24 / MM (NEW)).
// scope: all     everything; artists/songs/genres/albums weighted by Apple baseline + plays since LASTFM_FROM
//        ft0424  every logged play (the log starts April 2024)
//        week    Monday through asOf, including day / weekday / hour series
//        YYYY    plays in that year;  YYYY-MM  plays in that month (adds by day / weekday / hour)
// Monthly series = plays linked to a library track (Lark "Plays" on dashboard AT, 22/22 months match).
// For "all" the series starts with plays before tracking = Apple baseline − plays logged before
// LASTFM_FROM (8,323 today; Lark showed a hand-typed 7,236 that no longer adds up to the total).
import type { Env } from "./index";
import { allTimeSql } from "./alltime";
import { canonicalAlbumSQL, effectiveAlbumGroups, getAlbumGroupSettings } from "./albumGroups";
import { sleepCreditSQL } from "./sleepListening";

export type Scope = "all" | "ft0424" | string;

export function overviewRange(scope: Scope, asOf: string) {
  if (scope === "15d") {
    const end = new Date(`${asOf}T00:00:00Z`);
    return { from: new Date(end.getTime() - 14 * 86400000).toISOString().slice(0, 10), to: asOf };
  }
  if (scope === "1m") {
    const end = new Date(`${asOf}T00:00:00Z`);
    return { from: new Date(end.getTime() - 29 * 86400000).toISOString().slice(0, 10), to: asOf };
  }
  if (scope === "week") {
    const d = new Date(asOf + "T00:00:00Z");
    const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000);
    return { from: monday.toISOString().slice(0, 10), to: asOf };
  }
  if (/^\d{4}-\d{2}$/.test(scope)) {
    const [y, m] = scope.split("-").map(Number);
    return { from: `${scope}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  }
  if (/^\d{4}$/.test(scope)) return { from: `${scope}-01-01`, to: `${scope}-12-31` };
  return { from: "0000-01-01", to: asOf };
}


export async function overview(env: Env, scope: Scope, asOf: string, limit = 25) {
  const albumGroups = effectiveAlbumGroups(await getAlbumGroupSettings(env.DB));
  const { from, to } = overviewRange(scope, asOf);
  const end = to < asOf ? to : asOf;
  const all = scope === "all";
  // Per-track weight: plays in scope ("all" adds the Apple baseline and only counts plays since LASTFM_FROM).
  const weighted = all
    ? `SELECT t.id,t.plays_to_12_2024+COALESCE(c.n,0) pc,t.plays_to_12_2024+COALESCE(c.raw_n,0) raw_pc,COALESCE(c.bonus_n,0) bonus_pc,
              COALESCE(c.raw_ms,0) raw_ms,COALESCE(c.bonus_ms,0) bonus_ms,COALESCE(c.effective_ms,0) effective_ms FROM tracks t
       LEFT JOIN (SELECT track_id,SUM(play_milli)/1000.0 n,
                  SUM(CASE WHEN source<>'bonus' THEN play_milli ELSE 0 END)/1000.0 raw_n,
                  SUM(audit_bonus_milli)/1000.0 bonus_n,
                  SUM(CASE WHEN source<>'bonus' THEN contribution_duration_ms ELSE 0 END) raw_ms,
                  SUM(audit_bonus_duration_ms) bonus_ms,SUM(contribution_duration_ms) effective_ms
                  FROM effective_plays WHERE track_id IS NOT NULL
                  AND play_date>=?3 AND play_date<=?2 AND ?1 IS NOT NULL GROUP BY track_id) c ON c.track_id=t.id`
    : `SELECT track_id id,SUM(play_milli)/1000.0 pc,
              SUM(CASE WHEN source<>'bonus' THEN play_milli ELSE 0 END)/1000.0 raw_pc,
              SUM(audit_bonus_milli)/1000.0 bonus_pc,
              SUM(CASE WHEN source<>'bonus' THEN contribution_duration_ms ELSE 0 END) raw_ms,
              SUM(audit_bonus_duration_ms) bonus_ms,SUM(contribution_duration_ms) effective_ms
       FROM effective_plays WHERE track_id IS NOT NULL
       AND play_date BETWEEN ?1 AND ?2 AND ?3 IS NOT NULL GROUP BY track_id`;
  const w = `WITH w AS (${weighted}), x AS (
      SELECT t.*, ${canonicalAlbumSQL(albumGroups)} AS grouped_album,
        w.pc,w.raw_pc,w.bonus_pc,
        (CASE WHEN ${all?1:0}=1 THEN COALESCE(t.duration_s,0)*t.plays_to_12_2024*1000 ELSE 0 END+COALESCE(w.effective_ms,0))/3600000.0 effectiveHours,
        (CASE WHEN ${all?1:0}=1 THEN COALESCE(t.duration_s,0)*t.plays_to_12_2024*1000 ELSE 0 END+COALESCE(w.raw_ms,0))/3600000.0 rawHours,
        COALESCE(w.bonus_ms,0)/3600000.0 bonusHours
      FROM w JOIN tracks t ON t.id = w.id WHERE w.pc > 0)`;
  const top = (key: string, limit: number) => {
    const expr = key === "genre"
      ? "CASE WHEN lower(trim(genre))='folk metal' THEN 'VIKING / FOLK METAL' ELSE genre END"
      : key;
    return env.DB.prepare(
      `${w} SELECT ${expr} name,SUM(raw_pc) plays,SUM(raw_pc) rawPlays,SUM(bonus_pc) bonusPlays,SUM(pc) effectivePlays,
              ROUND(SUM(rawHours),1) hours,CAST(SUM(rawHours)*3600000 AS INTEGER) rawDurationMs,
              CAST(SUM(bonusHours)*3600000 AS INTEGER) bonusDurationMs,CAST(SUM(effectiveHours)*3600000 AS INTEGER) effectiveDurationMs,
              COUNT(*) tracks,COUNT(DISTINCT COALESCE(album_artist, artist)) artists FROM x WHERE ${key==='COALESCE(album_artist, artist)'?artistRankEligibleSql(key):'1'} AND ${key} IS NOT NULL AND ${key} NOT IN ('','0') GROUP BY 1 ORDER BY SUM(effectiveHours) DESC,name LIMIT ${limit}`,
    ).bind(from, end, env.LASTFM_FROM);
  };

  // Hours per artist per month for the same month range as the overview chart.
  // All time / fT04-24 use the full play log, matching the monthly chart.
  const sparkFrom = all || scope === "ft0424" ? "0000-01-01" : from;
  const statements = [
    env.DB.prepare(
      `${w}, raw_period AS (
         SELECT COUNT(*) AS sleep_plays,
                COALESCE(SUM(COALESCE(t.duration_s, 0)) * 1000, 0) AS sleep_ms
         FROM plays p JOIN tracks t ON t.id = p.track_id
         WHERE p.play_date >= ${all ? "?3" : "?1"} AND p.play_date <= ?2 AND (${sleepCreditSQL("p")}) >= 1000
       )
       SELECT ${all ? "(SELECT COALESCE(SUM(plays_to_12_2024), 0) FROM tracks) + " : ""}raw_period.sleep_plays AS plays,
              ${all ? "(SELECT COALESCE(SUM(plays_to_12_2024), 0) FROM tracks) + " : ""}raw_period.sleep_plays AS rawPlays,
              SUM(bonus_pc) bonusPlays,SUM(pc) effectivePlays,
              COUNT(*) songs,
              ROUND((${all ? "(SELECT COALESCE(SUM(COALESCE(duration_s, 0) * plays_to_12_2024 * 1000), 0) FROM tracks) + " : ""}raw_period.sleep_ms) / 3600000.0, 1) hours,
              CAST(${all ? "(SELECT COALESCE(SUM(COALESCE(duration_s, 0) * plays_to_12_2024 * 1000), 0) FROM tracks) + " : ""}raw_period.sleep_ms AS INTEGER) rawDurationMs,
              CAST(SUM(bonusHours)*3600000 AS INTEGER) bonusDurationMs,CAST(SUM(effectiveHours)*3600000 AS INTEGER) effectiveDurationMs,
              COUNT(DISTINCT COALESCE(album_artist, artist)) AS artists,
              COUNT(DISTINCT CASE WHEN album IS NOT NULL THEN lower(COALESCE(album_artist,artist)) || char(31) || lower(grouped_album) END) AS albums,
              COUNT(DISTINCT CASE WHEN genre NOT IN ('', '0') THEN genre END) AS genres FROM x CROSS JOIN raw_period`,
    ).bind(from, end, env.LASTFM_FROM),
    env.DB.prepare(
      `WITH raw_m AS (
         SELECT substr(p.play_date,1,7) month,
                COUNT(*) plays,
                COALESCE(SUM(COALESCE(t.duration_s,0))*1000,0) rawDurationMs
         FROM plays p JOIN tracks t ON t.id=p.track_id
         WHERE p.play_date BETWEEN ?1 AND ?2 AND (${sleepCreditSQL("p")}) >= 1000 GROUP BY 1
       ), eff_m AS (
         SELECT substr(p.play_date,1,7) month,
                SUM(p.audit_bonus_milli)/1000.0 bonusPlays,SUM(p.play_milli)/1000.0 effectivePlays,
                CAST(SUM(p.audit_bonus_duration_ms) AS INTEGER) bonusDurationMs,
                CAST(SUM(p.contribution_duration_ms) AS INTEGER) effectiveDurationMs
         FROM effective_plays p JOIN tracks t ON t.id=p.track_id
         WHERE p.play_date BETWEEN ?1 AND ?2 GROUP BY 1
       )
       SELECT r.month,r.plays,r.plays rawPlays,
              COALESCE(e.bonusPlays,0) bonusPlays,COALESCE(e.effectivePlays,r.plays) effectivePlays,
              ROUND(r.rawDurationMs/3600000.0,1) hours,
              CAST(r.rawDurationMs AS INTEGER) rawDurationMs,
              COALESCE(e.bonusDurationMs,0) bonusDurationMs,
              COALESCE(e.effectiveDurationMs,CAST(r.rawDurationMs AS INTEGER)) effectiveDurationMs
       FROM raw_m r LEFT JOIN eff_m e ON e.month=r.month ORDER BY 1`,
    ).bind(all || scope === "ft0424" ? "0000-01-01" : from, end),
    top("COALESCE(album_artist, artist)", limit),
    // Songs: the all-time charts (level system) for "all" / "ft0424", plain plays for a year or month.
    all || scope === "ft0424"
      ? env.DB.prepare(`${allTimeSql(all ? "at" : "ft0424")} ORDER BY rank LIMIT ?3`).bind(end, env.LASTFM_FROM, limit)
      : env.DB.prepare(
          `${w} SELECT id track_id,title,COALESCE(album_artist,artist) artist,raw_pc plays,raw_pc rawPlays,bonus_pc bonusPlays,pc effectivePlays,
                  ROUND(rawHours,1) hours,CAST(rawHours*3600000 AS INTEGER) rawDurationMs,
                  CAST(bonusHours*3600000 AS INTEGER) bonusDurationMs,CAST(effectiveHours*3600000 AS INTEGER) effectiveDurationMs,
                  COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) rank_weight
           FROM x WHERE no_rating = 0 ORDER BY pc * COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) DESC, duration_s DESC, id LIMIT ${limit}`,
        ).bind(from, end, env.LASTFM_FROM),
    top("genre", 50),
    // Albums by album id (two artists' albums can share a title).
    env.DB.prepare(
      `${w} SELECT COALESCE(MIN(CASE WHEN album=grouped_album THEN album_id END),MIN(album_id)) album_id,
              grouped_album AS name, COALESCE(album_artist, artist) AS artist,
              SUM(raw_pc) plays,SUM(raw_pc) rawPlays,SUM(bonus_pc) bonusPlays,SUM(pc) effectivePlays,
              ROUND(SUM(rawHours),1) hours,CAST(SUM(rawHours)*3600000 AS INTEGER) rawDurationMs,
              CAST(SUM(bonusHours)*3600000 AS INTEGER) bonusDurationMs,CAST(SUM(effectiveHours)*3600000 AS INTEGER) effectiveDurationMs,COUNT(*) tracks
       FROM x WHERE album_id IS NOT NULL GROUP BY COALESCE(album_artist,artist),grouped_album ORDER BY SUM(effectiveHours) DESC LIMIT 10`,
    ).bind(from, end, env.LASTFM_FROM),
  ];
  if (all) {
    statements.push(
      env.DB.prepare(
        `SELECT SUM(t.plays_to_12_2024) - (SELECT COUNT(*) FROM plays WHERE track_id IS NOT NULL AND play_date < ?1) AS plays,
                ROUND((SUM(COALESCE(t.duration_s, 0) * t.plays_to_12_2024)
                  - (SELECT COALESCE(SUM(COALESCE(t2.duration_s, 0)), 0) FROM plays p2 JOIN tracks t2 ON t2.id = p2.track_id
                     WHERE p2.play_date < ?1)) / 3600.0, 1) AS hours
         FROM tracks t`,
      ).bind(env.LASTFM_FROM),
    );
  }
  const dayScope = scope === "week" || /^\d{4}-\d{2}$/.test(scope);
  if (dayScope) {
    const series = (expr: string) =>
      env.DB.prepare(
        `SELECT ${expr} k,COUNT(*) plays,COUNT(*) rawPlays
         FROM plays p WHERE p.track_id IS NOT NULL
         AND p.play_date BETWEEN ?1 AND ?2 AND (${sleepCreditSQL("p")}) >= 1000 GROUP BY 1 ORDER BY 1`,
      ).bind(from, end);
    statements.push(series("p.play_date"), series("CAST(strftime('%w', p.play_date) AS INTEGER)"), series("p.hour"));
  }

  statements.push(
    env.DB.prepare(
      `WITH monthly AS (
         SELECT substr(p.play_date, 1, 7) AS month, COALESCE(t.album_artist, t.artist) AS artist,
                SUM(CASE WHEN p.source<>'bonus' THEN p.play_milli ELSE 0 END)/1000.0 plays,
                SUM(CASE WHEN p.source<>'bonus' THEN p.play_milli ELSE 0 END)/1000.0 rawPlays,
                SUM(p.audit_bonus_milli)/1000.0 bonusPlays,
                SUM(p.play_milli)/1000.0 effectivePlays,
                ROUND(SUM(CASE WHEN p.source<>'bonus' THEN p.contribution_duration_ms ELSE 0 END)/3600000.0,2) hours,
                CAST(SUM(CASE WHEN p.source<>'bonus' THEN p.contribution_duration_ms ELSE 0 END) AS INTEGER) rawDurationMs,
                CAST(SUM(p.audit_bonus_duration_ms) AS INTEGER) bonusDurationMs,
                CAST(SUM(p.contribution_duration_ms) AS INTEGER) effectiveDurationMs
         FROM effective_plays p JOIN tracks t ON t.id=p.track_id
         WHERE p.track_id IS NOT NULL AND p.play_date BETWEEN ?1 AND ?2
         GROUP BY 1, 2
       ), ranked AS (
         SELECT month,artist,plays,rawPlays,bonusPlays,effectivePlays,hours,
                rawDurationMs,bonusDurationMs,effectiveDurationMs,
                ROW_NUMBER() OVER (PARTITION BY month ORDER BY CASE WHEN artist IS NOT NULL AND artist NOT IN ('', '0') THEN 0 ELSE 1 END, effectiveDurationMs DESC, effectivePlays DESC, artist) AS rn
         FROM monthly WHERE ${artistRankEligibleSql('artist')}
       )
       SELECT month,artist,plays,rawPlays,bonusPlays,effectivePlays,hours,
              rawDurationMs,bonusDurationMs,effectiveDurationMs,rn FROM ranked ORDER BY month,rn`,
    ).bind(sparkFrom, end),
  );
  const res = await env.DB.batch(statements);
  const sparkMonths = (res[1].results as { month: string }[]).map((r) => r.month);
  const sparkRows = res.at(-1)!.results as {artist:string;month:string;plays:number;rawPlays:number;bonusPlays:number;effectivePlays:number;hours:number;rawDurationMs:number;bonusDurationMs:number;effectiveDurationMs:number;rn:number}[];
  const monthArtists = sparkRows.filter(r => r.rn <= 10 && r.artist != null && r.artist !== '' && r.artist !== '0')
    .map(({rn, ...row}) => row);
  const spark = new Map<string, Map<string, number>>();
  for (const r of sparkRows) (spark.get(r.artist) ?? spark.set(r.artist, new Map()).get(r.artist)!).set(r.month, Number(r.effectiveDurationMs ?? 0) / 3600000);
  const out: Record<string, unknown> = {
    scope,
    from: all || scope === "ft0424" ? null : from,
    to: end,
    totals: res[0].results[0],
    months: res[1].results,
    // spark: hours in each of sparkMonths, aligned with the overview month chart.
    artists: res[2].results.map((a: any) => ({ ...a, spark: sparkMonths.map((m) => spark.get(a.name)?.get(m) ?? 0) })),
    sparkMonths,
    monthArtists,
    songs: res[3].results,
    genres: res[4].results,
    albums: res[5].results,
  };
  let i = 6;
  if (all) out.beforeTracking = res[i++].results[0];
  if (dayScope) {
    out.byDay = res[i++].results;
    out.byWeekday = res[i++].results; // k: 0 = Sunday … 6 = Saturday
    out.byHour = res[i++].results.filter((r: any) => r.k !== null);
  }
  return out;
}

/** Library tracks by release year and genre (Lark "Songs added by Release Year"): top 8 genres, rest = "Khác". */
export async function releaseYears(env: Env) {
  const { results } = await env.DB.prepare(
    `WITH g AS (SELECT genre FROM tracks WHERE genre IS NOT NULL AND genre NOT IN ('', '0') AND genre NOT LIKE '%NHAC%'
                GROUP BY genre ORDER BY COUNT(*) DESC LIMIT 8)
     SELECT year, CASE WHEN genre IN (SELECT genre FROM g) THEN genre ELSE 'Khác' END AS genre, COUNT(*) AS songs
     FROM tracks WHERE year IS NOT NULL AND year > 1900 GROUP BY 1, 2 ORDER BY 1, 2`,
  ).all();
  return results;
}

import type { Env } from "./index";
import { overviewRange } from "./overview";

// Library date_added, not first scrobble or first appearance in a chart.
export async function newAdditions(env: Env, scope: string, asOf: string, limit = 5000) {
  const { from, to } = overviewRange(scope, asOf), end = to < asOf ? to : asOf;
  const base = `WITH pc AS (
    SELECT track_id,
      SUM(CASE WHEN source<>'bonus' THEN play_milli ELSE 0 END)/1000.0 rawPlays,
      SUM(audit_bonus_milli)/1000.0 bonusPlays,SUM(play_milli)/1000.0 effectivePlays,
      SUM(CASE WHEN source<>'bonus' THEN contribution_duration_ms ELSE 0 END) rawDurationMs,
      SUM(audit_bonus_duration_ms) bonusDurationMs,SUM(contribution_duration_ms) effectiveDurationMs
    FROM effective_plays WHERE track_id IS NOT NULL AND play_date BETWEEN ?1 AND ?2 GROUP BY track_id
  ), x AS (
    SELECT t.*, COALESCE(t.album_artist, t.artist) AS name,
      COALESCE(pc.rawPlays,0) plays,COALESCE(pc.rawPlays,0) rawPlays,COALESCE(pc.bonusPlays,0) bonusPlays,
      COALESCE(pc.effectivePlays,0) effectivePlays,COALESCE(pc.rawDurationMs,0) rawDurationMs,
      COALESCE(pc.bonusDurationMs,0) bonusDurationMs,COALESCE(pc.effectiveDurationMs,0) effectiveDurationMs,
      COALESCE(pc.rawDurationMs,0)/3600000.0 hours
    FROM tracks t LEFT JOIN pc ON pc.track_id = t.id
  )`;
  const results = await env.DB.batch([
    env.DB.prepare(`${base}, first_added AS (
      SELECT name, MIN(NULLIF(substr(date_added, 1, 10), '')) AS added FROM x
      WHERE name IS NOT NULL AND name NOT IN ('', '0') GROUP BY name
    ), current_artists AS (
      SELECT DISTINCT COALESCE(album_artist, artist) AS name FROM tracks
      WHERE in_library = 1
    ) SELECT x.name, a.added, SUM(x.plays) AS plays,SUM(x.rawPlays) rawPlays,SUM(x.bonusPlays) bonusPlays,
        SUM(x.effectivePlays) effectivePlays,ROUND(SUM(x.hours),1) hours,
        CAST(SUM(x.rawDurationMs) AS INTEGER) rawDurationMs,CAST(SUM(x.bonusDurationMs) AS INTEGER) bonusDurationMs,
        CAST(SUM(x.effectiveDurationMs) AS INTEGER) effectiveDurationMs,
        SUM(CASE WHEN x.in_library = 1 THEN 1 ELSE 0 END) AS tracks
      FROM x JOIN first_added a ON a.name = x.name
      JOIN current_artists current ON current.name = x.name
      WHERE a.added BETWEEN ?1 AND ?2 AND (x.date_added IS NULL OR substr(x.date_added, 1, 10) <= ?2)
      GROUP BY x.name ORDER BY SUM(x.effectiveDurationMs) DESC, x.name LIMIT ?3`).bind(from, end, limit),
    env.DB.prepare(`${base} SELECT id AS track_id, title, name AS artist, substr(date_added, 1, 10) AS added,
        plays,rawPlays,bonusPlays,effectivePlays,ROUND(hours,1) hours,
        CAST(rawDurationMs AS INTEGER) rawDurationMs,CAST(bonusDurationMs AS INTEGER) bonusDurationMs,
        CAST(effectiveDurationMs AS INTEGER) effectiveDurationMs
      FROM x WHERE in_library = 1 AND substr(date_added, 1, 10) BETWEEN ?1 AND ?2
      ORDER BY effectivePlays DESC, duration_s DESC, id LIMIT ?3`).bind(from, end, limit),
  ]);
  return { scope, from, to: end, artists: results[0].results, songs: results[1].results };
}

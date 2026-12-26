import type { Env } from "./index";

/**
 * Read-only canonical play counts grouped by (track_id, VN hour 0..23)
 * for Mood Biorhythm & Drift analysis.
 */
export async function trackHoursInput(env: Env, asOf: string) {
  const res = await env.DB.prepare(
    `WITH canonical AS (
       SELECT p.track_id, p.hour
       FROM plays p
       WHERE p.track_id IS NOT NULL
         AND p.hour IS NOT NULL
         AND p.hour BETWEEN 0 AND 23
         AND p.play_date BETWEEN ?1 AND ?2
         AND (p.source <> 'lastfm' OR (
           NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at))
           AND NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND lower(trim(n.artist)) = lower(trim(p.artist)) AND lower(trim(n.title)) = lower(trim(p.title)) AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180 AND COALESCE(p.lastfm_uts, p.played_at) + 180)
         ))
     )
     SELECT track_id AS tid, hour, COUNT(*) AS plays
     FROM canonical
     GROUP BY 1, 2`,
  ).bind(env.LASTFM_FROM, asOf).all<{ tid: string; hour: number; plays: number }>();

  return {
    from: env.LASTFM_FROM,
    asOf,
    rows: (res.results || []).map(r => [String(r.tid), Number(r.hour), Number(r.plays)] as [string, number, number]),
  };
}

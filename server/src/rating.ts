// Song rating 0–10, matching Lark "Song data" RA AT* (via RA AT_):
//   comments "Archive"      → 0
//   comments "Stop rating"  → freeze play totals at stop_rating_at; the legacy rating
//                              still uses Apple rating, while automatic stars use the
//                              frozen totals and the configured listening weight
//   under 6 min: by plays (Apple baseline + plays since LASTFM_FROM), thresholds by days in library
//     > 90 days: 240/220/200/180/150/100/70/50/30/10 → 10..1
//     > 30 days: 150/100/80/60/40/20/10 → 7..1
//     > 0 days:  50/30/20/10 → 4..1
//   6 min or more: by hours listened, same structure
//     > 90 days: 24/22/20/18/15/10/7/5/3/1 → 10..1;  > 30 days: 15/10/8/6/4/2/1 → 7..1;  > 0: 5/3/2/1 → 4..1
//   added today (0 days) → no rating, as in Lark.
// Lark also defines stricter scales for MONO / No Clear Mind / Wintersun, but its conditions make
// them unreachable (every short song takes the first branch, every long one the third), so they
// are left out here. Mixing 0–5 stars with the 0–10 scale is kept as in Lark.
import type { Env } from "./index";

const tiers = (v: string, steps: [number, number][]) =>
  `CASE ${steps.map(([min, score]) => `WHEN ${v} >= ${min} THEN ${score}`).join(" ")} ELSE 0 END`;

const SHORT = {
  old: tiers("pc", [[240, 10], [220, 9], [200, 8], [180, 7], [150, 6], [100, 5], [70, 4], [50, 3], [30, 2], [10, 1]]),
  mid: tiers("pc", [[150, 7], [100, 6], [80, 5], [60, 4], [40, 3], [20, 2], [10, 1]]),
  new: tiers("pc", [[50, 4], [30, 3], [20, 2], [10, 1]]),
};
const LONG = {
  old: tiers("h", [[24, 10], [22, 9], [20, 8], [18, 7], [15, 6], [10, 5], [7, 4], [5, 3], [3, 2], [1, 1]]),
  mid: tiers("h", [[15, 7], [10, 6], [8, 5], [6, 4], [4, 3], [2, 2], [1, 1]]),
  new: tiers("h", [[5, 4], [3, 3], [2, 2], [1, 1]]),
};

// Automatic 0–5 song stars. These are monotonic versions of the Star Up
// thresholds: once a song reaches a level, listening beyond that level never
// makes it lose stars. Short songs use plays; songs from six minutes use hours.
const AUTO_SHORT = {
  old: tiers("star_pc", [[100, 5], [78, 4], [50, 3], [30, 2], [10, 1]]),
  mid: tiers("star_pc", [[80, 5], [60, 4], [40, 3], [20, 2], [10, 1]]),
  new: tiers("star_pc", [[50, 4], [30, 3], [20, 2], [10, 1]]),
  best: tiers("star_pc", [[120, 5], [90, 4], [60, 3], [40, 2], [20, 1]]),
};
const AUTO_LONG = {
  old: tiers("star_h", [[10, 5], [7, 4], [5, 3], [3, 2], [1, 1]]),
  mid: tiers("star_h", [[8, 5], [6, 4], [4, 3], [2, 2], [1, 1]]),
  new: tiers("star_h", [[5, 4], [3, 3], [2, 2], [1, 1]]),
  best: tiers("star_h", [[12, 5], [9, 4], [6, 3], [4, 2], [2, 1]]),
};

/** SELECT track_id, rating … ; binds ?1 = asOf, ?2 = LASTFM_FROM. */
export const RATING_SQL = `
  WITH latest AS (SELECT track_id,MAX(played_at) lastPlayedAt FROM plays WHERE play_date<=?1 GROUP BY track_id),
  c AS (SELECT p.track_id,SUM(p.play_milli)/1000.0 n,
             SUM(CASE WHEN p.source<>'bonus' THEN p.play_milli ELSE 0 END)/1000.0 raw_n,
             SUM(p.audit_bonus_milli)/1000.0 bonus_n,
             SUM(CASE WHEN p.source<>'bonus' THEN p.contribution_duration_ms ELSE 0 END) raw_ms,
             SUM(p.audit_bonus_duration_ms) bonus_ms,SUM(p.contribution_duration_ms) effective_ms FROM effective_plays p
             JOIN tracks cutoff ON cutoff.id = p.track_id
             WHERE p.track_id IS NOT NULL AND p.play_date >= ?2 AND p.play_date <= ?1
               AND (cutoff.stop_rating_at IS NULL
                 OR p.play_date < substr(cutoff.stop_rating_at, 1, 10)
                 OR (p.play_date = substr(cutoff.stop_rating_at, 1, 10)
                   AND (p.played_at IS NULL OR p.played_at <= CAST(strftime('%s', replace(cutoff.stop_rating_at, 'T', ' '), '-7 hours') AS INTEGER))))
             GROUP BY p.track_id),
  raw AS (
    SELECT t.id, latest.lastPlayedAt, COALESCE(t.comments, '') AS comments, t.my_rating, COALESCE(t.duration_s, 0) AS dur,
           lower(COALESCE(t.album_artist, t.artist, '')) AS rating_artist,
           t.plays_to_12_2024 + COALESCE(c.n,0) pc,
           t.plays_to_12_2024 + COALESCE(c.raw_n,0) raw_pc,COALESCE(c.bonus_n,0) bonus_pc,
           COALESCE(t.duration_s,0)*t.plays_to_12_2024*1000+COALESCE(c.raw_ms,0) raw_ms,
           COALESCE(c.bonus_ms,0) bonus_ms,COALESCE(t.duration_s,0)*t.plays_to_12_2024*1000+COALESCE(c.effective_ms,0) effective_ms,
           (COALESCE(t.duration_s,0)*t.plays_to_12_2024*1000+COALESCE(c.effective_ms,0))/3600000.0 h,
           COALESCE(t.rank_weight_override, t.rank_weight_custom, t.rank_weight, 1) AS rank_weight,
           julianday(?1) - julianday(date(t.date_added)) AS age
    FROM tracks t LEFT JOIN c ON c.track_id = t.id LEFT JOIN latest ON latest.track_id=t.id),
  r AS (
    SELECT raw.*, pc * rank_weight AS star_pc, h * rank_weight AS star_h
    FROM raw)
  SELECT id track_id,lastPlayedAt,raw_pc plays,raw_pc rawPlays,bonus_pc bonusPlays,pc effectivePlays,
    CAST(raw_ms AS INTEGER) rawDurationMs,CAST(bonus_ms AS INTEGER) bonusDurationMs,
    CAST(effective_ms AS INTEGER) effectiveDurationMs,ROUND(raw_ms/3600000.0,1) hours,CAST(age AS INTEGER) days_in_library,
    CASE
      WHEN comments LIKE '%Archive%' THEN 0
      WHEN comments LIKE '%Stop rating%' THEN COALESCE(my_rating, 0) / 20.0
      WHEN age IS NULL OR age <= 0 THEN NULL
      WHEN dur < 360 THEN CASE WHEN age > 90 THEN ${SHORT.old} WHEN age > 30 THEN ${SHORT.mid} ELSE ${SHORT.new} END
      ELSE CASE WHEN age > 90 THEN ${LONG.old} WHEN age > 30 THEN ${LONG.mid} ELSE ${LONG.new} END
    END AS rating,
    CASE
      WHEN comments LIKE '%Archive%' OR age IS NULL OR age <= 0 THEN 0
      WHEN (rating_artist LIKE '%wintersun%' OR rating_artist LIKE '%mono%' OR rating_artist LIKE '%no clear mind%')
           AND ((dur < 360 AND star_pc >= 50) OR (dur >= 360 AND star_h >= 5))
        THEN CASE WHEN dur < 360 THEN ${AUTO_SHORT.best} ELSE ${AUTO_LONG.best} END
      WHEN dur < 360
        THEN CASE WHEN age > 90 THEN ${AUTO_SHORT.old} WHEN age > 30 THEN ${AUTO_SHORT.mid} ELSE ${AUTO_SHORT.new} END
      ELSE CASE WHEN age > 90 THEN ${AUTO_LONG.old} WHEN age > 30 THEN ${AUTO_LONG.mid} ELSE ${AUTO_LONG.new} END
    END AS auto_stars
  FROM r`;

export async function ratings(env: Env, asOf: string) {
  const { results } = await env.DB.prepare(RATING_SQL).bind(asOf, env.LASTFM_FROM).all<{ track_id: string; rating: number | null }>();
  return results;
}

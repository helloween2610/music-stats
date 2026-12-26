import type { Env } from './index';

// play_date is the canonical Vietnam listening day. Aggregate counts without
// dated plays cannot establish a streak. Each day counts once; all canonical plays in the winning run contribute time.
export const SONG_STREAKS_SQL = `WITH days AS (
  SELECT track_id, play_date AS day, COUNT(*) AS playCount FROM plays
  WHERE track_id IS NOT NULL AND play_date <= ?1
    AND length(play_date)=10 AND date(play_date, '+0 days')=play_date
    /* live plays only */
  GROUP BY track_id,play_date
), islands AS (
  SELECT track_id, day, playCount,
    julianday(day)-ROW_NUMBER() OVER (PARTITION BY track_id ORDER BY day) AS island
  FROM days
), runs AS (
  SELECT track_id, COUNT(*) AS streakDays, MIN(day) AS streakStart, MAX(day) AS streakEnd, SUM(playCount) AS playCount
  FROM islands GROUP BY track_id,island
), best AS (
  SELECT *,ROW_NUMBER() OVER (PARTITION BY track_id ORDER BY streakDays DESC,streakStart ASC) AS choice
  FROM runs
)
SELECT b.track_id,t.title,t.artist,t.duration_s,b.streakDays,b.streakStart,b.streakEnd,
  b.playCount*MAX(0,COALESCE(t.duration_s,0)) AS listeningSeconds,
  RANK() OVER (ORDER BY b.streakDays DESC,b.streakStart ASC,b.playCount*MAX(0,COALESCE(t.duration_s,0)) DESC) AS rank
FROM best b JOIN tracks t ON t.id=b.track_id WHERE b.choice=1 AND b.streakDays>=5
  AND COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1)>=1
ORDER BY b.streakDays DESC,b.streakStart ASC,b.playCount*MAX(0,COALESCE(t.duration_s,0)) DESC,t.title COLLATE NOCASE,b.track_id
LIMIT 100`;

export async function songStreaks(env: Env, asOf: string) {
  const { results } = await env.DB.prepare(SONG_STREAKS_SQL).bind(asOf).all();
  return { asOf, rows: results };
}

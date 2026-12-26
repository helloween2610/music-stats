import type { Env } from "./index";

export const SONG_RANKING_WEIGHTS = [0.25, 0.5, 0.75, 1] as const;

export function isSongRankingWeight(value: number): value is (typeof SONG_RANKING_WEIGHTS)[number] {
  return SONG_RANKING_WEIGHTS.includes(value as (typeof SONG_RANKING_WEIGHTS)[number]);
}

export async function getSongRankingWeight(env: Env, trackId: string) {
  if (!trackId) return null;
  return env.DB.prepare(`SELECT id AS track_id, COALESCE(rank_weight_override, rank_weight_custom, rank_weight, 1) AS weight,
      comments LIKE '%Stop rating%' AS stop_rating, stop_rating_at, no_rating
    FROM tracks WHERE id = ?1`)
    .bind(trackId)
    .first<{ track_id: string; weight: number; stop_rating: number; stop_rating_at: string | null; no_rating: number }>();
}

export async function saveSongRankingWeight(env: Env, trackId: string, weight: number) {
  if (!trackId) return null;
  if (!isSongRankingWeight(weight)) return null;
  await env.DB.prepare(`UPDATE tracks SET rank_weight_override = ?2, updated_at = datetime('now') WHERE id = ?1`)
    .bind(trackId, weight).run();
  return getSongRankingWeight(env, trackId);
}

export async function saveSongStopRating(env: Env, trackId: string, enabled: boolean) {
  if (!trackId) return null;
  const row = await env.DB.prepare("SELECT comments FROM tracks WHERE id = ?1")
    .bind(trackId).first<{ comments: string | null }>();
  if (!row) return null;
  const raw = String(row.comments || "").trim();
  const base = (raw === "0" ? "" : raw)
    .replace(/\bstop rating\b/ig, "")
    .replace(/\s*-\s*-\s*/g, " - ")
    .replace(/^\s*-\s*|\s*-\s*$/g, "")
    .trim();
  const comments = enabled ? `Stop rating${base ? ` - ${base}` : ""}` : (base || "0");
  await env.DB.prepare("UPDATE tracks SET comments = ?2, updated_at = datetime('now') WHERE id = ?1")
    .bind(trackId, comments).run();
  return getSongRankingWeight(env, trackId);
}

export async function saveSongNoRating(env: Env, trackId: string, enabled: boolean) {
  if (!trackId) return null;
  await env.DB.prepare("UPDATE tracks SET no_rating = ?2, updated_at = datetime('now') WHERE id = ?1")
    .bind(trackId, enabled ? 1 : 0).run();
  return getSongRankingWeight(env, trackId);
}

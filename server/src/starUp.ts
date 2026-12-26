import type { Env } from "./index";
import { playlistSnapshot } from "./playlistSnapshot";
import {
  applyStarUpPlaylists, findStarUpCandidates,
  type StarUpCandidateInput, type StarUpRow,
} from "../../shared/star-up";

export { applyStarUpPlaylists, findStarUpCandidates } from "../../shared/star-up";
export type { StarUpCandidateInput, StarUpRow } from "../../shared/star-up";

export async function starUpCandidates(env: Env, asOf: string) {
  const { results } = await env.DB.prepare(
    `WITH lf AS (
       SELECT track_id, COUNT(*) AS n
       FROM plays
       WHERE source = 'lastfm' AND track_id IS NOT NULL AND play_date BETWEEN ?2 AND ?1
       GROUP BY track_id
     )
     SELECT t.id AS track_id, t.title, COALESCE(t.album_artist, t.artist) AS artist, t.album,
            t.album_artist, t.artist AS track_artist, t.apple_pid, t.library_metadata,
            COALESCE(t.duration_s, 0) AS duration_s, t.date_added,
            COALESCE(t.my_rating, 0) / 20.0 AS current_stars,
            COALESCE(t.plays_to_12_2024, 0) AS baseline_plays,
            COALESCE(lf.n, 0) AS lastfm_plays,
            COALESCE(t.duration_s, 0) * COALESCE(lf.n, 0) / 3600.0 AS lastfm_hours,
            COALESCE(t.comments, '') AS comments
     FROM tracks t LEFT JOIN lf ON lf.track_id = t.id
     WHERE t.in_library = 1 AND COALESCE(t.duration_s, 0) > 0 AND t.date_added IS NOT NULL`,
  ).bind(asOf, env.LASTFM_FROM).all<StarUpCandidateInput>();
  const snapshot = await playlistSnapshot(env);
  const rows = findStarUpCandidates(applyStarUpPlaylists(results, snapshot), asOf);
  return { asOf, source: "Baseline + Last.fm", rule_version: "marvis-bounded-v2", total: rows.length, rows,
    limitations: ["Suggest Less is available only when present in library metadata; Marvis Limit & Sort is not reproduced."],
    playlist_snapshot_at: snapshot?.exportedAt || null };
}

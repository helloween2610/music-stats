import type { Env } from "./index";
import { vnToday } from "./charts";

export type MilestoneEntityKind = "song" | "artist" | "album";

/**
 * Read-only daily canonical series + baseline + rank snapshots for F27 Listening Milestones.
 * - Counts canonical plays (native + lark + non-duplicate lastfm), including Sleep/Read unweighted.
 * - Keeps baseline (`plays_to_12_2024`) strictly separate from dated plays (`play_date >= LASTFM_FROM`).
 */
export async function milestonesInput(
  env: Env,
  kind: MilestoneEntityKind,
  id: string,
  asOf = vnToday(),
) {
  const db = env.DB;
  const from = env.LASTFM_FROM;

  if (kind === "song") {
    const [trackRes, dailyRes, rankRes] = await db.batch<any>([
      db.prepare("SELECT id, title, COALESCE(album_artist, artist) AS artist, COALESCE(plays_to_12_2024, 0) AS baseline, COALESCE(duration_s, 0) AS duration_s FROM tracks WHERE id = ?1").bind(id),
      db.prepare(
        `WITH canonical AS (
           SELECT p.play_date, p.track_id
           FROM plays p
           WHERE p.track_id = ?1 AND p.play_date BETWEEN ?2 AND ?3
             AND (p.source <> 'lastfm' OR (
               NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at))
               AND NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND lower(trim(n.artist)) = lower(trim(p.artist)) AND lower(trim(n.title)) = lower(trim(p.title)) AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180 AND COALESCE(p.lastfm_uts, p.played_at) + 180)
             ))
         )
         SELECT c.play_date AS date, COUNT(*) AS plays, COUNT(*) * COALESCE(t.duration_s, 0) AS durationSec
         FROM canonical c JOIN tracks t ON t.id = c.track_id
         GROUP BY c.play_date
         ORDER BY c.play_date ASC`,
      ).bind(id, from, asOf),
      db.prepare(
        `SELECT period, MIN(rank) AS rank
         FROM rank_snapshots
         WHERE kind = 'song' AND entity_id = ?1
         GROUP BY period
         ORDER BY substr(period, 5, 2), substr(period, 2, 2)`,
      ).bind(id),
    ]);
    const track = trackRes.results?.[0];
    const baselinePlays = Number(track?.baseline || 0);
    const dur = Number(track?.duration_s || 0);
    return {
      kind,
      id,
      asOf,
      cutoffDate: from,
      baselinePlays,
      baselineDurationSec: baselinePlays * dur,
      dailyPlays: (dailyRes.results || []).map((r: any) => ({
        date: String(r.date),
        plays: Number(r.plays || 0),
        durationSec: Number(r.durationSec || 0),
      })),
      rankSnapshots: (rankRes.results || []).map((r: any) => ({
        period: String(r.period),
        rank: Number(r.rank),
      })),
    };
  }

  if (kind === "artist") {
    const [baseRes, dailyRes, rankRes, trackDayRes, globalDayRes] = await db.batch<any>([
      db.prepare(
        `SELECT COALESCE(SUM(plays_to_12_2024), 0) AS baseline,
                COALESCE(SUM(COALESCE(plays_to_12_2024, 0) * COALESCE(duration_s, 0)), 0) AS baselineDur
         FROM tracks
         WHERE COALESCE(album_artist, artist) = ?1`,
      ).bind(id),
      db.prepare(
        `WITH canonical AS (
           SELECT p.play_date, p.track_id
           FROM plays p
           JOIN tracks t ON t.id = p.track_id
           WHERE COALESCE(t.album_artist, t.artist) = ?1 AND p.play_date BETWEEN ?2 AND ?3
             AND (p.source <> 'lastfm' OR (
               NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at))
               AND NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND lower(trim(n.artist)) = lower(trim(p.artist)) AND lower(trim(n.title)) = lower(trim(p.title)) AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180 AND COALESCE(p.lastfm_uts, p.played_at) + 180)
             ))
         )
         SELECT c.play_date AS date, COUNT(*) AS plays, SUM(COALESCE(t.duration_s, 0)) AS durationSec
         FROM canonical c JOIN tracks t ON t.id = c.track_id
         GROUP BY c.play_date
         ORDER BY c.play_date ASC`,
      ).bind(id, from, asOf),
      db.prepare(
        `SELECT period, MIN(rank) AS rank
         FROM rank_snapshots
         WHERE kind = 'artist' AND entity_id = ?1
         GROUP BY period
         ORDER BY substr(period, 5, 2), substr(period, 2, 2)`,
      ).bind(id),
      db.prepare(
        `SELECT p.play_date AS date, p.track_id AS trackKey, COUNT(*) AS plays
         FROM plays p
         JOIN tracks t ON t.id = p.track_id
         WHERE COALESCE(t.album_artist, t.artist) = ?1 AND p.play_date BETWEEN ?2 AND ?3
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at))
             AND NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND lower(trim(n.artist)) = lower(trim(p.artist)) AND lower(trim(n.title)) = lower(trim(p.title)) AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180 AND COALESCE(p.lastfm_uts, p.played_at) + 180)
           ))
         GROUP BY p.play_date, p.track_id
         ORDER BY p.play_date ASC`,
      ).bind(id, from, asOf),
      db.prepare(
        `SELECT p.play_date AS date, COUNT(*) AS plays
         FROM plays p
         WHERE p.play_date BETWEEN ?1 AND ?2
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at))
             AND NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND lower(trim(n.artist)) = lower(trim(p.artist)) AND lower(trim(n.title)) = lower(trim(p.title)) AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180 AND COALESCE(p.lastfm_uts, p.played_at) + 180)
           ))
         GROUP BY p.play_date
         ORDER BY p.play_date ASC`,
      ).bind(from, asOf),
    ]);
    return {
      kind,
      id,
      asOf,
      cutoffDate: from,
      baselinePlays: Number(baseRes.results?.[0]?.baseline || 0),
      baselineDurationSec: Number(baseRes.results?.[0]?.baselineDur || 0),
      dailyPlays: (dailyRes.results || []).map((r: any) => ({
        date: String(r.date),
        plays: Number(r.plays || 0),
        durationSec: Number(r.durationSec || 0),
      })),
      rankSnapshots: (rankRes.results || []).map((r: any) => ({
        period: String(r.period),
        rank: Number(r.rank),
      })),
      trackDays: (trackDayRes.results || []).map((r: any) => ({
        date: String(r.date),
        trackKey: String(r.trackKey || ""),
        plays: Number(r.plays || 0),
      })),
      globalDailyPlays: (globalDayRes.results || []).map((r: any) => ({
        date: String(r.date),
        plays: Number(r.plays || 0),
      })),
    };
  }

  // kind === "album" — id encoded as "artist\u001falbum" or "artist::album"
  const sep = id.includes("\u001f") ? "\u001f" : "::";
  const splitIdx = id.indexOf(sep);
  const artist = splitIdx >= 0 ? id.slice(0, splitIdx) : "";
  const album = splitIdx >= 0 ? id.slice(splitIdx + sep.length) : id;

  const [baseRes, dailyRes, rankRes] = await db.batch<any>([
    db.prepare(
      `SELECT COALESCE(SUM(plays_to_12_2024), 0) AS baseline,
              COALESCE(SUM(COALESCE(plays_to_12_2024, 0) * COALESCE(duration_s, 0)), 0) AS baselineDur
       FROM tracks
       WHERE COALESCE(album_artist, artist) = ?1 AND album = ?2`,
    ).bind(artist, album),
    db.prepare(
      `WITH canonical AS (
         SELECT p.play_date, p.track_id
         FROM plays p
         JOIN tracks t ON t.id = p.track_id
         WHERE COALESCE(t.album_artist, t.artist) = ?1 AND t.album = ?2 AND p.play_date BETWEEN ?3 AND ?4
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at))
             AND NOT EXISTS (SELECT 1 FROM plays n WHERE n.source = 'native' AND lower(trim(n.artist)) = lower(trim(p.artist)) AND lower(trim(n.title)) = lower(trim(p.title)) AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180 AND COALESCE(p.lastfm_uts, p.played_at) + 180)
           ))
       )
       SELECT c.play_date AS date, COUNT(*) AS plays, SUM(COALESCE(t.duration_s, 0)) AS durationSec
       FROM canonical c JOIN tracks t ON t.id = c.track_id
       GROUP BY c.play_date
       ORDER BY c.play_date ASC`,
    ).bind(artist, album, from, asOf),
    db.prepare(
      `SELECT period, MIN(rank) AS rank
       FROM rank_snapshots
       WHERE kind = 'album' AND (entity_id = ?1 OR entity_id = ?2)
       GROUP BY period
       ORDER BY substr(period, 5, 2), substr(period, 2, 2)`,
    ).bind(`${artist}\u001f${album}`, `${artist}::${album}`),
  ]);

  return {
    kind,
    id,
    asOf,
    cutoffDate: from,
    baselinePlays: Number(baseRes.results?.[0]?.baseline || 0),
    baselineDurationSec: Number(baseRes.results?.[0]?.baselineDur || 0),
    dailyPlays: (dailyRes.results || []).map((r: any) => ({
      date: String(r.date),
      plays: Number(r.plays || 0),
      durationSec: Number(r.durationSec || 0),
    })),
    rankSnapshots: (rankRes.results || []).map((r: any) => ({
      period: String(r.period),
      rank: Number(r.rank),
    })),
  };
}

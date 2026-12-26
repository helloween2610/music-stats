import { invalidateHistoricalMonthsFrom } from "./history";
import type { Env } from "./index";

export interface BaselineSyncItem {
  track_id: string;
  title: string;
  artist: string;
  album: string;
  apple_plays: number;
  lastfm_plays: number;
  baseline_before: number;
  increment: number;
  baseline_after: number;
}

export interface BaselineSyncResult {
  items: BaselineSyncItem[];
  tracks: number;
  plays: number;
}

type CandidateRow = Omit<BaselineSyncItem, "baseline_after">;

const candidateSql = `
  WITH lastfm AS (
    SELECT track_id, COUNT(*) AS plays
    FROM plays
    WHERE source = 'lastfm' AND track_id IS NOT NULL AND play_date >= ?1
    GROUP BY track_id
  )
  SELECT
    t.id AS track_id,
    t.title,
    COALESCE(t.album_artist, t.artist, '') AS artist,
    COALESCE(t.album, '') AS album,
    COALESCE(t.apple_plays, 0) AS apple_plays,
    COALESCE(lastfm.plays, 0) AS lastfm_plays,
    COALESCE(t.plays_to_12_2024, 0) AS baseline_before,
    COALESCE(t.apple_plays, 0) - COALESCE(t.plays_to_12_2024, 0) - COALESCE(lastfm.plays, 0) AS increment
  FROM tracks t
  LEFT JOIN lastfm ON lastfm.track_id = t.id
  WHERE t.in_library = 1
    AND lower(COALESCE(t.title, '')) NOT LIKE '%archive%'
    AND lower(COALESCE(t.album, '')) NOT LIKE '%archive%'
    AND COALESCE(t.apple_plays, 0) > COALESCE(t.plays_to_12_2024, 0) + COALESCE(lastfm.plays, 0)
    AND NOT EXISTS (
      SELECT 1
      FROM aliases a
      WHERE a.origin = 'rule'
        AND a.track_id <> t.id
        AND a.key_title = t.key_title
        AND a.key_artist IN (t.key_artist, t.key_album_artist)
    )
  ORDER BY increment DESC, t.id`;

const applySql = `
  WITH lastfm AS (
    SELECT track_id, COUNT(*) AS plays
    FROM plays
    WHERE source = 'lastfm' AND track_id IS NOT NULL AND play_date >= ?1
    GROUP BY track_id
  ), eligible AS (
    SELECT
      t.id,
      COALESCE(t.apple_plays, 0) - COALESCE(lastfm.plays, 0) AS baseline_after
    FROM tracks t
    LEFT JOIN lastfm ON lastfm.track_id = t.id
    WHERE t.in_library = 1
      AND lower(COALESCE(t.title, '')) NOT LIKE '%archive%'
      AND lower(COALESCE(t.album, '')) NOT LIKE '%archive%'
      AND COALESCE(t.apple_plays, 0) > COALESCE(t.plays_to_12_2024, 0) + COALESCE(lastfm.plays, 0)
      AND NOT EXISTS (
        SELECT 1
        FROM aliases a
        WHERE a.origin = 'rule'
          AND a.track_id <> t.id
          AND a.key_title = t.key_title
          AND a.key_artist IN (t.key_artist, t.key_album_artist)
      )
  )
  UPDATE tracks
  SET plays_to_12_2024 = (SELECT baseline_after FROM eligible WHERE eligible.id = tracks.id),
      updated_at = datetime('now')
  WHERE id IN (SELECT id FROM eligible)
  RETURNING id, plays_to_12_2024 AS baseline_after`;

function normalizeRow(row: Record<string, unknown>): CandidateRow {
  return {
    track_id: String(row.track_id ?? ""),
    title: String(row.title ?? ""),
    artist: String(row.artist ?? ""),
    album: String(row.album ?? ""),
    apple_plays: Number(row.apple_plays ?? 0),
    lastfm_plays: Number(row.lastfm_plays ?? 0),
    baseline_before: Number(row.baseline_before ?? 0),
    increment: Number(row.increment ?? 0),
  };
}

function result(items: BaselineSyncItem[]): BaselineSyncResult {
  return {
    items,
    tracks: items.length,
    plays: items.reduce((sum, item) => sum + item.increment, 0),
  };
}

export async function previewBaselineSync(env: Env): Promise<BaselineSyncResult> {
  const { results } = await env.DB.prepare(candidateSql).bind(env.LASTFM_FROM).all<Record<string, unknown>>();
  return result(results.map(normalizeRow).map((row) => ({
    ...row,
    baseline_after: row.baseline_before + row.increment,
  })));
}

export async function applyBaselineSync(env: Env): Promise<BaselineSyncResult> {
  const before = await previewBaselineSync(env);
  if (!before.items.length) return before;

  const changed = await env.DB.prepare(applySql).bind(env.LASTFM_FROM).all<{ id: string; baseline_after: number }>();
  const changedIds = new Set(changed.results.map((row) => row.id));
  if (changedIds.size > 0) await invalidateHistoricalMonthsFrom(env.DB);
  const afterById = new Map(changed.results.map((row) => [row.id, Number(row.baseline_after)]));

  return result(before.items.flatMap((item) => {
    if (!changedIds.has(item.track_id)) return [];
    const baselineAfter = afterById.get(item.track_id) ?? item.baseline_after;
    const increment = baselineAfter - item.baseline_before;
    return increment > 0 ? [{ ...item, increment, baseline_after: baselineAfter }] : [];
  }));
}

// Data for the "Hôm nay" screen: recent scrobbles and plays per day of the current week.
import { SESSIONS_FORMULA_VERSION } from "../../shared/listening-sessions";
import { CALENDAR_FORMULA_VERSION } from "../../shared/musical-calendar";
import { ON_THIS_DAY_FORMULA_VERSION, onThisDayTargetDates } from "../../shared/on-this-day";
import {
  buildSongLifecycleTimeline,
  evaluateSongLifecycleAt,
  SONG_LIFECYCLE_FORMULA_VERSION,
  SONG_LIFECYCLE_META,
  type LifecycleDailyPoint,
  type SongLifecycleState,
} from "../../shared/song-lifecycle";
import {
  buildSecondChance,
  type SecondChanceContext,
  type SecondChanceTrackInput,
  type SecondChanceUserState,
} from "../../shared/second-chance";
import {
  mergeEmotionalTagsState,
  normalizeTagList,
  type EmotionalTagsState,
} from "../../shared/emotional-tags";
import {
  mergeMemoryAnchorsState,
  normalizeMemoryAnchor,
  type MemoryAnchorsState,
} from "../../shared/memory-anchors";
import {
  mergeArtistCountriesState,
  normalizeArtistKey,
  normalizeCountryCode,
  type ArtistCountriesState,
} from "../../shared/music-world-map";
import {
  computePersonalRecords,
  type PersonalRecordPlayRow,
  type PersonalRecordSnapshotRow,
} from "../../shared/personal-records";
import type { SimulatorTrackInput } from "../../shared/ranking-simulator";
import {
  buildMusicStory,
  mergeSavedStoriesState,
  type SavedStoriesState,
  type StoryPeriodKind,
} from "../../shared/music-story";
import { allTimeSql, type AllTimeMode } from "./alltime";
import { getAllTimeRankingSettings } from "./alltimeRankingSettings";
import { currentDataGeneration } from "./cache";
import { SLEEP_PREFIX, normalizeSleepContext } from "./sleepListening";
import type { Env } from "./index";

async function playRows(env: Env, options: { limit?: number; pendingOnly?: boolean }) {
  const pendingOnly = !!options.pendingOnly;
  const limit = Number.isSafeInteger(options.limit) && Number(options.limit) > 0 ? Number(options.limit) : null;
  const { results } = await env.DB.prepare(
    `WITH merged AS (
       SELECT p.*,
              CASE
                WHEN p.apple_music_event_id IS NOT NULL THEN 'M'
                WHEN p.source = 'native' AND (
                  p.lastfm_uts IS NOT NULL OR EXISTS (
                    SELECT 1 FROM plays l
                    WHERE l.source = 'lastfm'
                      AND lower(trim(l.artist)) = lower(trim(p.artist))
                      AND lower(trim(l.title)) = lower(trim(p.title))
                      AND COALESCE(l.lastfm_uts, l.played_at)
                          BETWEEN p.played_at - 180 AND p.played_at + 180
                  )
                ) THEN 'M'
                WHEN p.reconciliation_reviewed_at IS NOT NULL THEN 'O'
                WHEN p.source = 'lastfm' THEN 'L'
                ELSE 'N'
              END AS reconciliation_status
       FROM plays p
       WHERE p.source <> 'lastfm' OR (
         NOT EXISTS (
           SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
             AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
         ) AND NOT EXISTS (
           SELECT 1 FROM plays n WHERE n.source = 'native'
             AND lower(trim(n.artist)) = lower(trim(p.artist))
             AND lower(trim(n.title)) = lower(trim(p.title))
             AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                 AND COALESCE(p.lastfm_uts, p.played_at) + 180
         )
       )
     )
     SELECT p.id, p.source, p.played_at, p.play_date, p.hour, p.minute, p.title, p.artist, p.album,
            p.track_id, p.native_event_id, p.completed_at, p.native_device, p.apple_music_event_id,
            p.reconciliation_status, p.reconciliation_reviewed_at,
            t.title AS track_title, COALESCE(t.album_artist, t.artist) AS track_artist
     FROM merged p LEFT JOIN tracks t ON t.id = p.track_id
     ${pendingOnly ? `WHERE p.reconciliation_status IN ('N', 'L')
       AND p.played_at >= COALESCE(
         (SELECT CAST(value AS INTEGER) FROM sync_state WHERE key = 'play_reconciliation_started_at'),
         CAST(strftime('%s', 'now') AS INTEGER)
       )` : ""}
     ORDER BY p.played_at DESC, p.id DESC -- uses plays_played_at; rows without a time sort last
     ${limit ? "LIMIT ?1" : ""}`,
  )
    .bind(...(limit ? [limit] : []))
    .all();
  return results;
}

export async function recentPlays(env: Env, limit: number) {
  return playRows(env, { limit });
}

/** Observed canonical plays for a single Vietnam local date (YYYY-MM-DD), ordered chronologically. */
export async function dayPlays(env: Env, date: string) {
  const [playsRes, sleepRes] = await env.DB.batch<any>([
    env.DB.prepare(
      `WITH merged AS (
         SELECT p.*
         FROM plays p
         WHERE p.play_date = ?1
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                 AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
             ) AND NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native'
                 AND lower(trim(n.artist)) = lower(trim(p.artist))
                 AND lower(trim(n.title)) = lower(trim(p.title))
                 AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                     AND COALESCE(p.lastfm_uts, p.played_at) + 180
             )
           ))
       )
       SELECT p.id, p.source, p.played_at, p.completed_at, p.play_date, p.hour, p.minute,
              p.title, p.artist, p.album, p.track_id, p.native_event_id, p.native_device,
              t.title AS track_title, COALESCE(t.album_artist, t.artist) AS track_artist,
              t.album AS track_album, t.duration_s, t.apple_pid
       FROM merged p LEFT JOIN tracks t ON t.id = p.track_id
       ORDER BY CASE WHEN COALESCE(p.played_at, p.completed_at) IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(p.played_at, p.completed_at) ASC, p.id ASC`,
    ).bind(date),
    env.DB.prepare(
      `SELECT track_id, award_completed_at, evidence_json
       FROM bonus_events
       WHERE rule_type = 'sleep' AND award_local_date = ?1 AND revoked_at IS NULL`,
    ).bind(date),
  ]);

  const sleepByTrackAndTime = (sleepRes.results || []).map((row: any) => {
    let mode: "sleep" | "read" = "sleep";
    try {
      const ev = JSON.parse(String(row.evidence_json || "{}"));
      if (ev?.sleepMode === "read" || ev?.mode === "read") mode = "read";
    } catch {}
    return { trackId: String(row.track_id || ""), at: Number(row.award_completed_at) || 0, mode };
  });

  const rows = (playsRes.results || []).map((row: any) => {
    const ts = Number(row.completed_at || row.played_at || 0);
    const tid = String(row.track_id || "");
    const match = tid && ts > 0
      ? sleepByTrackAndTime.find(s => s.trackId === tid && Math.abs(s.at - ts) <= 600)
      : undefined;
    return {
      ...row,
      listening_context: match ? match.mode : "normal",
    };
  });

  return { date, rows };
}

/**
 * Canonical plays for a date range `[from, to]` (VN dates), automatically padded by 1 day on
 * each side (`from - 1` .. `to + 1`) so sessions crossing midnight at range boundaries are intact.
 * Used by F73 (Listening Sessions), F76 (Listening Mode Analytics), and Day Replay.
 */
export async function rangePlays(env: Env, from: string, to: string, asOf: string) {
  const queryFrom = addDays(from, -1);
  const queryTo = addDays(to, 1);
  const [playsRes, sleepSettingsRes] = await env.DB.batch<any>([
    env.DB.prepare(
      `WITH merged AS (
         SELECT p.*
         FROM plays p
         WHERE p.play_date BETWEEN ?1 AND ?2
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                 AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
             ) AND NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native'
                 AND lower(trim(n.artist)) = lower(trim(p.artist))
                 AND lower(trim(n.title)) = lower(trim(p.title))
                 AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                     AND COALESCE(p.lastfm_uts, p.played_at) + 180
             )
           ))
       )
       SELECT p.id, p.source, p.played_at, p.completed_at, p.play_date, p.hour, p.minute,
              p.title, p.artist, p.album, p.track_id, p.native_event_id, p.native_device,
              p.start_reason, p.source_position,
              t.title AS track_title, COALESCE(t.album_artist, t.artist) AS track_artist,
              t.album AS track_album, t.duration_s, t.apple_pid
       FROM merged p LEFT JOIN tracks t ON t.id = p.track_id
       ORDER BY CASE WHEN COALESCE(p.played_at, p.completed_at) IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(p.played_at, p.completed_at) ASC, p.id ASC
       LIMIT 50000`,
    ).bind(queryFrom, queryTo),
    env.DB.prepare(
      `SELECT key, value FROM settings WHERE key LIKE ?1`,
    ).bind(`${SLEEP_PREFIX}%`),
  ]);

  const sleepModeByPlayId = new Map<string, "sleep" | "read" | "work">();
  for (const s of sleepSettingsRes.results || []) {
    const key = String(s.key || "");
    if (!key.startsWith(SLEEP_PREFIX)) continue;
    const playId = key.slice(SLEEP_PREFIX.length);
    try {
      const parsed = JSON.parse(String(s.value || "{}"));
      if (parsed?.revokedAt) continue;
      const norm = normalizeSleepContext(parsed);
      if (norm?.mode === "read" || norm?.mode === "work" || norm?.mode === "sleep") {
        sleepModeByPlayId.set(playId, norm.mode);
      }
    } catch {}
  }

  const rows = (playsRes.results || []).map((row: any) => {
    const pid = String(row.id);
    const modeFromSetting = sleepModeByPlayId.get(pid);
    const listening_context = modeFromSetting ?? "normal";
    const has_intent =
      row.start_reason === "selected_play" ||
      (row.start_reason === "selected_play_from_here" && Number(row.source_position || 0) > 0);
    return {
      ...row,
      listening_context,
      has_intent,
    };
  });

  return {
    schemaVersion: 1,
    formulaVersion: SESSIONS_FORMULA_VERSION,
    asOf,
    timezone: "Asia/Ho_Chi_Minh",
    range: { from, to },
    queryRange: { from: queryFrom, to: queryTo },
    rows,
  };
}

/**
 * F83 Musical Calendar: single aggregated query per displayed month/year range.
 * Returns per-day play counts, nominal duration, distinct tracks, and top track for artwork.
 */
export async function calendarDays(
  env: Env,
  from: string,
  to: string,
  asOf: string,
  filters: { mode?: string | null; q?: string | null; artist?: string | null; trackId?: string | null } = {},
) {
  const rawModeList = filters.mode
    ? filters.mode
        .split(",")
        .map(s => s.trim())
        .filter(s => ["normal", "sleep", "read", "work"].includes(s))
    : [];
  const modeSet = rawModeList.length > 0 && rawModeList.length < 4 ? new Set(rawModeList) : null;
  const qFilter = filters.q ? filters.q.trim().toLocaleLowerCase() : "";
  const artistFilter = filters.artist ? filters.artist.trim().toLocaleLowerCase() : "";
  const trackFilter = filters.trackId ? filters.trackId.trim() : "";

  const whereParts: string[] = ["p.play_date BETWEEN ?1 AND ?2"];
  const binds: any[] = [from, to];
  if (trackFilter) {
    binds.push(trackFilter);
    whereParts.push(`p.track_id = ?${binds.length}`);
  }
  if (artistFilter) {
    binds.push(artistFilter);
    whereParts.push(`lower(trim(COALESCE(t.album_artist, t.artist, p.artist))) = ?${binds.length}`);
  }
  if (qFilter) {
    binds.push(`%${qFilter}%`);
    const idx = binds.length;
    whereParts.push(
      `(lower(COALESCE(t.title, p.title, '')) LIKE ?${idx} OR lower(COALESCE(t.album_artist, t.artist, p.artist, '')) LIKE ?${idx} OR lower(COALESCE(t.album, p.album, '')) LIKE ?${idx})`,
    );
  }

  const mergedCte = `
    WITH merged AS (
      SELECT p.id, p.play_date, p.played_at, p.track_id,
             COALESCE(t.title, p.title) AS title,
             COALESCE(t.album_artist, t.artist, p.artist) AS artist,
             COALESCE(t.duration_s, 0) AS duration_s
      FROM plays p
      LEFT JOIN tracks t ON t.id = p.track_id
      WHERE ${whereParts.join(" AND ")}
        AND (p.source <> 'lastfm' OR (
          NOT EXISTS (
            SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
              AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
          ) AND NOT EXISTS (
            SELECT 1 FROM plays n WHERE n.source = 'native'
              AND lower(trim(n.artist)) = lower(trim(p.artist))
              AND lower(trim(n.title)) = lower(trim(p.title))
              AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                  AND COALESCE(p.lastfm_uts, p.played_at) + 180
          )
        ))
    )`;

  // Fast path: 1 aggregated SQL query when no mode filter (or all 4 modes) is active
  if (!modeSet) {
    const { results } = await env.DB.prepare(
      `${mergedCte},
       daily AS (
         SELECT play_date AS date,
                COUNT(*) AS plays,
                SUM(CASE WHEN duration_s > 0 THEN duration_s ELSE 0 END) AS duration_s,
                COUNT(DISTINCT COALESCE(track_id, lower(artist) || char(31) || lower(title))) AS distinct_tracks
         FROM merged
         GROUP BY play_date
       ),
       track_day AS (
         SELECT play_date AS date,
                track_id,
                MAX(title) AS title,
                MAX(artist) AS artist,
                COUNT(*) AS cnt,
                MAX(COALESCE(played_at, 0)) AS last_ts,
                ROW_NUMBER() OVER (
                  PARTITION BY play_date
                  ORDER BY COUNT(*) DESC, CASE WHEN track_id IS NOT NULL THEN 1 ELSE 0 END DESC, MAX(COALESCE(played_at, 0)) DESC
                ) AS rn
         FROM merged
         GROUP BY play_date, COALESCE(track_id, lower(artist) || char(31) || lower(title))
       )
       SELECT d.date, d.plays, d.duration_s, d.distinct_tracks,
              td.track_id AS top_track_id, td.title AS top_title, td.artist AS top_artist
       FROM daily d
       LEFT JOIN track_day td ON td.date = d.date AND td.rn = 1
       ORDER BY d.date ASC`,
    ).bind(...binds).all<any>();

    return {
      schemaVersion: 1,
      formulaVersion: CALENDAR_FORMULA_VERSION,
      asOf,
      range: { from, to },
      days: (results || []).map((r: any) => ({
        date: String(r.date),
        plays: Number(r.plays || 0),
        durationSeconds: Number(r.duration_s || 0),
        distinctTracks: Number(r.distinct_tracks || 0),
        topTrackId: r.top_track_id ? String(r.top_track_id) : null,
        topTitle: r.top_title ? String(r.top_title) : null,
        topArtist: r.top_artist ? String(r.top_artist) : null,
      })),
    };
  }

  // Mode-filtered path: batch plays + sleep-play settings in 1 round-trip
  const [playsRes, sleepRes] = await env.DB.batch<any>([
    env.DB.prepare(`${mergedCte} SELECT id, play_date, track_id, title, artist, duration_s FROM merged ORDER BY play_date ASC`).bind(...binds),
    env.DB.prepare(`SELECT key, value FROM settings WHERE key LIKE ?1`).bind(`${SLEEP_PREFIX}%`),
  ]);

  const sleepModeByPlayId = new Map<string, "sleep" | "read" | "work">();
  for (const s of sleepRes.results || []) {
    const key = String(s.key || "");
    if (!key.startsWith(SLEEP_PREFIX)) continue;
    const playId = key.slice(SLEEP_PREFIX.length);
    try {
      const parsed = JSON.parse(String(s.value || "{}"));
      if (parsed?.revokedAt) continue;
      const norm = normalizeSleepContext(parsed);
      if (norm?.mode === "read" || norm?.mode === "work" || norm?.mode === "sleep") {
        sleepModeByPlayId.set(playId, norm.mode);
      }
    } catch {}
  }

  const byDate = new Map<string, {
    plays: number;
    durationSeconds: number;
    tracks: Map<string, { trackId: string | null; title: string; artist: string; cnt: number }>;
  }>();

  for (const row of playsRes.results || []) {
    const mode = sleepModeByPlayId.get(String(row.id)) ?? "normal";
    if (!modeSet.has(mode)) continue;
    const date = String(row.play_date);
    let bucket = byDate.get(date);
    if (!bucket) {
      bucket = { plays: 0, durationSeconds: 0, tracks: new Map() };
      byDate.set(date, bucket);
    }
    bucket.plays += 1;
    const dur = Number(row.duration_s || 0);
    if (dur > 0) bucket.durationSeconds += dur;
    const tid = row.track_id ? String(row.track_id) : null;
    const title = String(row.title || "");
    const artist = String(row.artist || "");
    const tk = tid || `${artist.toLocaleLowerCase()}\u001f${title.toLocaleLowerCase()}`;
    const prev = bucket.tracks.get(tk);
    if (prev) prev.cnt += 1;
    else bucket.tracks.set(tk, { trackId: tid, title, artist, cnt: 1 });
  }

  const days = [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, b]) => {
      let top: { trackId: string | null; title: string; artist: string; cnt: number } | null = null;
      for (const tr of b.tracks.values()) {
        if (!top || tr.cnt > top.cnt || (tr.cnt === top.cnt && tr.trackId && !top.trackId)) top = tr;
      }
      return {
        date,
        plays: b.plays,
        durationSeconds: b.durationSeconds,
        distinctTracks: b.tracks.size,
        topTrackId: top?.trackId ?? null,
        topTitle: top?.title ?? null,
        topArtist: top?.artist ?? null,
      };
    });

  return {
    schemaVersion: 1,
    formulaVersion: CALENDAR_FORMULA_VERSION,
    asOf,
    range: { from, to },
    days,
  };
}

/**
 * F82 On This Day: fetch canonical plays for exact matching previous-year ISO dates
 * using `play_date IN (...)` (index-backed), plus each track's earliest recorded play_date.
 */
export async function onThisDayPlays(env: Env, anchorDate: string, asOf: string, includeRecent = false) {
  const targetDates = onThisDayTargetDates(anchorDate, undefined, { includeRecent });
  if (!targetDates.length) {
    return {
      schemaVersion: 1,
      formulaVersion: ON_THIS_DAY_FORMULA_VERSION,
      asOf,
      anchorDate,
      targetDates,
      rows: [],
    };
  }

  const placeholders = targetDates.map((_, i) => `?${i + 1}`).join(",");
  const [playsRes, firstDatesRes] = await env.DB.batch<any>([
    env.DB.prepare(
      `WITH merged AS (
         SELECT p.*
         FROM plays p
         WHERE p.play_date IN (${placeholders})
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                 AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
             ) AND NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native'
                 AND lower(trim(n.artist)) = lower(trim(p.artist))
                 AND lower(trim(n.title)) = lower(trim(p.title))
                 AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                     AND COALESCE(p.lastfm_uts, p.played_at) + 180
             )
           ))
       )
       SELECT p.id, p.source, p.played_at, p.completed_at, p.play_date,
              p.title, p.artist, p.album, p.track_id,
              t.title AS track_title, COALESCE(t.album_artist, t.artist) AS track_artist,
              t.album AS track_album, t.duration_s, t.apple_pid,
              COALESCE(t.plays_to_12_2024, 0) AS plays_to_12_2024
       FROM merged p
       LEFT JOIN tracks t ON t.id = p.track_id
       ORDER BY p.play_date DESC,
                CASE WHEN COALESCE(p.played_at, p.completed_at) IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(p.played_at, p.completed_at) ASC,
                p.id ASC`,
    ).bind(...targetDates),
    env.DB.prepare(
      `SELECT track_id, MIN(play_date) AS first_play_date
       FROM plays
       WHERE track_id IN (
         SELECT DISTINCT track_id FROM plays WHERE play_date IN (${placeholders}) AND track_id IS NOT NULL
       )
       GROUP BY track_id`,
    ).bind(...targetDates),
  ]);

  const firstByTrack = new Map<string, string>();
  for (const r of firstDatesRes.results || []) {
    if (r.track_id && r.first_play_date) firstByTrack.set(String(r.track_id), String(r.first_play_date));
  }

  const rows = (playsRes.results || []).map((row: any) => ({
    ...row,
    first_play_date: row.track_id ? (firstByTrack.get(String(row.track_id)) ?? null) : null,
  }));

  return {
    schemaVersion: 1,
    formulaVersion: ON_THIS_DAY_FORMULA_VERSION,
    asOf,
    anchorDate,
    targetDates,
    rows,
  };
}

/**
 * Monthly throwback ("Tháng này năm trước"): aggregate the same calendar month (1..12)
 * across all previous years from 2024-04 onward in 1 DB batch.
 */
export async function onThisMonthSummary(env: Env, anchorYear: number, month: number, asOf: string) {
  const mm = String(month).padStart(2, "0");
  const targetMonths: string[] = [];
  for (let y = anchorYear - 1; y >= 2024; y--) {
    const ym = `${y}-${mm}`;
    if (ym < "2024-04") continue;
    targetMonths.push(ym);
  }
  if (!targetMonths.length) {
    return { schemaVersion: 1, asOf, anchorYear, month, months: [] };
  }

  const ymConditions = targetMonths.map((_, i) => `substr(p.play_date, 1, 7) = ?${i + 1}`).join(" OR ");
  const [summaryRes, artistRes, trackRes] = await env.DB.batch<any>([
    env.DB.prepare(
      `WITH merged AS (
         SELECT p.play_date, substr(p.play_date, 1, 7) AS ym, p.track_id,
                COALESCE(t.title, p.title) AS title,
                COALESCE(t.album_artist, t.artist, p.artist) AS artist,
                COALESCE(t.duration_s, 0) AS duration_s
         FROM plays p
         LEFT JOIN tracks t ON t.id = p.track_id
         WHERE (${ymConditions})
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                 AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
             ) AND NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native'
                 AND lower(trim(n.artist)) = lower(trim(p.artist))
                 AND lower(trim(n.title)) = lower(trim(p.title))
                 AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                     AND COALESCE(p.lastfm_uts, p.played_at) + 180
             )
           ))
       )
       SELECT ym,
              COUNT(*) AS play_count,
              COUNT(DISTINCT play_date) AS active_days,
              COUNT(DISTINCT COALESCE(track_id, lower(artist) || char(31) || lower(title))) AS distinct_tracks,
              SUM(CASE WHEN duration_s > 0 THEN duration_s ELSE 0 END) AS duration_s
       FROM merged
       GROUP BY ym
       ORDER BY ym DESC`,
    ).bind(...targetMonths),
    env.DB.prepare(
      `WITH merged AS (
         SELECT substr(p.play_date, 1, 7) AS ym,
                COALESCE(t.album_artist, t.artist, p.artist) AS artist,
                COALESCE(t.duration_s, 0) AS duration_s
         FROM plays p
         LEFT JOIN tracks t ON t.id = p.track_id
         WHERE (${ymConditions})
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                 AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
             ) AND NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native'
                 AND lower(trim(n.artist)) = lower(trim(p.artist))
                 AND lower(trim(n.title)) = lower(trim(p.title))
                 AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                     AND COALESCE(p.lastfm_uts, p.played_at) + 180
             )
           ))
       ),
       ranked AS (
         SELECT ym, artist, COUNT(*) AS cnt, SUM(CASE WHEN duration_s > 0 THEN duration_s ELSE 0 END) AS dur,
                ROW_NUMBER() OVER (PARTITION BY ym ORDER BY COUNT(*) DESC, SUM(CASE WHEN duration_s > 0 THEN duration_s ELSE 0 END) DESC, artist ASC) AS rn
         FROM merged
         GROUP BY ym, artist
       )
       SELECT ym, artist, cnt, dur FROM ranked WHERE rn = 1`,
    ).bind(...targetMonths),
    env.DB.prepare(
      `WITH merged AS (
         SELECT p.play_date, substr(p.play_date, 1, 7) AS ym, p.track_id,
                COALESCE(t.title, p.title) AS title,
                COALESCE(t.album_artist, t.artist, p.artist) AS artist,
                COALESCE(t.album, p.album) AS album,
                t.apple_pid,
                COALESCE(t.duration_s, 0) AS duration_s,
                COALESCE(t.plays_to_12_2024, 0) AS plays_to_12_2024
         FROM plays p
         LEFT JOIN tracks t ON t.id = p.track_id
         WHERE (${ymConditions})
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                 AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
             ) AND NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native'
                 AND lower(trim(n.artist)) = lower(trim(p.artist))
                 AND lower(trim(n.title)) = lower(trim(p.title))
                 AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                     AND COALESCE(p.lastfm_uts, p.played_at) + 180
             )
           ))
       ),
       ranked AS (
         SELECT ym,
                COALESCE(track_id, lower(artist) || char(31) || lower(title)) AS tkey,
                MAX(track_id) AS track_id,
                MAX(title) AS title,
                MAX(artist) AS artist,
                MAX(album) AS album,
                MAX(apple_pid) AS apple_pid,
                MAX(plays_to_12_2024) AS plays_to_12_2024,
                COUNT(*) AS cnt,
                SUM(CASE WHEN duration_s > 0 THEN duration_s ELSE 0 END) AS dur,
                ROW_NUMBER() OVER (
                  PARTITION BY ym
                  ORDER BY COUNT(*) DESC, SUM(CASE WHEN duration_s > 0 THEN duration_s ELSE 0 END) DESC, COALESCE(track_id, MAX(title)) ASC
                ) AS rn
         FROM merged
         GROUP BY ym, COALESCE(track_id, lower(artist) || char(31) || lower(title))
       )
       SELECT r.ym, r.track_id, r.title, r.artist, r.album, r.apple_pid, r.plays_to_12_2024, r.cnt, r.dur,
              (SELECT substr(MIN(p2.play_date), 1, 7) FROM plays p2 WHERE p2.track_id = r.track_id) AS first_ym
       FROM ranked r
       WHERE r.rn <= 10
       ORDER BY r.ym DESC, r.rn ASC`,
    ).bind(...targetMonths),
  ]);

  const artistByYm = new Map<string, { name: string; playCount: number; durationSeconds: number }>();
  for (const r of artistRes.results || []) {
    artistByYm.set(String(r.ym), {
      name: String(r.artist || ""),
      playCount: Number(r.cnt || 0),
      durationSeconds: Number(r.dur || 0),
    });
  }

  const tracksByYm = new Map<string, any[]>();
  for (const r of trackRes.results || []) {
    const ym = String(r.ym);
    const list = tracksByYm.get(ym) || [];
    const firstYm = r.first_ym ? String(r.first_ym) : null;
    const baseline = Number(r.plays_to_12_2024 || 0);
    const firstTag = firstYm === ym ? (baseline === 0 ? "first-listen" : "first-recorded") : null;
    list.push({
      trackId: r.track_id ? String(r.track_id) : null,
      title: String(r.title || ""),
      artist: String(r.artist || ""),
      album: r.album ? String(r.album) : undefined,
      persistentId: r.apple_pid ? String(r.apple_pid) : undefined,
      playCount: Number(r.cnt || 0),
      durationSeconds: Number(r.dur || 0),
      firstTag,
    });
    tracksByYm.set(ym, list);
  }

  const months = (summaryRes.results || []).map((r: any) => {
    const ym = String(r.ym);
    const year = Number(ym.slice(0, 4));
    const diff = Math.max(1, anchorYear - year);
    const allTop = tracksByYm.get(ym) || [];
    return {
      ym,
      year,
      month,
      yearsAgo: diff,
      label: `${diff} năm trước`,
      playCount: Number(r.play_count || 0),
      activeDays: Number(r.active_days || 0),
      distinctTracks: Number(r.distinct_tracks || 0),
      totalDurationSeconds: Number(r.duration_s || 0),
      topArtist: artistByYm.get(ym) ?? null,
      topTracks: allTop.slice(0, 3),
      replayTracks: allTop,
    };
  });

  return {
    schemaVersion: 1,
    asOf,
    anchorYear,
    month,
    months,
  };
}

/**
 * Canonical plays for F56 Current Affinity across a 90-day window `[asOf - 89 .. asOf]`
 * (covers W30, P30, and previous-period P30 for apples-to-apples delta comparison).
 * Strictly read-only and independent of `bonus_events`.
 */
export async function currentAffinityPlays(env: Env, asOf: string) {
  const anchorMs = Date.parse(`${asOf}T00:00:00Z`);
  const fromDate = Number.isFinite(anchorMs)
    ? new Date(anchorMs - 89 * 86_400_000).toISOString().slice(0, 10)
    : asOf;

  const { results } = await env.DB.prepare(
    `SELECT p.id, p.track_id, p.source, p.played_at, p.completed_at, p.play_date,
            p.start_reason, p.source_position,
            COALESCE(t.title, p.title) AS track_title,
            COALESCE(t.album_artist, t.artist, p.artist) AS track_artist,
            COALESCE(t.album, p.album) AS track_album,
            t.apple_pid,
            COALESCE(t.duration_s, 0) AS duration_s,
            COALESCE(t.rank_weight, 1) AS rank_weight
     FROM plays p
     LEFT JOIN tracks t ON t.id = p.track_id
     WHERE p.play_date >= ?1 AND p.play_date <= ?2
       AND (p.source <> 'lastfm' OR (
         NOT EXISTS (
           SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
             AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
         ) AND NOT EXISTS (
           SELECT 1 FROM plays n WHERE n.source = 'native'
             AND lower(trim(n.artist)) = lower(trim(p.artist))
             AND lower(trim(n.title)) = lower(trim(p.title))
             AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                 AND COALESCE(p.lastfm_uts, p.played_at) + 180
         )
       ))
     ORDER BY p.play_date DESC, COALESCE(p.completed_at, p.played_at) DESC, p.id DESC
     LIMIT 25000`,
  )
    .bind(fromDate, asOf)
    .all<any>();

  return {
    schemaVersion: 1,
    asOf,
    from: fromDate,
    to: asOf,
    earliestDataDate: "2024-04-01",
    rows: results || [],
  };
}

/**
 * F49 Song Lifecycle snapshot (library-wide at `asOf`) or full on-demand timeline for a single `entityId`.
 * Aggregates at `track_id × play_date` before evaluation so there is no Cartesian explosion and zero bonus dependency.
 */
export async function songLifecycleQuery(env: Env, asOf: string, entityId?: string | null) {
  if (entityId) {
    const [trackRow, dayRes] = await env.DB.batch<any>([
      env.DB.prepare(
        `SELECT id, title, COALESCE(album_artist, artist) AS artist, album, apple_pid, duration_s, COALESCE(plays_to_12_2024, 0) AS plays_to_12_2024
         FROM tracks WHERE id = ?1`,
      ).bind(entityId),
      env.DB.prepare(
        `SELECT p.play_date, COUNT(*) AS cnt
         FROM plays p
         WHERE p.track_id = ?1 AND p.play_date <= ?2
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                 AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
             ) AND NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native'
                 AND lower(trim(n.artist)) = lower(trim(p.artist))
                 AND lower(trim(n.title)) = lower(trim(p.title))
                 AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                     AND COALESCE(p.lastfm_uts, p.played_at) + 180
             )
           ))
         GROUP BY p.play_date
         ORDER BY p.play_date ASC`,
      ).bind(entityId, asOf),
    ]);

    const t = trackRow.results?.[0];
    const points: LifecycleDailyPoint[] = (dayRes.results || []).map((r: any) => ({
      date: String(r.play_date),
      plays: Number(r.cnt || 0),
    }));
    const timeline = buildSongLifecycleTimeline(points, asOf, {
      baselinePlays: Number(t?.plays_to_12_2024 || 0),
      earliestDataDate: "2024-04-01",
    });

    return {
      schemaVersion: 1,
      kind: "song",
      entityId,
      asOf,
      formulaVersion: SONG_LIFECYCLE_FORMULA_VERSION,
      timeline,
    };
  }

  const { results } = await env.DB.prepare(
    `SELECT p.track_id, p.play_date, COUNT(*) AS cnt,
            MAX(COALESCE(t.title, p.title)) AS title,
            MAX(COALESCE(t.album_artist, t.artist, p.artist)) AS artist,
            MAX(COALESCE(t.album, p.album)) AS album,
            MAX(t.apple_pid) AS apple_pid,
            MAX(COALESCE(t.duration_s, 0)) AS duration_s,
            MAX(COALESCE(t.plays_to_12_2024, 0)) AS plays_to_12_2024
     FROM plays p
     LEFT JOIN tracks t ON t.id = p.track_id
     WHERE p.track_id IS NOT NULL AND p.play_date <= ?1
       AND (p.source <> 'lastfm' OR (
         NOT EXISTS (
           SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
             AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
         ) AND NOT EXISTS (
           SELECT 1 FROM plays n WHERE n.source = 'native'
             AND lower(trim(n.artist)) = lower(trim(p.artist))
             AND lower(trim(n.title)) = lower(trim(p.title))
             AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                 AND COALESCE(p.lastfm_uts, p.played_at) + 180
         )
       ))
     GROUP BY p.track_id, p.play_date
     ORDER BY p.track_id ASC, p.play_date ASC`,
  )
    .bind(asOf)
    .all<any>();

  const byTrack = new Map<
    string,
    {
      trackId: string;
      title: string;
      artist: string;
      album?: string;
      persistentId?: string;
      durationSeconds: number;
      baselinePlays: number;
      points: LifecycleDailyPoint[];
    }
  >();

  for (const r of results || []) {
    const tid = String(r.track_id);
    let entry = byTrack.get(tid);
    if (!entry) {
      entry = {
        trackId: tid,
        title: String(r.title || ""),
        artist: String(r.artist || ""),
        album: r.album ? String(r.album) : undefined,
        persistentId: r.apple_pid ? String(r.apple_pid) : undefined,
        durationSeconds: Number(r.duration_s || 0),
        baselinePlays: Number(r.plays_to_12_2024 || 0),
        points: [],
      };
      byTrack.set(tid, entry);
    }
    entry.points.push({ date: String(r.play_date), plays: Number(r.cnt || 0) });
  }

  const countsByState: Record<SongLifecycleState, number> = {
    obsession: 0,
    peak: 0,
    growing: 0,
    revival: 0,
    discovery: 0,
    evergreen: 0,
    stable: 0,
    cooling: 0,
    dormant: 0,
    unclassified: 0,
  };

  const cutoff7d = new Date(Date.parse(`${asOf}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
  const cutoff15d = new Date(Date.parse(`${asOf}T00:00:00Z`) - 14 * 86400000).toISOString().slice(0, 10);
  const cutoff30d = new Date(Date.parse(`${asOf}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10);
  const cutoffPrev30d = new Date(Date.parse(`${asOf}T00:00:00Z`) - 59 * 86400000).toISOString().slice(0, 10);
  const cutoffMonth = `${asOf.slice(0, 7)}-01`;

  const { results: effRows } = await env.DB.prepare(
    `SELECT track_id,
            SUM(CASE WHEN play_date >= ?2 THEN play_milli ELSE 0 END) / 1000.0 AS eff_7d,
            SUM(CASE WHEN play_date >= ?3 THEN play_milli ELSE 0 END) / 1000.0 AS eff_15d,
            SUM(CASE WHEN play_date >= ?4 THEN play_milli ELSE 0 END) / 1000.0 AS eff_30d,
            SUM(CASE WHEN play_date >= ?5 AND play_date < ?4 THEN play_milli ELSE 0 END) / 1000.0 AS eff_prev30d,
            SUM(CASE WHEN play_date >= ?6 THEN play_milli ELSE 0 END) / 1000.0 AS eff_month,
            SUM(play_milli) / 1000.0 AS eff_all
     FROM effective_plays
     WHERE track_id IS NOT NULL AND play_date <= ?1
     GROUP BY track_id`
  )
    .bind(asOf, cutoff7d, cutoff15d, cutoff30d, cutoffPrev30d, cutoffMonth)
    .all<{
      track_id: string;
      eff_7d: number;
      eff_15d: number;
      eff_30d: number;
      eff_prev30d: number;
      eff_month: number;
      eff_all: number;
    }>();

  const round1 = (v: number) => Math.round(v * 10) / 10;
  const effByTrack = new Map<
    string,
    { eff7d: number; eff15d: number; eff30d: number; effPrev30d: number; effMonth: number; effAll: number }
  >();
  for (const er of effRows || []) {
    effByTrack.set(String(er.track_id), {
      eff7d: round1(Number(er.eff_7d || 0)),
      eff15d: round1(Number(er.eff_15d || 0)),
      eff30d: round1(Number(er.eff_30d || 0)),
      effPrev30d: round1(Number(er.eff_prev30d || 0)),
      effMonth: round1(Number(er.eff_month || 0)),
      effAll: round1(Number(er.eff_all || 0)),
    });
  }

  const items: any[] = [];
  for (const entry of byTrack.values()) {
    const snap = evaluateSongLifecycleAt(entry.points, asOf, {
      baselinePlays: entry.baselinePlays,
      earliestDataDate: "2024-04-01",
    });
    if (!snap) continue;
    let plays7d = 0;
    let plays15d = 0;
    let playsMonth = 0;
    let playsAll = entry.baselinePlays || 0;
    for (const pt of entry.points) {
      playsAll += pt.plays;
      if (pt.date >= cutoff7d) plays7d += pt.plays;
      if (pt.date >= cutoff15d) plays15d += pt.plays;
      if (pt.date >= cutoffMonth) playsMonth += pt.plays;
    }
    const eff = effByTrack.get(entry.trackId);
    countsByState[snap.state] += 1;
    items.push({
      trackId: entry.trackId,
      title: entry.title,
      plays7d,
      plays15d,
      playsMonth,
      playsAll,
      eff7d: eff ? eff.eff7d : plays7d,
      eff15d: eff ? eff.eff15d : plays15d,
      eff30d: eff ? eff.eff30d : snap.n,
      effPrev30d: eff ? eff.effPrev30d : snap.p,
      effMonth: eff ? eff.effMonth : playsMonth,
      effAll: eff ? round1((entry.baselinePlays || 0) + eff.effAll) : playsAll,
      artist: entry.artist,
      album: entry.album,
      persistentId: entry.persistentId,
      durationSeconds: entry.durationSeconds,
      ...snap,
    });
  }

  items.sort(
    (a, b) =>
      SONG_LIFECYCLE_META[a.state as SongLifecycleState].order -
        SONG_LIFECYCLE_META[b.state as SongLifecycleState].order ||
      b.n - a.n ||
      b.a - a.a ||
      b.lastPlayDate.localeCompare(a.lastPlayDate) ||
      a.trackId.localeCompare(b.trackId),
  );

  return {
    schemaVersion: 1,
    kind: "song",
    asOf,
    formulaVersion: SONG_LIFECYCLE_FORMULA_VERSION,
    totalTracks: items.length,
    countsByState,
    items,
  };
}

const SECOND_CHANCE_STATE_KEY = "second-chance:state:v1";

function parseSecondChanceState(raw: unknown): SecondChanceUserState {
  if (typeof raw !== "string" || !raw.trim()) {
    return { hiddenTrackIds: [], snoozedUntilByTrackId: {} };
  }
  try {
    const parsed = JSON.parse(raw);
    const hiddenTrackIds: string[] = Array.isArray(parsed?.hiddenTrackIds)
      ? Array.from(new Set<string>(parsed.hiddenTrackIds.map((x: any) => String(x)).filter(Boolean)))
      : [];
    const snoozedUntilByTrackId: Record<string, string> = {};
    if (parsed?.snoozedUntilByTrackId && typeof parsed.snoozedUntilByTrackId === "object") {
      for (const [k, v] of Object.entries(parsed.snoozedUntilByTrackId)) {
        if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
          snoozedUntilByTrackId[String(k)] = v;
        }
      }
    }
    return { hiddenTrackIds, snoozedUntilByTrackId };
  } catch {
    return { hiddenTrackIds: [], snoozedUntilByTrackId: {} };
  }
}

export async function saveSecondChanceState(env: Env, input: Partial<SecondChanceUserState>) {
  const hiddenTrackIds: string[] = Array.isArray(input?.hiddenTrackIds)
    ? Array.from(new Set<string>(input.hiddenTrackIds.map(x => String(x)).filter(Boolean)))
    : [];
  const snoozedUntilByTrackId: Record<string, string> = {};
  if (input?.snoozedUntilByTrackId && typeof input.snoozedUntilByTrackId === "object") {
    for (const [k, v] of Object.entries(input.snoozedUntilByTrackId)) {
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        snoozedUntilByTrackId[String(k)] = v;
      }
    }
  }
  const state: SecondChanceUserState = { hiddenTrackIds, snoozedUntilByTrackId };
  await env.DB.prepare(
    `INSERT INTO settings(key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
    .bind(SECOND_CHANCE_STATE_KEY, JSON.stringify(state))
    .run();
  return { ok: true, state };
}

/**
 * F78 Second Chance — strictly read-only query returning tracks with exactly 1 canonical play
 * at least 30 days before `asOf`, enriched with 5-star album count, Top 20 90d artists, and
 * first-play Work/Read/Sleep context.
 */
export async function secondChanceQuery(env: Env, asOf: string) {
  const [onePlayRes, topArtistsRes, fiveStarAlbumsRes, sleepRes, stateRes] = await env.DB.batch<any>([
    env.DB.prepare(
      `WITH canonical AS (
         SELECT p.id, p.track_id, p.play_date
         FROM plays p
         WHERE p.track_id IS NOT NULL AND p.play_date <= ?1
           AND (p.source <> 'lastfm' OR (
             NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                 AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
             ) AND NOT EXISTS (
               SELECT 1 FROM plays n WHERE n.source = 'native'
                 AND lower(trim(n.artist)) = lower(trim(p.artist))
                 AND lower(trim(n.title)) = lower(trim(p.title))
                 AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                     AND COALESCE(p.lastfm_uts, p.played_at) + 180
             )
           ))
       ),
       per_track AS (
         SELECT track_id, COUNT(*) AS cnt, MAX(play_date) AS only_play_date, MAX(id) AS only_play_id
         FROM canonical
         GROUP BY track_id
         HAVING COUNT(*) = 1
       )
       SELECT pt.track_id, pt.only_play_date, pt.only_play_id,
              t.title, COALESCE(t.album_artist, t.artist) AS artist, t.album,
              t.apple_pid, COALESCE(t.duration_s, 0) AS duration_s,
              COALESCE(t.plays_to_12_2024, 0) AS plays_to_12_2024,
              COALESCE(t.apple_plays, 0) AS apple_plays,
              COALESCE(t.my_rating, 0) AS my_rating,
              COALESCE(t.comments, '') AS comments,
              COALESCE(t.in_library, 1) AS in_library,
              t.date_added
       FROM per_track pt
       JOIN tracks t ON t.id = pt.track_id
       WHERE COALESCE(t.in_library, 1) != 0
         AND t.apple_pid IS NOT NULL AND trim(t.apple_pid) <> ''
         AND COALESCE(t.plays_to_12_2024, 0) = 0
         AND COALESCE(t.apple_plays, 0) <= 1
         AND COALESCE(t.comments, '') NOT LIKE '%Archive%'
         AND pt.only_play_date <= date(?1, '-30 days')`,
    ).bind(asOf),
    env.DB.prepare(
      `SELECT COALESCE(t.album_artist, t.artist, p.artist) AS artist, COUNT(*) AS cnt
       FROM plays p
       LEFT JOIN tracks t ON t.id = p.track_id
       WHERE p.play_date >= date(?1, '-89 days') AND p.play_date <= ?1
         AND (p.source <> 'lastfm' OR (
           NOT EXISTS (
             SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
               AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
           ) AND NOT EXISTS (
             SELECT 1 FROM plays n WHERE n.source = 'native'
               AND lower(trim(n.artist)) = lower(trim(p.artist))
               AND lower(trim(n.title)) = lower(trim(p.title))
               AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                   AND COALESCE(p.lastfm_uts, p.played_at) + 180
           )
         ))
       GROUP BY COALESCE(t.album_artist, t.artist, p.artist)
       ORDER BY cnt DESC, artist ASC
       LIMIT 20`,
    ).bind(asOf),
    env.DB.prepare(
      `SELECT lower(trim(COALESCE(album_artist, artist))) || char(31) || lower(trim(album)) AS akey,
              COUNT(*) AS five_star_cnt
       FROM tracks
       WHERE COALESCE(my_rating, 0) >= 90
         AND album IS NOT NULL AND trim(album) <> ''
       GROUP BY akey`,
    ),
    env.DB.prepare(`SELECT key, value FROM settings WHERE key LIKE ?1`).bind(`${SLEEP_PREFIX}%`),
    env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`).bind(SECOND_CHANCE_STATE_KEY),
  ]);

  const top20Artists = new Set<string>(
    (topArtistsRes.results || []).map((r: any) => String(r.artist || "").trim().toLocaleLowerCase()).filter(Boolean),
  );

  const albumFiveStarCounts = new Map<string, number>();
  for (const r of fiveStarAlbumsRes.results || []) {
    albumFiveStarCounts.set(String(r.akey || ""), Number(r.five_star_cnt || 0));
  }

  const sleepContextByPlayId = new Map<string, SecondChanceContext>();
  for (const r of sleepRes.results || []) {
    const key = String(r.key || "");
    if (!key.startsWith(SLEEP_PREFIX)) continue;
    const playId = key.slice(SLEEP_PREFIX.length);
    try {
      const parsed = JSON.parse(String(r.value || "{}"));
      const norm = normalizeSleepContext(parsed);
      const mode = norm?.mode;
      if (mode === "work" || mode === "read" || mode === "sleep") {
        sleepContextByPlayId.set(playId, mode);
      }
    } catch {}
  }

  const userState = parseSecondChanceState(stateRes.results?.[0]?.value);

  const candidates: SecondChanceTrackInput[] = (onePlayRes.results || []).map((r: any) => {
    const artist = String(r.artist || "").trim();
    const album = r.album ? String(r.album).trim() : "";
    const akey = album ? `${artist.toLocaleLowerCase()}\u001f${album.toLocaleLowerCase()}` : "";
    const totalFiveStarInAlbum = akey ? albumFiveStarCounts.get(akey) || 0 : 0;
    const selfFiveStar = Number(r.my_rating || 0) >= 90 ? 1 : 0;
    const albumFiveStarOthersCount = Math.max(0, totalFiveStarInAlbum - selfFiveStar);
    const playIdKey = String(r.only_play_id || "");
    const firstPlayContext: SecondChanceContext = sleepContextByPlayId.get(playIdKey) || "normal";
    const dateAdded = typeof r.date_added === "string" ? r.date_added.slice(0, 10) : "";

    return {
      trackId: String(r.track_id),
      title: String(r.title || ""),
      artist,
      album: album || undefined,
      persistentId: r.apple_pid ? String(r.apple_pid) : undefined,
      inLibrary: Number(r.in_library ?? 1) !== 0,
      disliked: false,
      archived: false,
      durationSeconds: Number(r.duration_s || 0),
      canonicalPlayCount: 1,
      baselinePlays: Number(r.plays_to_12_2024 || 0),
      onlyPlayDate: String(r.only_play_date || ""),
      firstPlayContext,
      albumFiveStarOthersCount,
      artistInTop20_90d: top20Artists.has(artist.toLocaleLowerCase()),
      hasVerifiedVocalistMatch: false,
      hasIncompleteOlderHistory: Boolean(dateAdded && dateAdded < "2024-04-01"),
    };
  });

  const result = buildSecondChance(asOf, candidates, userState, { limit: 10, maxPerArtist: 2 });

  return {
    schemaVersion: 1,
    state: userState,
    ...result,
  };
}

const EMOTIONAL_TAGS_KEY = "emotional-tags:v1";

function parseEmotionalTagsState(raw: unknown): EmotionalTagsState {
  if (typeof raw !== "string" || !raw.trim()) {
    return { version: 1, byTrackId: {} };
  }
  try {
    const parsed = JSON.parse(raw);
    const byTrackId: EmotionalTagsState["byTrackId"] = {};
    if (parsed?.byTrackId && typeof parsed.byTrackId === "object") {
      for (const [tid, rec] of Object.entries<any>(parsed.byTrackId)) {
        if (!tid || !rec || typeof rec !== "object") continue;
        byTrackId[tid] = {
          trackId: tid,
          tags: normalizeTagList(rec.tags),
          updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : new Date().toISOString(),
        };
      }
    }
    return { version: 1, byTrackId };
  } catch {
    return { version: 1, byTrackId: {} };
  }
}

export async function getEmotionalTags(env: Env) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`)
    .bind(EMOTIONAL_TAGS_KEY)
    .first<{ value?: string }>();
  return {
    schemaVersion: 1,
    state: parseEmotionalTagsState(row?.value),
  };
}

export async function upsertEmotionalTags(env: Env, incoming: EmotionalTagsState) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`)
    .bind(EMOTIONAL_TAGS_KEY)
    .first<{ value?: string }>();
  const existing = parseEmotionalTagsState(row?.value);
  const sanitizedIncoming = parseEmotionalTagsState(JSON.stringify(incoming || {}));
  const merged = mergeEmotionalTagsState(sanitizedIncoming, existing);
  await env.DB.prepare(
    `INSERT INTO settings(key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
    .bind(EMOTIONAL_TAGS_KEY, JSON.stringify(merged))
    .run();
  return { ok: true, state: merged };
}

const MEMORY_ANCHORS_KEY = "memory-anchors:v1";

function parseMemoryAnchorsState(raw: unknown): MemoryAnchorsState {
  if (typeof raw !== "string" || !raw.trim()) {
    return { version: 1, byId: {} };
  }
  try {
    const parsed = JSON.parse(raw);
    const byId: MemoryAnchorsState["byId"] = {};
    if (parsed?.byId && typeof parsed.byId === "object") {
      for (const [id, rec] of Object.entries<any>(parsed.byId)) {
        if (!id || !rec || typeof rec !== "object") continue;
        const norm = normalizeMemoryAnchor({ ...rec, id });
        if (norm) byId[id] = norm;
      }
    }
    return { version: 1, byId };
  } catch {
    return { version: 1, byId: {} };
  }
}

export async function getMemoryAnchors(env: Env) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`)
    .bind(MEMORY_ANCHORS_KEY)
    .first<{ value?: string }>();
  return {
    schemaVersion: 1,
    state: parseMemoryAnchorsState(row?.value),
  };
}

export async function upsertMemoryAnchors(env: Env, incoming: MemoryAnchorsState) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`)
    .bind(MEMORY_ANCHORS_KEY)
    .first<{ value?: string }>();
  const existing = parseMemoryAnchorsState(row?.value);
  const sanitizedIncoming = parseMemoryAnchorsState(JSON.stringify(incoming || {}));
  const merged = mergeMemoryAnchorsState(sanitizedIncoming, existing);
  await env.DB.prepare(
    `INSERT INTO settings(key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
    .bind(MEMORY_ANCHORS_KEY, JSON.stringify(merged))
    .run();
  return { ok: true, state: merged };
}

/** Pending manual review queue. The migration-created cutoff deliberately keeps
 * historical Last.fm-only rows out; no limit means the dedicated review screen
 * receives the complete queue from the moment this feature was enabled. */
export async function pendingReconciliationPlays(env: Env, limit?: number) {
  return playRows(env, { limit, pendingOnly: true });
}

const addDays = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

/** Mon–Sun compared with last week and the historical weekday average.
 * The average uses only historical dates with at least three linked plays.
 * Keep the legacy record field for older deployed clients.
 */
export async function dailyThisWeek(env: Env, asOf: string) {
  const d = new Date(asOf + "T00:00:00Z");
  const monday = addDays(asOf, -((d.getUTCDay() + 6) % 7));
  const lastMonday = addDays(monday, -7);
  const sunday = addDays(monday, 6);
  const { results } = await env.DB.prepare(
    `WITH per_day AS (
       SELECT play_date, CAST(strftime('%w', play_date) AS INTEGER) AS wd,
              SUM(CASE WHEN source<>'bonus' THEN play_milli ELSE 0 END)/1000.0 AS n,
              SUM(audit_bonus_milli)/1000.0 AS bonus_n,
              SUM(play_milli)/1000.0 AS effective_n,
              SUM(CASE WHEN source<>'bonus' THEN contribution_duration_ms ELSE 0 END) AS raw_ms,
              SUM(audit_bonus_duration_ms) AS bonus_ms,
              SUM(contribution_duration_ms) AS effective_ms
       FROM effective_plays WHERE track_id IS NOT NULL AND play_date >= '2024-06-01' GROUP BY play_date
     )
     SELECT wd, MAX(n) AS record,
            SUM(CASE WHEN play_date < ?1 AND n >= 3 THEN n ELSE 0 END) AS historical_plays,
            SUM(CASE WHEN play_date < ?1 AND n >= 3 THEN 1 ELSE 0 END) AS historical_days,
            SUM(CASE WHEN play_date BETWEEN ?1 AND ?2 THEN n ELSE 0 END) AS plays,
            SUM(CASE WHEN play_date BETWEEN ?1 AND ?2 THEN bonus_n ELSE 0 END) AS bonus_plays,
            SUM(CASE WHEN play_date BETWEEN ?1 AND ?2 THEN effective_n ELSE 0 END) AS effective_plays,
            SUM(CASE WHEN play_date BETWEEN ?1 AND ?2 THEN raw_ms ELSE 0 END) AS raw_duration_ms,
            SUM(CASE WHEN play_date BETWEEN ?1 AND ?2 THEN bonus_ms ELSE 0 END) AS bonus_duration_ms,
            SUM(CASE WHEN play_date BETWEEN ?1 AND ?2 THEN effective_ms ELSE 0 END) AS effective_duration_ms,
            SUM(CASE WHEN play_date BETWEEN ?3 AND ?4 THEN n ELSE 0 END) AS last_week,
            SUM(CASE WHEN play_date BETWEEN ?3 AND ?4 THEN bonus_n ELSE 0 END) AS last_week_bonus,
            SUM(CASE WHEN play_date BETWEEN ?3 AND ?4 THEN effective_n ELSE 0 END) AS last_week_effective
     FROM per_day WHERE play_date <= ?5 GROUP BY wd`,
  )
    .bind(monday, sunday, lastMonday, addDays(lastMonday, 6), asOf)
    .all<{ wd: number; record: number; historical_plays: number; historical_days: number; plays: number; bonus_plays: number; effective_plays: number; raw_duration_ms: number; bonus_duration_ms: number; effective_duration_ms: number; last_week: number; last_week_bonus:number; last_week_effective:number }>();
  const byWd = new Map(results.map((r) => [r.wd, r]));
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    const wd = (i + 1) % 7;
    const r = byWd.get(wd);
    const historicalDays = r?.historical_days ?? 0;
    return {
      date,
      future: date > asOf,
      plays: date > asOf ? null : r?.plays ?? 0,
      rawPlays: date > asOf ? null : r?.plays ?? 0,
      bonusPlays: date > asOf ? null : r?.bonus_plays ?? 0,
      effectivePlays: date > asOf ? null : r?.effective_plays ?? 0,
      rawDurationMs: date > asOf ? null : r?.raw_duration_ms ?? 0,
      bonusDurationMs: date > asOf ? null : r?.bonus_duration_ms ?? 0,
      effectiveDurationMs: date > asOf ? null : r?.effective_duration_ms ?? 0,
      lastWeek: r?.last_week ?? 0,
      lastWeekRawPlays: r?.last_week ?? 0,
      lastWeekBonusPlays: r?.last_week_bonus ?? 0,
      lastWeekEffectivePlays: r?.last_week_effective ?? 0,
      record: r?.record ?? 0,
      average: historicalDays ? (r?.historical_plays ?? 0) / historicalDays : 0,
    };
  });
}

/** Hour distribution for one Vietnam calendar day, linked library plays only. */
export async function hourlyToday(env: Env, asOf: string) {
  const { results } = await env.DB.prepare(
    `SELECT hour AS k,
            SUM(CASE WHEN source<>'bonus' THEN play_milli ELSE 0 END)/1000.0 AS plays,
            SUM(CASE WHEN source<>'bonus' THEN play_milli ELSE 0 END)/1000.0 AS rawPlays,
            SUM(audit_bonus_milli)/1000.0 AS bonusPlays,
            SUM(play_milli)/1000.0 AS effectivePlays,
            SUM(CASE WHEN source<>'bonus' THEN contribution_duration_ms ELSE 0 END) AS rawDurationMs,
            SUM(audit_bonus_duration_ms) AS bonusDurationMs,
            SUM(contribution_duration_ms) AS effectiveDurationMs
     FROM effective_plays
     WHERE track_id IS NOT NULL AND play_date = ?1 AND hour IS NOT NULL
     GROUP BY hour ORDER BY hour`,
  ).bind(asOf).all();
  return results;
}

const ARTIST_COUNTRIES_KEY = "artist-countries:v1";

function sanitizeArtistCountriesState(raw: any): ArtistCountriesState {
  const byArtist: ArtistCountriesState["byArtist"] = {};
  if (raw && typeof raw === "object" && raw.byArtist && typeof raw.byArtist === "object") {
    for (const [k, v] of Object.entries(raw.byArtist)) {
      if (!v || typeof v !== "object") continue;
      const artist = String((v as any).artist || k || "").trim();
      const key = normalizeArtistKey(artist);
      if (!key) continue;
      const countryCode = normalizeCountryCode((v as any).countryCode);
      const isManual = Boolean((v as any).isManual);
      byArtist[key] = {
        artist,
        countryCode,
        source: (v as any).source === "metadata" ? "metadata" : "manual",
        updatedAt: typeof (v as any).updatedAt === "string" && (v as any).updatedAt
          ? (v as any).updatedAt
          : new Date().toISOString(),
        isManual,
      };
    }
  }
  return { version: 1, byArtist };
}

export async function getArtistCountries(env: Env) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`)
    .bind(ARTIST_COUNTRIES_KEY)
    .first<{ value: string }>();
  let state: ArtistCountriesState = { version: 1, byArtist: {} };
  if (row?.value) {
    try {
      state = sanitizeArtistCountriesState(JSON.parse(row.value));
    } catch {}
  }
  return { state };
}

export async function upsertArtistCountries(env: Env, incomingRaw: any) {
  const { state: existing } = await getArtistCountries(env);
  const incoming = sanitizeArtistCountriesState(incomingRaw);
  const merged = mergeArtistCountriesState(existing, incoming);
  await env.DB.prepare(
    `INSERT INTO settings (key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
    .bind(ARTIST_COUNTRIES_KEY, JSON.stringify(merged))
    .run();
  return { ok: true, state: merged };
}

async function lookupMusicBrainzCountry(artist: string): Promise<string | null> {
  const clean = artist.trim();
  if (!clean) return null;
  const escaped = clean.replace(/["\\]/g, " ");
  const url = `https://musicbrainz.org/ws/2/artist/?query=${encodeURIComponent(`artist:"${escaped}"`)}&fmt=json&limit=5`;
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "SoNgheNhac/2.0 (https://stats.helloween2610.workers.dev)",
        Accept: "application/json",
      },
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as any;
    const list = Array.isArray(data?.artists) ? data.artists : [];
    const target = clean.toLocaleLowerCase();
    // Strictly require exact name match with verified ISO alpha-2 country (no guessing!)
    const exactMatches = list.filter((a: any) => {
      const name = String(a?.name || "").trim().toLocaleLowerCase();
      return name === target;
    });
    for (const m of exactMatches) {
      const direct = normalizeCountryCode(m?.country);
      if (direct) return direct;
      const areaCodes = m?.area?.["iso-3166-1-codes"];
      if (Array.isArray(areaCodes) && areaCodes.length > 0) {
        const fromArea = normalizeCountryCode(areaCodes[0]);
        if (fromArea) return fromArea;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Looks up verified ISO alpha-2 artist origin countries from MusicBrainz metadata.
 * Never overwrites manual edits (`isManual: true`), never guesses from name/genre.
 */
export async function autoFillArtistCountries(env: Env, artists: string[]) {
  const { state: existing } = await getArtistCountries(env);
  const nextByArtist = { ...existing.byArtist };
  const matched: Array<{ artist: string; countryCode: string }> = [];
  const skipped: string[] = [];

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of artists || []) {
    const name = String(raw || "").trim();
    const key = normalizeArtistKey(name);
    if (!key || seen.has(key)) continue;
    if (nextByArtist[key]?.isManual && nextByArtist[key]?.countryCode) continue;
    seen.add(key);
    unique.push(name);
    if (unique.length >= 12) break;
  }

  for (let i = 0; i < unique.length; i++) {
    const name = unique[i];
    if (i > 0) {
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    const code = await lookupMusicBrainzCountry(name);
    if (code) {
      const key = normalizeArtistKey(name);
      nextByArtist[key] = {
        artist: name,
        countryCode: code,
        source: "metadata",
        updatedAt: new Date().toISOString(),
        isManual: false,
      };
      matched.push({ artist: name, countryCode: code });
    } else {
      skipped.push(name);
    }
  }

  const finalState = { version: 1, byArtist: nextByArtist };
  if (matched.length > 0) {
    await env.DB.prepare(
      `INSERT INTO settings (key, value) VALUES (?1, ?2)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
      .bind(ARTIST_COUNTRIES_KEY, JSON.stringify(finalState))
      .run();
  }

  return { ok: true, state: finalState, matched, skipped };
}

/**
 * F92 Music World Map — aggregates artist plays, duration, distinct tracks, and current 5★ count
 * for either all-time (including baseline plays_to_12_2024) or a bounded [from, to] window.
 */
export async function worldMapQuery(
  env: Env,
  options: { from?: string; to?: string } = {},
) {
  const { from, to } = options;
  const bounded = Boolean(from && to);

  const [rowsRes, countriesWrap] = await Promise.all([
    bounded
      ? env.DB.prepare(
          `WITH canonical AS (
             SELECT COALESCE(t.album_artist, t.artist, p.artist) AS artist,
                    p.track_id,
                    COALESCE(t.duration_s, 0) AS duration_s,
                    COALESCE(t.my_rating, 0) AS my_rating
             FROM plays p
             LEFT JOIN tracks t ON t.id = p.track_id
             WHERE p.play_date >= ?1 AND p.play_date <= ?2
               AND (p.source <> 'lastfm' OR (
                 NOT EXISTS (
                   SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                     AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
                 ) AND NOT EXISTS (
                   SELECT 1 FROM plays n WHERE n.source = 'native'
                     AND lower(trim(n.artist)) = lower(trim(p.artist))
                     AND lower(trim(n.title)) = lower(trim(p.title))
                     AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                         AND COALESCE(p.lastfm_uts, p.played_at) + 180
                 )
               ))
           )
           SELECT artist,
                  COUNT(*) AS plays,
                  SUM(duration_s) AS duration_s,
                  COUNT(DISTINCT COALESCE(track_id, artist)) AS track_count,
                  COUNT(DISTINCT CASE WHEN my_rating >= 90 AND track_id IS NOT NULL THEN track_id END) AS five_star_count
           FROM canonical
           WHERE artist IS NOT NULL AND trim(artist) <> ''
           GROUP BY artist
           ORDER BY plays DESC, artist ASC`,
        )
          .bind(from, to)
          .all()
      : env.DB.prepare(
          `WITH canonical AS (
             SELECT p.track_id,
                    COALESCE(t.album_artist, t.artist, p.artist) AS artist,
                    COALESCE(t.duration_s, 0) AS duration_s
             FROM plays p
             LEFT JOIN tracks t ON t.id = p.track_id
             WHERE (p.source <> 'lastfm' OR (
               NOT EXISTS (
                 SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
                   AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
               ) AND NOT EXISTS (
                 SELECT 1 FROM plays n WHERE n.source = 'native'
                   AND lower(trim(n.artist)) = lower(trim(p.artist))
                   AND lower(trim(n.title)) = lower(trim(p.title))
                   AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                       AND COALESCE(p.lastfm_uts, p.played_at) + 180
               )
             ))
           ),
           logged AS (
             SELECT artist,
                    COUNT(*) AS logged_plays,
                    SUM(duration_s) AS logged_dur
             FROM canonical
             WHERE artist IS NOT NULL AND trim(artist) <> ''
             GROUP BY artist
           ),
           lib AS (
             SELECT COALESCE(album_artist, artist) AS artist,
                    SUM(COALESCE(plays_to_12_2024, 0)) AS base_plays,
                    SUM(COALESCE(plays_to_12_2024, 0) * COALESCE(duration_s, 0)) AS base_dur,
                    COUNT(*) AS track_count,
                    SUM(CASE WHEN COALESCE(my_rating, 0) >= 90 THEN 1 ELSE 0 END) AS five_star_count
             FROM tracks
             WHERE COALESCE(album_artist, artist) IS NOT NULL AND trim(COALESCE(album_artist, artist)) <> ''
             GROUP BY COALESCE(album_artist, artist)
           )
           SELECT COALESCE(lib.artist, logged.artist) AS artist,
                  COALESCE(lib.base_plays, 0) + COALESCE(logged.logged_plays, 0) AS plays,
                  COALESCE(lib.base_dur, 0) + COALESCE(logged.logged_dur, 0) AS duration_s,
                  COALESCE(lib.track_count, 1) AS track_count,
                  COALESCE(lib.five_star_count, 0) AS five_star_count
           FROM lib
           LEFT JOIN logged ON logged.artist = lib.artist
           WHERE COALESCE(lib.base_plays, 0) + COALESCE(logged.logged_plays, 0) > 0
           ORDER BY plays DESC, artist ASC`,
        ).all(),
    getArtistCountries(env),
  ]);

  const artists = (rowsRes.results || []).map((r: any) => ({
    artist: String(r.artist || "").trim(),
    plays: Number(r.plays || 0),
    durationSeconds: Number(r.duration_s || 0),
    trackCount: Number(r.track_count || 0),
    fiveStarCount: Number(r.five_star_count || 0),
  }));

  return {
    from: from || null,
    to: to || null,
    artists,
    countryState: countriesWrap.state,
  };
}

/**
 * F71 Personal Records — strictly reads official closed-month `rank_snapshots`
 * (single canonical source per period via SOURCE_ORDER, never mutating rankings).
 */
export async function personalRecordsQuery(env: Env, asOf: string) {
  const currentYm = asOf.slice(0, 7);
  const SOURCE_ORDER = "CASE source WHEN 'r_at_song' THEN 0 WHEN 'computed' THEN 1 ELSE 2 END";

  const [snapsRes, albumCountsRes, playsRes] = await env.DB.batch<any>([
    env.DB.prepare(
      `WITH pref AS (
         SELECT period, MIN(${SOURCE_ORDER}) AS pr
         FROM rank_snapshots
         WHERE kind = 'song'
         GROUP BY period
       )
       SELECT s.period, s.rank, s.entity_id, s.label,
              COALESCE(t.title, s.label) AS title,
              COALESCE(t.album_artist, t.artist, '') AS artist,
              t.album,
              COALESCE(t.duration_s, 0) AS duration_s,
              t.year AS release_year,
              substr(t.date_added, 1, 10) AS date_added
       FROM rank_snapshots s
       JOIN pref ON pref.period = s.period AND (${SOURCE_ORDER}) = pref.pr
       LEFT JOIN tracks t ON t.id = s.entity_id
       WHERE s.kind = 'song' AND s.rank >= 1 AND s.rank <= 300`,
    ),
    env.DB.prepare(
      `SELECT lower(trim(COALESCE(album_artist, artist))) || char(31) || lower(trim(album)) AS akey,
              COUNT(*) AS cnt
       FROM tracks
       WHERE album IS NOT NULL AND trim(album) <> ''
         AND COALESCE(album_artist, artist) IS NOT NULL
         AND COALESCE(comments, '') NOT LIKE '%Archive%'
       GROUP BY akey`,
    ),
    env.DB.prepare(
      `SELECT p.play_date, p.played_at, p.track_id,
              COALESCE(t.title, p.title, '') AS title,
              COALESCE(t.album_artist, t.artist, p.artist, '') AS artist,
              COALESCE(t.album, p.album, '') AS album,
              COALESCE(t.duration_s, 0) AS duration_s
       FROM plays p
       LEFT JOIN tracks t ON t.id = p.track_id
       WHERE p.play_date IS NOT NULL AND p.play_date <= ?1
         AND (p.source <> 'lastfm' OR (
           NOT EXISTS (
             SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
               AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
           ) AND NOT EXISTS (
             SELECT 1 FROM plays n WHERE n.source = 'native'
               AND lower(trim(n.artist)) = lower(trim(p.artist))
               AND lower(trim(n.title)) = lower(trim(p.title))
               AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                                   AND COALESCE(p.lastfm_uts, p.played_at) + 180
           )
         ))
       ORDER BY p.played_at ASC, p.id ASC`,
    ).bind(asOf),
  ]);

  const toYm = (label: string): string | null => {
    const m = /^T(\d{2})\/(\d{2})$/.exec(String(label || "").trim());
    if (!m) return null;
    return `20${m[2]}-${m[1]}`;
  };

  const snapshots: PersonalRecordSnapshotRow[] = [];
  const presentSet = new Set<string>();
  const top100CountByPeriod = new Map<string, number>();

  for (const r of snapsRes.results || []) {
    const ym = toYm(r.period);
    if (!ym || ym >= currentYm) continue;
    const rank = Number(r.rank || 0);
    if (!(rank >= 1)) continue;
    if (rank <= 100) {
      top100CountByPeriod.set(ym, (top100CountByPeriod.get(ym) || 0) + 1);
    }
    snapshots.push({
      period: ym,
      rank,
      trackId: r.entity_id ? String(r.entity_id) : null,
      label: String(r.title || r.label || "").trim(),
      artist: String(r.artist || "").trim(),
      album: r.album ? String(r.album).trim() : null,
      durationSeconds: Number(r.duration_s || 0),
      releaseYear: Number.isFinite(Number(r.release_year)) && Number(r.release_year) > 0 ? Number(r.release_year) : null,
      dateAdded: typeof r.date_added === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date_added) ? r.date_added : null,
    });
  }

  for (const [ym, cnt] of top100CountByPeriod.entries()) {
    if (cnt >= 50) presentSet.add(ym); // closed period with full Top 100 snapshot
  }

  const albumTrackCounts: Record<string, number> = {};
  for (const r of albumCountsRes.results || []) {
    if (r.akey) albumTrackCounts[String(r.akey)] = Number(r.cnt || 0);
  }

  const listeningPlays: PersonalRecordPlayRow[] = (playsRes.results || []).map((r: any) => ({
    playDate: String(r.play_date || ""),
    playedAt: Number.isFinite(Number(r.played_at)) ? Number(r.played_at) : null,
    trackId: r.track_id ? String(r.track_id) : null,
    title: String(r.title || "").trim(),
    artist: String(r.artist || "").trim(),
    album: r.album ? String(r.album).trim() : null,
    durationSeconds: Number(r.duration_s || 0),
  }));

  return computePersonalRecords({
    snapshots,
    presentPeriods: [...presentSet].sort(),
    albumTrackCounts,
    listeningPlays,
  });
}

/**
 * F68 Ranking Simulator — strictly READ-ONLY universe snapshot for client-side simulation.
 * Never writes to settings, bonus_events, rank_snapshots, or any business table.
 */
export async function simulatorInputQuery(env: Env, mode: AllTimeMode, asOf: string) {
  const formula = await getAllTimeRankingSettings(env.DB);
  const since = env.LASTFM_FROM || "2024-12-02";

  const [chartRes, bonusRulesRes, lastPlayedRes, revision] = await Promise.all([
    env.DB.prepare(allTimeSql(mode, formula)).bind(asOf, since).all<any>(),
    env.DB.prepare(
      `SELECT track_id, rule_id, SUM(bonus_milli) / 1000.0 AS bonus_plays
       FROM bonus_events
       WHERE revoked_at IS NULL AND play_date <= ?1
         ${mode === "at" ? "AND play_date >= ?2" : ""}
       GROUP BY track_id, rule_id`,
    )
      .bind(...(mode === "at" ? [asOf, since] : [asOf]))
      .all<any>(),
    env.DB.prepare(
      `SELECT track_id, MAX(play_date) AS last_play_date
       FROM plays
       WHERE track_id IS NOT NULL AND play_date <= ?1
       GROUP BY track_id`,
    )
      .bind(asOf)
      .all<any>(),
    currentDataGeneration(env),
  ]);

  const bonusByTrack = new Map<string, Record<string, number>>();
  const availableRules = new Set<string>();
  for (const r of bonusRulesRes.results || []) {
    const tid = String(r.track_id || "");
    const ruleId = String(r.rule_id || "");
    const val = Number(r.bonus_plays || 0);
    if (!tid || !ruleId || !(val > 0)) continue;
    availableRules.add(ruleId);
    let m = bonusByTrack.get(tid);
    if (!m) {
      m = {};
      bonusByTrack.set(tid, m);
    }
    m[ruleId] = (m[ruleId] || 0) + val;
  }

  const lastPlayedMap = new Map<string, string>();
  for (const r of lastPlayedRes.results || []) {
    if (r.track_id && r.last_play_date) {
      lastPlayedMap.set(String(r.track_id), String(r.last_play_date));
    }
  }

  const asOfMs = Date.parse(`${asOf}T00:00:00Z`);
  const tracks: SimulatorTrackInput[] = (chartRes.results || []).map((r: any) => {
    const tid = String(r.track_id || "");
    const lp = lastPlayedMap.get(tid);
    const daysSinceLastPlay =
      lp && Number.isFinite(asOfMs)
        ? Math.max(0, Math.round((asOfMs - Date.parse(`${lp}T00:00:00Z`)) / 86400000))
        : null;
    const rawPlays = Number(r.rawPlays || 0);
    const bonusPlays = Number(r.bonusPlays || 0);
    const rawDurationMs = Number(r.rawDurationMs || 0);
    const durSec = rawPlays > 0 && rawDurationMs > 0 ? Math.round(rawDurationMs / rawPlays / 1000) : 0;
    return {
      trackId: tid,
      title: String(r.title || ""),
      artist: String(r.artist || ""),
      durationSeconds: durSec,
      officialRank: Number(r.rank || 0),
      rawPlays,
      bonusPlays,
      bonusByRule: bonusByTrack.get(tid) || {},
      inactivityPlays: Number(r.inactivityPlays || 0),
      sleepPlays: Number(r.sleepPlays || 0),
      rankWeight: Number(r.rank_weight ?? 1),
      rawDurationMs,
      bonusDurationMs: Number(r.bonusDurationMs || 0),
      inactivityDurationMs: Number(r.inactivityDurationMs || 0),
      sleepDurationMs: Number(r.sleepDurationMs || 0),
      effectiveLogMs: Number(r.effectiveDurationMs || 0),
      sleepLogMs: Number(r.sleepDurationMs || 0),
      daysSinceLastPlay,
    };
  });

  return {
    mode,
    asOf,
    revision,
    formula,
    availableRules: [...availableRules].sort(),
    tracks,
  };
}

const SAVED_STORIES_KEY = "saved-stories:v1";

export async function getSavedStories(env: Env) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`)
    .bind(SAVED_STORIES_KEY)
    .first<{ value: string }>();
  let state: SavedStoriesState = { version: 1, byId: {} };
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value);
      if (parsed && parsed.byId && typeof parsed.byId === "object") {
        state = { version: 1, byId: parsed.byId };
      }
    } catch {}
  }
  return { state };
}

export async function upsertSavedStories(env: Env, incomingRaw: any) {
  const { state: existing } = await getSavedStories(env);
  const incoming: SavedStoriesState =
    incomingRaw && typeof incomingRaw === "object" && incomingRaw.byId
      ? { version: 1, byId: incomingRaw.byId }
      : { version: 1, byId: {} };
  const merged = mergeSavedStoriesState(existing, incoming);
  await env.DB.prepare(
    `INSERT INTO settings (key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
    .bind(SAVED_STORIES_KEY, JSON.stringify(merged))
    .run();
  return { ok: true, state: merged };
}

function storyBounds(kind: StoryPeriodKind, key: string, asOf: string) {
  const addDaysUtc = (ymd: string, delta: number) =>
    new Date(Date.parse(`${ymd}T00:00:00Z`) + delta * 86400000).toISOString().slice(0, 10);

  let from = `${asOf.slice(0, 7)}-01`;
  let naturalEnd = asOf;
  let compareFrom = "";
  let compareNaturalEnd = "";

  if (kind === "month") {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    const y = Number(m?.[1] || asOf.slice(0, 4));
    const mo = Number(m?.[2] || asOf.slice(5, 7));
    from = `${y}-${String(mo).padStart(2, "0")}-01`;
    naturalEnd = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
    const prevDate = new Date(Date.UTC(y, mo - 2, 1));
    const py = prevDate.getUTCFullYear();
    const pm = prevDate.getUTCMonth() + 1;
    compareFrom = `${py}-${String(pm).padStart(2, "0")}-01`;
    compareNaturalEnd = new Date(Date.UTC(py, pm, 0)).toISOString().slice(0, 10);
  } else if (kind === "quarter") {
    const m = /^(\d{4})-Q([1-4])$/.exec(key);
    const y = Number(m?.[1] || asOf.slice(0, 4));
    const q = Number(m?.[2] || Math.ceil(Number(asOf.slice(5, 7)) / 3));
    const startMo = (q - 1) * 3 + 1;
    const endMo = startMo + 2;
    from = `${y}-${String(startMo).padStart(2, "0")}-01`;
    naturalEnd = new Date(Date.UTC(y, endMo, 0)).toISOString().slice(0, 10);
    const pq = q === 1 ? 4 : q - 1;
    const py = q === 1 ? y - 1 : y;
    const pStart = (pq - 1) * 3 + 1;
    compareFrom = `${py}-${String(pStart).padStart(2, "0")}-01`;
    compareNaturalEnd = new Date(Date.UTC(py, pStart + 2, 0)).toISOString().slice(0, 10);
  } else {
    const y = Number(/^\d{4}$/.test(key) ? key : asOf.slice(0, 4));
    from = `${y}-01-01`;
    naturalEnd = `${y}-12-31`;
    compareFrom = `${y - 1}-01-01`;
    compareNaturalEnd = `${y - 1}-12-31`;
  }

  const to = naturalEnd > asOf ? asOf : naturalEnd;
  const elapsedDays = Math.max(
    0,
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000),
  );
  const compareToCandidate = to < naturalEnd ? addDaysUtc(compareFrom, elapsedDays) : compareNaturalEnd;
  const compareTo = compareToCandidate > compareNaturalEnd ? compareNaturalEnd : compareToCandidate;

  return { from, to, naturalEnd, compareFrom, compareTo };
}

/**
 * F84 Personal Music Documentary — deterministic, verifiable Vietnamese summary
 * for a month, quarter, or year, comparing equal-length prior ranges when open.
 */
export async function musicStoryQuery(
  env: Env,
  kind: StoryPeriodKind,
  key: string,
  asOf: string,
) {
  const { from, to, naturalEnd, compareFrom, compareTo } = storyBounds(kind, key, asOf);
  const canonicalFilter = `(p.source <> 'lastfm' OR (
    NOT EXISTS (
      SELECT 1 FROM plays n WHERE n.source = 'native' AND n.lastfm_uts IS NOT NULL
        AND n.lastfm_uts = COALESCE(p.lastfm_uts, p.played_at)
    ) AND NOT EXISTS (
      SELECT 1 FROM plays n WHERE n.source = 'native'
        AND lower(trim(n.artist)) = lower(trim(p.artist))
        AND lower(trim(n.title)) = lower(trim(p.title))
        AND n.played_at BETWEEN COALESCE(p.lastfm_uts, p.played_at) - 180
                            AND COALESCE(p.lastfm_uts, p.played_at) + 180
    )
  ))`;

  const [curSummaryRes, curArtistsRes, compArtistsRes, topTracksRes, peakDayRes, comebackRes, revision] =
    await Promise.all([
      env.DB.prepare(
        `SELECT COUNT(*) AS plays,
                SUM(COALESCE(t.duration_s, 0)) AS dur_s,
                COUNT(DISTINCT p.play_date) AS active_days,
                COUNT(DISTINCT COALESCE(p.track_id, lower(trim(p.artist)) || ':' || lower(trim(p.title)))) AS distinct_tracks,
                COUNT(DISTINCT lower(trim(COALESCE(t.album_artist, t.artist, p.artist)))) AS distinct_artists
         FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
         WHERE p.play_date >= ?1 AND p.play_date <= ?2 AND ${canonicalFilter}`,
      )
        .bind(from, to)
        .first<any>(),
      env.DB.prepare(
        `SELECT COALESCE(t.album_artist, t.artist, p.artist) AS artist, COUNT(*) AS plays
         FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
         WHERE p.play_date >= ?1 AND p.play_date <= ?2 AND ${canonicalFilter}
           AND COALESCE(t.album_artist, t.artist, p.artist) IS NOT NULL
         GROUP BY COALESCE(t.album_artist, t.artist, p.artist)
         ORDER BY plays DESC, artist ASC
         LIMIT 50`,
      )
        .bind(from, to)
        .all<any>(),
      env.DB.prepare(
        `SELECT COALESCE(t.album_artist, t.artist, p.artist) AS artist, COUNT(*) AS plays
         FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
         WHERE p.play_date >= ?1 AND p.play_date <= ?2 AND ${canonicalFilter}
           AND COALESCE(t.album_artist, t.artist, p.artist) IS NOT NULL
         GROUP BY COALESCE(t.album_artist, t.artist, p.artist)`,
      )
        .bind(compareFrom, compareTo)
        .all<any>(),
      env.DB.prepare(
        `SELECT p.track_id, COALESCE(t.title, p.title) AS title,
                COALESCE(t.album_artist, t.artist, p.artist) AS artist,
                COUNT(*) AS plays
         FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
         WHERE p.play_date >= ?1 AND p.play_date <= ?2 AND p.track_id IS NOT NULL AND ${canonicalFilter}
         GROUP BY p.track_id
         ORDER BY plays DESC, title ASC
         LIMIT 5`,
      )
        .bind(from, to)
        .all<any>(),
      env.DB.prepare(
        `SELECT p.play_date AS date, COUNT(*) AS plays
         FROM plays p
         WHERE p.play_date >= ?1 AND p.play_date <= ?2 AND ${canonicalFilter}
         GROUP BY p.play_date
         ORDER BY plays DESC, p.play_date DESC
         LIMIT 1`,
      )
        .bind(from, to)
        .first<any>(),
      env.DB.prepare(
        `WITH cur AS (
           SELECT p.track_id, MIN(p.play_date) AS first_in_period
           FROM plays p
           WHERE p.play_date >= ?1 AND p.play_date <= ?2 AND p.track_id IS NOT NULL AND ${canonicalFilter}
           GROUP BY p.track_id
         ),
         prior AS (
           SELECT p.track_id, MAX(p.play_date) AS last_before
           FROM plays p
           WHERE p.play_date < ?1 AND p.track_id IS NOT NULL
           GROUP BY p.track_id
         )
         SELECT c.track_id, t.title, COALESCE(t.album_artist, t.artist) AS artist,
                c.first_in_period AS play_date,
                CAST(julianday(c.first_in_period) - julianday(pr.last_before) AS INTEGER) AS gap_days
         FROM cur c
         JOIN prior pr ON pr.track_id = c.track_id
         JOIN tracks t ON t.id = c.track_id
         WHERE julianday(c.first_in_period) - julianday(pr.last_before) >= 180
         ORDER BY gap_days DESC, c.first_in_period DESC
         LIMIT 1`,
      )
        .bind(from, to)
        .first<any>(),
      currentDataGeneration(env),
    ]);

  const compareArtists = (compArtistsRes.results || []).map((r: any) => ({
    artist: String(r.artist || "").trim(),
    plays: Number(r.plays || 0),
  }));
  const compareTotalPlays = compareArtists.reduce((s, a) => s + a.plays, 0);

  return buildMusicStory({
    periodKind: kind,
    periodKey: key,
    from,
    to,
    naturalEnd,
    compareFrom: compareTotalPlays > 0 ? compareFrom : null,
    compareTo: compareTotalPlays > 0 ? compareTo : null,
    revision: String(revision || "v0"),
    totalPlays: Number(curSummaryRes?.plays || 0),
    totalDurationSeconds: Number(curSummaryRes?.dur_s || 0),
    activeDays: Number(curSummaryRes?.active_days || 0),
    distinctTracks: Number(curSummaryRes?.distinct_tracks || 0),
    distinctArtists: Number(curSummaryRes?.distinct_artists || 0),
    compareTotalPlays,
    artists: (curArtistsRes.results || []).map((r: any) => ({
      artist: String(r.artist || "").trim(),
      plays: Number(r.plays || 0),
    })),
    compareArtists,
    topTracks: (topTracksRes.results || []).map((r: any) => ({
      trackId: String(r.track_id || ""),
      title: String(r.title || ""),
      artist: String(r.artist || ""),
      plays: Number(r.plays || 0),
    })),
    peakDay: peakDayRes?.date
      ? { date: String(peakDayRes.date), plays: Number(peakDayRes.plays || 0) }
      : null,
    topComeback: comebackRes?.track_id
      ? {
          trackId: String(comebackRes.track_id),
          title: String(comebackRes.title || ""),
          artist: String(comebackRes.artist || ""),
          gapDays: Number(comebackRes.gap_days || 0),
          playDate: String(comebackRes.play_date || ""),
        }
      : null,
  });
}

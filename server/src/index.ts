import {currentStreaks} from './currentStreaks';
import {listSongMerges} from './songMerges';
import {addDeficitPlays,listExcessPlays,reduceExcessPlays,setExcessPlayIgnored,snapshotExcessPlaysBaseline} from './excessPlays';
import {artistRankExcludes,setArtistRankExcluded} from './artistRankingSettings';
import {getRandomPlayback,saveRandomPlayback} from './randomPlayback';
import {getAlbumFavorites,saveAlbumFavorite} from './albumFavorites';
import {reconcileAppleCounts} from './appleMusicCounts';
import { LASTFM_ENABLED, RECONCILIATION_ENABLED } from "./lastfm-policy";
import { nativePlayerVersion, nativeLibraryIdentity } from "./nativePlayerCache";
import { workerDiscovery } from "./discoveryRoute";
import { backfillPlaylistLocalProjection, playlistSnapshot } from "./playlistSnapshot";
import { beginReleaseCalendarScan, hasPendingReleaseScan, scanReleaseCalendar } from "./releaseSchedule";
import { periodRankHistory } from "./periodHistory";
import { lastfmLookbackDays, syncLastfm } from "./lastfm";
import { matchPlays } from "./match";
import { songChart, vnToday, WINDOWS, type Window } from "./charts";
import { summary } from "./summary";
import { periodSongRank } from "./periodRank";
import { allTimeAffinitySummary, autoFillArtistCountries, calendarDays, currentAffinityPlays, dailyThisWeek, dayPlays, getArtistCountries, getEmotionalTags, getMemoryAnchors, getSavedStories, hourlyToday, musicStoryQuery, onThisDayPlays, onThisMonthSummary, pendingReconciliationPlays, personalRecordsQuery, rangePlays, recentPlays, saveSecondChanceState, secondChanceQuery, simulatorInputQuery, songAllTimeAffinityHistory, songLifecycleQuery, upsertArtistCountries, upsertEmotionalTags, upsertMemoryAnchors, upsertSavedStories, worldMapQuery } from "./today";
import { musicalErasInput } from "./eras";
import { listeningLongevityIndex } from "./longevityIndex";
import { trackHoursInput } from "./moodBiorhythm";
import { integrityReport, type IntegrityWindow } from "./integrity";
import { milestonesInput, type MilestoneEntityKind } from "./milestones";
import { listPlaylistVersions, savePlaylistVersions } from "./playlistVersions";
import { allTimeChart } from "./alltime";
import { artistChart, type ArtistWindow } from "./artistRank";
import { collectionStreaks } from "./collectionStreaks";
import { songStreaks } from "./songStreaks";
import { ensureSnapshots, invalidateHistoricalMonthsFrom, scopedSongHistory, songHistory } from "./history";
import { overview, releaseYears } from "./overview";
import { newAdditions } from "./newAdditions";
import { ratings } from "./rating";
import { starUpCandidates } from "./starUp";
import { boardList, computeBoard, ensureBoard, type BoardKind } from "./board";
import { albumChart, albumHistory, albumHistorySummary } from "./albumRank";
import { artistDetail, artistHistory, artistPointsMemo, artistsAllTime, artistsThisWeek } from "./artists";
import { addTitleRules, deleteTitleRule, librarySummary, listTitleRules, matchManually, searchLibrary, setRules, songDetail, unmatched } from "./library";
import { resetUnmatched } from "./match";
import { cachedByDependencies, requestDependencies, revisionQuery } from "./cacheDependencies";
import { bumpThrottled, bumpVersion, cached, cachedArtwork, currentDataGeneration, meter } from "./cache";
import { songsAt } from "./memos";
import { artworkMap, fillArtwork } from "./artwork";
import { budgetMode, recordUsage, routeUsageKey, usage, type UsageCacheState } from "./usage";
import { isSyncHour } from "./schedule";
import { importLibrary, libraryMetadata, librarySyncRequest, libraryTracks, requestLibrarySync } from "./libraryImport";
import { importNativeLibrarySnapshot } from "./nativeLibrarySync";
import { detectPlaylistRankEvents, getNotificationSettings, listNotifications, markNotificationsRead, runListeningNotifications, runReleaseNotifications, saveNotificationSettings, storeNotificationEvents } from "./notifications";
import { getReleaseScanSettings, saveReleaseScanSettings } from "./releaseSettings";
import { getPlaylistRankingSettings, savePlaylistPreferenceCommand, savePlaylistRankingSettings } from "./playlistRankingSettings";
import { bumpPlaylistProjectionRevision, getCanonicalPlaylistRanks, savePlaylistRankProjection, savePlaylistActivity } from "./playlistRankProjection";
import { getSongRankingWeight, isSongRankingWeight, saveSongNoRating, saveSongRankingWeight, saveSongStopRating } from "./songRankingSettings";
import { previewBaselineSync } from "./baselineSync";
import { getGestureSettings, saveGestureSettings } from "./gestureSettings";
import { getPresentationSettings, savePresentationSettings } from "./presentationSettings";
import { getAllTimeRankingSettings, saveAllTimeRankingSettings } from "./alltimeRankingSettings";
import { addAlbumGroup, deleteAlbumGroup, getAlbumGroupSettings } from "./albumGroups";
import { importNativePlays } from "./nativePlays";
import { reconcilePlays } from "./playReconciliation";
import { localSyncDelta, localSyncManifest, localSyncSnapshot } from "./localSync";
import { bonusEvents, bonusSettings, bonusTrackProjection, evaluateBonusForNativeEventIds, evaluateBonusSinceDate, revalidateBonusTrackMetadata, revokeBonusEvent, saveBonusSettings } from "./bonusPlays";
import { bonusDashboard } from "./bonusDashboard";
import { albumCoverImage, artistCoverImage, generateArtistCover, generateAlbumCover, generateGenreCover, generateAndSavePlaylistCover, listPlaylistCovers, playlistCoverImage, savePlaylistCover } from "./playlistCoverGeneration";

/** Calendar week (Mon–Sun) or month containing `asOf`; the period runs to its end. */
function calendarPeriod(kind: "week" | "month", asOf: string) {
  const d = new Date(asOf + "T00:00:00Z");
  if (kind === "month") {
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
    return { from: asOf.slice(0, 8) + "01", to: end.toISOString().slice(0, 10) };
  }
  const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000);
  const sunday = new Date(monday.getTime() + 6 * 86400000);
  return { from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10) };
}

/** The calendar week or month before the one starting on `from`. */
function previousPeriod(kind: "week" | "month", from: string) {
  const dayBefore = new Date(Date.parse(from + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  return calendarPeriod(kind, dayBefore);
}

/** Add previous rank and change (previous − rank; null previous = new entry, "MỚI" in the app). */
function withChange<T extends { rank: number }>(rows: T[], before: T[], key: (r: T) => string) {
  const prev = new Map<string, number>();
  for (const r of before) if (!prev.has(key(r))) prev.set(key(r), r.rank);
  return rows.map((r) => {
    const p = prev.get(key(r)) ?? null;
    return { ...r, previous: p, change: p === null ? null : p - r.rank };
  });
}

export interface Env {
  DB: D1Database;
  LIBRARY_SHARE_ID: string;
  SYNC_DATA_URL?: string;
  SYNC_FILES_JSON?: string;
  LASTFM_USER: string;
  LASTFM_FROM: string;
  LASTFM_API_KEY: string;
  APP_TOKEN: string;
  READ_TOKEN?: string;
  USER_TOKEN?: string;
  CHECKLEAKED_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_PROMPT_MODEL?: string;
  OPENROUTER_IMAGE_MODEL?: string;
}

// The Zalo mini app (a web page inside Zalo) calls this API from another origin.
// Every route except /health needs the bearer token, so any origin may call it.
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-expose-headers": "Retry-After, x-cache, x-rows-read, x-data-generation, x-cache-policy, x-cache-created-at, x-error-code, x-sync-mode",
  "access-control-max-age": "86400",
};

const TELEMETRY_ERRORS = new Set(["library_changed", "full_sync_required", "d1_daily_limit", "server_error"]);
const json = (data: unknown, status = 200, extraHeaders: HeadersInit = {}) => {
  const error = status >= 400 && data && typeof data === "object" && "error" in data
    ? String((data as {error?: unknown}).error ?? "") : "";
  return new Response(JSON.stringify(data), { status, headers: {
    "content-type": "application/json; charset=utf-8", ...CORS, ...extraHeaders,
    ...(TELEMETRY_ERRORS.has(error) ? {"x-error-code": error} : {}),
  } });
};

/**
 * Three tokens:
 *   APP_TOKEN   everything (scripts, the Mac library sync)
 *   USER_TOKEN  the user's own mini app build: reads, the two sync buttons, manual match, rule switches
 *   READ_TOKEN  design tools / previews that keep the token in a shared file: reads and the two sync buttons
 * The sync buttons only fetch new data; match and rules are the only user edits, and both can be redone.
 */
const SYNC_POSTS = new Set(["/sync", "/library/sync-request"]);
const USER_POSTS = new Set([...SYNC_POSTS, "/plays/native", "/plays/apple-counts/reconcile", "/plays/reconcile", "/library/native-sync", "/library/match", "/library/title-rules", "/settings/rules", "/settings/release-scan", "/settings/playlist-ranking", "/settings/playlist-ranking/preference", "/settings/playlist-ranking/projection", "/settings/alltime-ranking", "/settings/song-ranking", "/settings/gesture", "/settings/presentation", "/settings/random-playback", "/settings/album-favorites", "/settings/album-groups", "/settings/bonus", "/bonus/revoke", "/notifications/read", "/notifications/settings", "/playlist-covers/generate", "/album-covers/generate", "/genre-covers/generate", "/artist-covers/generate", "/settings/artist-ranking", "/playlist-covers", "/playlist-versions", "/settings/excess-plays/reduce", "/settings/excess-plays/add", "/settings/excess-plays/ignore", "/settings/excess-plays/snapshot-baseline"]);
const USER_DELETES = new Set(["/library/title-rules", "/settings/album-groups"]);
const USER_ONLY_GETS = new Set(["/settings/song-merges", "/settings/excess-plays",
  "/settings/presentation",
  "/settings/random-playback", "/settings/album-favorites", "/settings/album-groups",
  "/settings/bonus", "/bonus/events", "/bonus/track", "/bonus/dashboard",
  "/local-sync/manifest", "/local-sync/snapshot", "/local-sync/delta",
]);

function authorized(req: Request, env: Env) {
  const header = req.headers.get("authorization") ?? "";
  if (env.APP_TOKEN && header === `Bearer ${env.APP_TOKEN}`) return true;
  const path = new URL(req.url).pathname;
  const allowed = (posts: Set<string>, deletes = new Set<string>()) =>
    req.method === "GET" || (req.method === "POST" && posts.has(path)) || (req.method === "DELETE" && deletes.has(path));
  if (env.USER_TOKEN && header === `Bearer ${env.USER_TOKEN}`) return allowed(USER_POSTS, USER_DELETES);
  if (env.READ_TOKEN && header === `Bearer ${env.READ_TOKEN}`) return !USER_ONLY_GETS.has(path) && allowed(SYNC_POSTS);
  return false;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/health") return json({ ok: true });
    if(req.method==='GET'&&/^\/album-covers\/image\/[a-f0-9-]{36}$/.test(url.pathname))
      return albumCoverImage(env,url.pathname.slice('/album-covers/image/'.length));
    if(req.method==='GET'&&/^\/artist-covers\/image\/[a-f0-9-]{36}$/.test(url.pathname))
      return artistCoverImage(env,url.pathname.slice('/artist-covers/image/'.length));
    if (!authorized(req, env)) return json({ error: "unauthorized" }, 401);

    const m = meter(env.DB);
    const menv: Env = { ...env, DB: m.db };
    let res: Response;
    const bypassCache = req.method !== "GET" || NO_CACHE.has(url.pathname) || url.pathname.startsWith("/discovery/") || url.searchParams.has("nocache");
    try {
      const dependency = bypassCache ? null : requestDependencies(url, vnToday(), env.LASTFM_FROM);
      const isLocalDev = url.hostname === "127.0.0.1" || url.hostname === "localhost";
      const budget = dependency && !isLocalDev ? await budgetMode(env.DB) : "normal";
      res = bypassCache
        ? await route(req, menv, url, ctx)
        : dependency
          ? await cachedByDependencies(menv, dependency.key, dependency.dependencies, () => route(req, menv, url, ctx), budget)
          : await cached(menv, cacheKey(url), isSlow(url), () => route(req, menv, url, ctx));
    } catch (e) {
      // Return the reason with CORS headers (an uncaught error reaches the browser as a CORS failure).
      const message = e instanceof Error ? e.message : String(e);
      const limit = /daily row (read|write) limit/i.test(message);
      res = json({ error: limit ? "d1_daily_limit" : "server_error", message }, limit ? 503 : 500);
    }
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    headers.set("x-data-generation", String(await currentDataGeneration(menv)));
    headers.set("x-rows-read", String(m.rowsRead()));
    const cacheState: UsageCacheState = res.status >= 400 ? "error"
      : ["hit", "coalesced"].includes(res.headers.get("x-cache") || "") ? "hit"
      : res.headers.get("x-cache") === "miss" ? "miss"
      : "bypass";
    if (!headers.has("x-cache")) headers.set("x-cache", cacheState);
    ctx.waitUntil(recordUsage(env.DB, m.rowsRead(), m.rowsWritten(), "request", {
      routeKey: routeUsageKey(url, req.method, res.headers.get("x-sync-mode")), cacheState, status: res.status,
      errorCode: res.headers.get("x-error-code"),
    }));
    return new Response(res.body, { status: res.status, headers });
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const releaseScanStart = event.cron === '30 0 * * *'; // 07:30 VN
    const releaseScanContinue = event.cron === '*/5 1-3 * * *'; // 08:00–10:55 VN bounded Cron chunks (no Queue needed)
    if (!releaseScanStart && !releaseScanContinue && !isSyncHour(new Date(event.scheduledTime))) return;
    const m = meter(env.DB);
    const raw = env.DB;
    env = { ...env, DB: m.db };
    ctx.waitUntil((async () => {
      try { await cron(); } finally {
        if (m.rowsRead() > 0 || m.rowsWritten() > 0) {
          await recordUsage(raw, m.rowsRead(), m.rowsWritten(), releaseScanStart || releaseScanContinue ? "library" : "cron");
        }
      }
    })());
    async function measureStep<T>(step: string, work: () => Promise<T>): Promise<T> {
      const reads = m.rowsRead();
      const writes = m.rowsWritten();
      try {
        return await work();
      } finally {
        console.log(JSON.stringify({
          event: "cron_d1_step", step, scheduledTime: event.scheduledTime,
          rowsRead: m.rowsRead() - reads, rowsWritten: m.rowsWritten() - writes,
        }));
      }
    }
    async function cron() {
      if (releaseScanStart) {
        await measureStep("release_scan_begin", () => beginReleaseCalendarScan(env));
        const state = await measureStep("release_scan_chunk", () => scanReleaseCalendar(env, 9));
        if (state.cursor === null && !state.failed.length) {
          await runReleaseNotifications(env, vnToday()).catch(error => console.warn('release notifications failed', error));
        }
        return;
      }
      if (releaseScanContinue) {
        if (!(await hasPendingReleaseScan(env))) return;
        const state = await measureStep("release_scan_chunk", () => scanReleaseCalendar(env, 9));
        if (state.cursor === null && !state.failed.length) {
          await runReleaseNotifications(env, vnToday()).catch(error => console.warn('release notifications failed', error));
        }
        return;
      }
      const today = vnToday();
      const sevenDay = LASTFM_ENABLED ? await env.DB.prepare("SELECT value FROM sync_state WHERE key = 'lastfm_7d_checked'").first<{ value: string }>() : null;
      const lookbackDays = lastfmLookbackDays(false, sevenDay?.value, today);
      const sync = await syncLastfm(env, { lookbackDays });
      if (lookbackDays === 7 && sync.complete) {
        await env.DB.prepare("INSERT OR REPLACE INTO sync_state (key, value, updated_at) VALUES ('lastfm_7d_checked', ?1, datetime('now'))")
          .bind(today).run();
      }
      const match = await measureStep("match_plays", () => matchPlays(env));
      const bonusFrom = new Date(Date.parse(today + 'T00:00:00Z') - 7 * 86400000).toISOString().slice(0, 10);
      await measureStep("bonus", () => evaluateBonusSinceDate(env, bonusFrom));
      await measureStep("listening_notifications", () => runListeningNotifications(env, today))
        .catch(error => console.warn('listening notifications failed', error));
      // New month / week / year periods can only appear once a day: check them on the first run of
      // each VN day (and keep checking until a run finds nothing missing).
      const checked = await env.DB.prepare("SELECT value FROM sync_state WHERE key = 'periods_checked'").first<{ value: string }>();
      let snaps: string[] = [], board: string[] = [];
      if (checked?.value !== today) {
        snaps = await measureStep("rank_snapshots", () => ensureSnapshots(env, today));
        board = await measureStep("period_board", () => ensureBoard(env, today));
        if (!snaps.length && !board.length) {
          await env.DB.prepare("INSERT OR REPLACE INTO sync_state (key, value, updated_at) VALUES ('periods_checked', ?1, datetime('now'))")
            .bind(today).run();
        }
      }
      // a few pictures per run (Last.fm / Deezer); the free plan allows ~50 subrequests per run
      // pictures don't change any number, so they don't make cached numbers stale (/artwork isn't cached)
      await measureStep("artwork", () => fillArtwork(env, 15)).catch(() => undefined);
      const changed = sync.inserted || sync.deleted || match.matched || snaps.length || board.length;
      await bumpThrottled(env, changed ? `+${sync.inserted} −${sync.deleted} plays, ${match.matched} matched, ${snaps.length + board.length} periods` : null);
    }
  },
} satisfies ExportedHandler<Env>;

// Cheap, per-user-action or debug routes are never cached.
const NO_CACHE = new Set(["/settings/excess-plays/reduce","/settings/excess-plays/add","/settings/excess-plays/ignore","/settings/excess-plays/snapshot-baseline","/settings/artist-ranking", "/artist-covers/generate", "/native-player/version", "/library/identity", "/data-version", "/library/generation", "/library/metadata", "/library/sync-request", "/artwork", "/usage", "/library/baseline-sync", "/status", "/recent", "/plays/reconciliation", "/library/playlists", "/library/playlists/local-projection", "/library/unmatched", "/library/search", "/settings/rules", "/settings/release-scan", "/settings/playlist-ranking", "/settings/playlist-ranking/preference", "/settings/alltime-ranking", "/settings/song-ranking", "/settings/gesture", "/settings/presentation", "/settings/album-groups", "/settings/bonus", "/bonus/events", "/bonus/revoke", "/board/compute", "/notifications/settings", "/playlist-covers", "/playlist-covers/image", "/playlist-covers/generate", "/local-sync/manifest", "/local-sync/snapshot", "/local-sync/delta"]);

/** All-time / history / detail numbers (see cache.ts); today and period charts are fast. */
function isSlow(url: URL) {
  const p = url.pathname, w = url.searchParams.get("window");
  if (["/summary", "/daily", "/artists/week", "/new-additions", "/library/tracks"].includes(p)) return false;
  if ((p === "/charts/songs" || p === "/charts/artists") && w !== "at" && w !== "ft0424") return false;
  return true;
}

/** Path + sorted query + today's date (responses without asOf depend on the day). */
function cacheKey(url: URL) {
  const q = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("&");
  const schema = url.pathname === "/summary" ? "|progress-peak-v3"
    : url.pathname === "/daily" ? "|weekday-average-min3-v3"
    : url.pathname === "/new-additions" ? "|library-only-v3"
    : url.pathname === "/history/songs" ? "|last-played-v1"
    : url.pathname.startsWith("/song/") ? "|rank-replay-effective-v5"
    : url.pathname === "/charts/songs" && url.searchParams.get("window") === "at" ? "|alltime-rule-v2"
    : "";
  const fixedDate = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("asOf") || "")
    && ["/overview", "/history/songs", "/artists/alltime", "/charts/songs", "/charts/artists", "/charts/albums"].includes(url.pathname);
  return `${url.pathname}?${q}|${fixedDate ? "fixed" : vnToday()}${schema}`;
}

async function route(req: Request, env: Env, url: URL, ctx?: ExecutionContext): Promise<Response> {
  if (!LASTFM_ENABLED && url.pathname === '/sync') return json({error:'lastfm_disabled',message:'Đồng bộ Last.fm đã tắt.'},403);
  if (!RECONCILIATION_ENABLED && url.pathname === '/plays/reconciliation') return json({error:'reconciliation_disabled',message:'Đối soát đã tắt.'},403);
  const num = (name: string, def: number, max: number) => Math.min(Number(url.searchParams.get(name) ?? def) || def, max);
  if (url.pathname.startsWith("/discovery/") && req.method === "GET") return workerDiscovery(env, url);

  if(url.pathname==='/settings/artist-ranking'){
    if(req.method==='POST'){
      const body=await req.json<{artist?:unknown;excluded?:unknown}>().catch(()=>null);
      const artist=typeof body?.artist==='string'?body.artist.normalize('NFC').trim():'';
      if(!artist||artist.length>300||/[\x00-\x1f]/.test(artist)||typeof body?.excluded!=='boolean')return json({error:'invalid_artist_preference'},400);
      const settings=await setArtistRankExcluded(env.DB,artist,body.excluded);
      await bumpVersion(env,'artist ranking preference',true);
      return json({settings});
    }
    return json({settings:{excluded:await artistRankExcludes(env.DB)}});
  }
  if(url.pathname==='/artist-covers/generate'&&req.method==='POST'){
    const body=await req.json<{artist?:unknown}>().catch(()=>null);
    const result=await generateArtistCover(env,typeof body?.artist==='string'?body.artist.trim():'',url.origin);
    return json(result,result.ok?200:result.status);
  }
  if(url.pathname==='/album-covers/generate'&&req.method==='POST'){
    const body=await req.json<{artist?:unknown;album?:unknown}>().catch(()=>null);
    const result=await generateAlbumCover(env,typeof body?.artist==='string'?body.artist.trim():'',
      typeof body?.album==='string'?body.album.trim():'',url.origin);
    return json(result,result.ok?200:result.status);
  }
  if(url.pathname==='/genre-covers/generate'&&req.method==='POST'){
    const body=await req.json<{genre?:unknown;displayName?:unknown}>().catch(()=>null);
    const result=await generateGenreCover(env,typeof body?.genre==='string'?body.genre.trim():'',
      typeof body?.displayName==='string'?body.displayName.trim():'',url.origin);
    return json(result,result.ok?200:result.status);
  }
  if(url.pathname==='/playlist-covers/generate'&&req.method==='POST'){
    const result=await generateAndSavePlaylistCover(env,await req.json().catch(()=>({})));
    return json(result,result.ok?200:result.status);
  }
  if(url.pathname==='/playlist-covers'){
    if(req.method==='POST'){
      const result=await savePlaylistCover(env,await req.json().catch(()=>({})));
      return json(result,result.ok?200:400);
    }
    return json(await listPlaylistCovers(env));
  }
  if(url.pathname==='/playlist-covers/image')return playlistCoverImage(env,url.searchParams.get('key')||'');

  if (url.pathname === "/local-sync/manifest") return json(await localSyncManifest(env, url));
  if (url.pathname === "/local-sync/snapshot") {
    const out = await localSyncSnapshot(env, url);
    return json(out, "error" in out ? 400 : 200);
  }
  if (url.pathname === "/local-sync/delta") return json(await localSyncDelta(env, url));

  if (url.pathname === "/status") {
    const plays = await env.DB.prepare(
      "SELECT source, COUNT(*) AS n, MIN(play_date) AS first, MAX(play_date) AS last FROM plays GROUP BY source",
    ).all();
    const sync = await env.DB.prepare("SELECT key, value, updated_at FROM sync_state").all();
    return json({ plays: plays.results, sync: sync.results, usage: await usage(env) });
  }

  if (url.pathname === "/sync" && req.method === "POST") {
    // Current clients mark deliberate taps. Older clients used this same endpoint
    // for a ten-minute foreground poll, so throttle unmarked calls server-wide.
    const manual = url.searchParams.get("manual") === "1";
    const last = await env.DB.prepare("SELECT updated_at FROM sync_state WHERE key = 'lastfm'").first<{ updated_at: string }>();
    const ago = last ? (Date.now() - Date.parse(last.updated_at.replace(" ", "T") + "Z")) / 1000 : Infinity;
    if (ago < (manual ? 60 : 3600)) return json({ skipped: true, reason: "vừa đồng bộ", updated_at: last!.updated_at });
    const claim = await env.DB.prepare(`INSERT INTO sync_state(key,value,updated_at) VALUES ('lastfm_request','running',datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value='running',updated_at=datetime('now')
      WHERE sync_state.updated_at < datetime('now','-2 minutes') RETURNING updated_at`).first();
    if (!claim) return json({ skipped: true, reason: "đang đồng bộ" });
    const today = vnToday();
    const sync = await syncLastfm(env, { lookbackDays: manual ? 7 : 2 });
    if (manual && sync.complete) {
      await env.DB.prepare("INSERT OR REPLACE INTO sync_state (key, value, updated_at) VALUES ('lastfm_7d_checked', ?1, datetime('now'))")
        .bind(today).run();
    }
    const match = await matchPlays(env);
    await evaluateBonusSinceDate(env,new Date(Date.parse(today+'T00:00:00Z')-7*86400000).toISOString().slice(0,10));
    await runListeningNotifications(env,today).catch(error=>console.warn('listening notifications failed',error));
    if (sync.inserted || sync.deleted || match.matched) await bumpVersion(env, `sync: +${sync.inserted} −${sync.deleted} plays, ${match.matched} matched`);
    return json({ sync, match });
  }

  if(url.pathname==='/notifications')return json(await listNotifications(env,num('limit',50,100),url.searchParams.get('before')));
  if(url.pathname==='/notifications/read'&&req.method==='POST'){
    await markNotificationsRead(env,await req.json().catch(()=>({})));
    return json({ok:true});
  }
  if(url.pathname==='/notifications/settings'){
    if(req.method==='POST')return json({settings:await saveNotificationSettings(env,await req.json().catch(()=>({})))});
    return json({settings:await getNotificationSettings(env)});
  }

  if (url.pathname === "/summary") {
    return json(await summary(env, url.searchParams.get("asOf") ?? vnToday()));
  }

  if (url.pathname === "/recent") {
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 20) || 20, 200);
    return json({ rows: await recentPlays(env, limit) });
  }

  if (url.pathname === "/history/day") {
    const date = (url.searchParams.get("date") ?? vnToday()).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date + "T00:00:00Z"))) {
      return json({ error: "invalid date" }, 400);
    }
    return json(await dayPlays(env, date));
  }

  if (url.pathname === "/memories/on-this-month") {
    const asOf = vnToday();
    const anchorYear = Number(url.searchParams.get("year") || asOf.slice(0, 4)) || Number(asOf.slice(0, 4));
    const month = Math.min(12, Math.max(1, Number(url.searchParams.get("month") || asOf.slice(5, 7)) || Number(asOf.slice(5, 7))));
    return json(await onThisMonthSummary(env, anchorYear, month, asOf));
  }

  if (url.pathname === "/insights/affinity") {
    const asOf = url.searchParams.get("asOf") || vnToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
      return json({ error: "invalid asOf" }, 400);
    }
    return json(await currentAffinityPlays(env, asOf));
  }

  if (url.pathname === "/insights/affinity-alltime") {
    const asOf = url.searchParams.get("asOf") || vnToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
      return json({ error: "invalid asOf" }, 400);
    }
    return json(await allTimeAffinitySummary(env, asOf));
  }

  if (url.pathname === "/insights/affinity-history") {
    const trackId = (url.searchParams.get("trackId") || "").trim();
    const asOf = url.searchParams.get("asOf") || vnToday();
    if (!trackId) return json({ error: "missing trackId" }, 400);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
      return json({ error: "invalid asOf" }, 400);
    }
    return json(await songAllTimeAffinityHistory(env, trackId, asOf));
  }

  if (url.pathname === "/insights/lifecycle") {
    const kind = url.searchParams.get("kind") || "song";
    const asOf = url.searchParams.get("asOf") || vnToday();
    const entityId = url.searchParams.get("entityId");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
      return json({ error: "invalid asOf" }, 400);
    }
    if (kind === "song") {
      return json(await songLifecycleQuery(env, asOf, entityId));
    }
    return json({ error: "unsupported kind" }, 400);
  }

  if (url.pathname === "/discovery/second-chance") {
    const asOf = url.searchParams.get("asOf") || vnToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
      return json({ error: "invalid asOf" }, 400);
    }
    return json(await secondChanceQuery(env, asOf));
  }

  if (url.pathname === "/discovery/second-chance/state" && req.method === "POST") {
    const body = (await req.json().catch(() => null)) as any;
    if (!body || typeof body !== "object") {
      return json({ error: "invalid body" }, 400);
    }
    return json(await saveSecondChanceState(env, body));
  }

  if (url.pathname === "/memories/emotions" && req.method === "GET") {
    return json(await getEmotionalTags(env));
  }

  if (url.pathname === "/memories/emotions" && req.method === "POST") {
    const body = (await req.json().catch(() => null)) as any;
    if (!body || typeof body !== "object") {
      return json({ error: "invalid body" }, 400);
    }
    return json(await upsertEmotionalTags(env, body.state || body));
  }

  if (url.pathname === "/memories/anchors" && req.method === "GET") {
    return json(await getMemoryAnchors(env));
  }

  if (url.pathname === "/memories/anchors" && req.method === "POST") {
    const body = (await req.json().catch(() => null)) as any;
    if (!body || typeof body !== "object") {
      return json({ error: "invalid body" }, 400);
    }
    return json(await upsertMemoryAnchors(env, body.state || body));
  }
  if (url.pathname === "/insights/artist-countries" && req.method === "GET") {
    return json(await getArtistCountries(env));
  }
  if (url.pathname === "/insights/artist-countries" && req.method === "POST") {
    const body = (await req.json().catch(() => null)) as any;
    if (!body || typeof body !== "object") {
      return json({ error: "invalid body" }, 400);
    }
    return json(await upsertArtistCountries(env, body.state || body));
  }
  if (url.pathname === "/insights/artist-countries/auto-fill" && req.method === "POST") {
    const body = (await req.json().catch(() => null)) as any;
    const artists = Array.isArray(body?.artists) ? body.artists : [];
    return json(await autoFillArtistCountries(env, artists));
  }
  if (url.pathname === "/insights/world-map" && req.method === "GET") {
    const rawFrom = (url.searchParams.get("from") || "").trim();
    const rawTo = (url.searchParams.get("to") || "").trim();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : undefined;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : undefined;
    return json(await worldMapQuery(env, from && to ? { from, to } : {}));
  }
  if (url.pathname === "/insights/personal-records" && req.method === "GET") {
    return json(await personalRecordsQuery(env, vnToday()));
  }
  if (url.pathname === "/insights/simulator-input" && req.method === "GET") {
    const mode = url.searchParams.get("mode") === "ft0424" ? "ft0424" : "at";
    return json(await simulatorInputQuery(env, mode, vnToday()));
  }
  if (url.pathname === "/memories/story" && req.method === "GET") {
    const asOf = vnToday();
    const rawKind = (url.searchParams.get("kind") || "month").trim();
    const kind = rawKind === "quarter" || rawKind === "year" ? rawKind : "month";
    const defaultKey =
      kind === "month"
        ? asOf.slice(0, 7)
        : kind === "quarter"
          ? `${asOf.slice(0, 4)}-Q${Math.ceil(Number(asOf.slice(5, 7)) / 3)}`
          : asOf.slice(0, 4);
    const key = (url.searchParams.get("key") || defaultKey).trim();
    return json(await musicStoryQuery(env, kind, key, asOf));
  }
  if (url.pathname === "/memories/saved-stories" && req.method === "GET") {
    return json(await getSavedStories(env));
  }
  if (url.pathname === "/memories/saved-stories" && req.method === "POST") {
    const body = (await req.json().catch(() => null)) as any;
    if (!body || typeof body !== "object") {
      return json({ error: "invalid body" }, 400);
    }
    return json(await upsertSavedStories(env, body.state || body));
  }
  if (url.pathname === "/memories/on-this-day") {
    const asOf = vnToday();
    const rawDate = (url.searchParams.get("date") || asOf).trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : asOf;
    const includeRecent = url.searchParams.get("includeRecent") === "1";
    return json(await onThisDayPlays(env, date, asOf, includeRecent));
  }
  if (url.pathname === "/insights/calendar") {
    const asOf = vnToday();
    const rawFrom = (url.searchParams.get("from") || `${asOf.slice(0, 4)}-01-01`).trim();
    const rawTo = (url.searchParams.get("to") || asOf).trim();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : `${asOf.slice(0, 4)}-01-01`;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : asOf;
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    return json(await calendarDays(env, lo, hi, asOf, {
      mode: url.searchParams.get("mode"),
      q: url.searchParams.get("q"),
      artist: url.searchParams.get("artist"),
      trackId: url.searchParams.get("trackId"),
    }));
  }
  if (url.pathname === "/insights/sessions") {
    const asOf = vnToday();
    const to = (url.searchParams.get("to") ?? asOf).trim();
    const defaultFrom = new Date(Date.parse(to + "T00:00:00Z") - 6 * 86400000).toISOString().slice(0, 10);
    const from = (url.searchParams.get("from") ?? defaultFrom).trim();
    const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + "T00:00:00Z"));
    if (!valid(from) || !valid(to) || from > to) {
      return json({ error: "invalid date range" }, 400);
    }
    return json(await rangePlays(env, from, to, asOf));
  }

  if (url.pathname === "/history/longevity-index") {
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    return json(await listeningLongevityIndex(env, asOf));
  }
  if (url.pathname === "/history/eras-input") {
    return json(await musicalErasInput(env, url.searchParams.get("asOf") ?? vnToday()));
  }

  if (url.pathname === "/history/track-hours") {
    return json(await trackHoursInput(env, url.searchParams.get("asOf") ?? vnToday()));
  }

  if (url.pathname === "/integrity/report") {
    const rawDays = (url.searchParams.get("days") ?? "30").trim();
    const w: IntegrityWindow = rawDays === "90" ? "90" : rawDays === "all" ? "all" : "30";
    return json(await integrityReport(env, w));
  }

  if (url.pathname === "/milestones") {
    const kind = (url.searchParams.get("kind") ?? "").trim() as MilestoneEntityKind;
    const id = (url.searchParams.get("id") ?? "").trim();
    if (!["song", "artist", "album"].includes(kind) || !id) {
      return json({ error: "invalid kind or id" }, 400);
    }
    return json(await milestonesInput(env, kind, id, url.searchParams.get("asOf") ?? vnToday()));
  }

  if (url.pathname === "/playlist-versions") {
    if (req.method === "POST") {
      const body = await req.json().catch(() => null);
      return json(await savePlaylistVersions(env, body));
    }
    const playlistKey = (url.searchParams.get("playlistKey") ?? "").trim();
    if (!playlistKey) return json({ error: "playlistKey required" }, 400);
    const nameKey = (url.searchParams.get("nameKey") ?? "").trim();
    return json(await listPlaylistVersions(env, playlistKey, nameKey));
  }

  if (url.pathname === "/plays/reconciliation") {
    const requested = Number(url.searchParams.get("limit") ?? 0) || 0;
    const limit = requested > 0 ? Math.min(requested, 100) : undefined;
    return json({ rows: await pendingReconciliationPlays(env, limit) });
  }

  if (url.pathname === "/history/period") {
    const scope = url.searchParams.get("scope") ?? "";
    const kind = url.searchParams.get("kind") ?? "songs";
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    if (!/^(ft0424|week|\d{4}(-(?:0[1-9]|1[0-2]))?)$/.test(scope) || !["songs", "artists", "monthSongs"].includes(kind)
      || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(Date.parse(asOf))) return json({ error: "invalid period" }, 400);
    return json(await periodRankHistory(env, scope, asOf, kind, url.searchParams.get("sort") ?? "hours", Number(url.searchParams.get("limit")) || 5000));
  }

  if (url.pathname === "/daily") {
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    const [days, byHour] = await Promise.all([dailyThisWeek(env, asOf), hourlyToday(env, asOf)]);
    return json({ asOf, days, byHour });
  }

  if (url.pathname === "/charts/songs") {
    const window = url.searchParams.get("window") ?? "1m";
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 5000);
    if (window === "at" || window === "ft0424") {
      const rows = window === "at" ? (await songsAt(env, asOf)).slice(0, limit) : await allTimeChart(env, window, asOf, limit);
      return json({ window, asOf, rows });
    }
    if (window === "week" || window === "month") {
      const { from, to } = calendarPeriod(window, asOf);
      const prev = previousPeriod(window, from);
      const [rows, before] = await Promise.all([
        periodSongRank(env, window, from, to, limit),
        periodSongRank(env, window, prev.from, prev.to, 5000),
      ]);
      return json({ window, from, to, previousPeriod: prev, rows: withChange(rows, before, (r) => r.track_id) });
    }
    if (!(window in WINDOWS)) return json({ error: `window must be week, month, at, ft0424 or one of ${Object.keys(WINDOWS)}` }, 400);
    return json({ window, asOf, rows: await songChart(env, window as Window, asOf, limit) });
  }

  if (url.pathname === "/charts/artists") {
    const window = (url.searchParams.get("window") ?? "1m") as ArtistWindow;
    const valid: ArtistWindow[] = ["at", "ft0424", "7d", "1m", "100d", "week", "month"];
    if (!valid.includes(window)) return json({ error: `window must be one of ${valid}` }, 400);
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 5000);
    const period = window === "week" || window === "month" ? calendarPeriod(window, asOf) : null;
    if (period) {
      const prev = previousPeriod(window as "week" | "month", period.from);
      const [rows, before] = await Promise.all([
        artistChart(env, window, asOf, period.from, limit),
        artistChart(env, window, prev.to, prev.from, 100000),
      ]);
      return json({ window, asOf, from: period.from, previousPeriod: prev, rows: withChange(rows, before, (r) => r.artist) });
    }
    const rows = await artistChart(env, window, asOf, asOf, limit);
    return json({ window, asOf, rows });
  }

  if (url.pathname === "/charts/albums") {
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 5000);
    return json({ window: "at", asOf, rows: await albumChart(env, asOf, limit) });
  }

  if (url.pathname === "/history/albums") {
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    const artist = url.searchParams.get("artist")?.trim() ?? "";
    const album = url.searchParams.get("album")?.trim() ?? "";
    if (!artist || !album) return json({ error: "artist and album are required" }, 400);
    return json({ asOf, artist, album, ...(await albumHistory(env, asOf, artist, album, num("months", 36, 60))) });
  }

  if (url.pathname === "/history/albums-summary") {
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    return json(await albumHistorySummary(env, asOf, num("limit", 500, 1000)));
  }

  if (url.pathname === "/points/artists") {
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    return json({ asOf, ...(await artistPointsMemo(env, asOf)) });
  }

  if (url.pathname === "/board") {
    const kind = url.searchParams.get("kind") as BoardKind | null;
    if (kind && !["ww", "mm", "yy"].includes(kind)) return json({ error: "kind must be ww, mm or yy" }, 400);
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 20) || 20, 200);
    return json({ periods: await boardList(env, kind, limit) });
  }

  const asOfParam = url.searchParams.get("asOf") ?? vnToday();

  if (url.pathname === "/artists/alltime") {
    const sort = url.searchParams.get("sort") ?? "hours";
    if (!["hours", "plays", "points"].includes(sort)) return json({ error: "sort must be hours, plays or points" }, 400);
    return json(await artistsAllTime(env, asOfParam, sort as "hours" | "plays" | "points", num("limit", 100, 5000)));
  }

  if (url.pathname === "/artists/week") {
    return json(await artistsThisWeek(env, asOfParam, num("limit", 10, 50)));
  }

  if (url.pathname === "/history/artists") {
    return json({ asOf: asOfParam, ...(await artistHistory(env, asOfParam, num("months", 12, 60), num("top", 50, 300))) });
  }

  const artistPath = url.pathname.match(/^\/artist\/(.+)$/);
  if (artistPath) {
    const detail = await artistDetail(env, decodeURIComponent(artistPath[1]), asOfParam);
    return detail ? json(detail) : json({ error: "artist not found" }, 404);
  }

  const songPath = url.pathname.match(/^\/song\/([^/]+)$/);
  if (songPath) {
    const detail = await songDetail(env, decodeURIComponent(songPath[1]), asOfParam);
    return detail ? json(detail) : json({ error: "song not found" }, 404);
  }

  if (url.pathname === "/library") {
    return json({ ...(await librarySummary(env)), libraryRequest: await librarySyncRequest(env), usage: await usage(env) });
  }

  if (url.pathname === "/library/playlists") {
    const snapshot = await playlistSnapshot(env);
    return snapshot ? json(snapshot) : json({ error: "playlist snapshot not found" }, 404);
  }

  if (url.pathname === "/library/playlists/local-projection" && req.method === "POST") {
    const result = await backfillPlaylistLocalProjection(env);
    return json(result, result.ok ? 200 : 404);
  }

  if (url.pathname === "/library/unmatched") {
    return json({ rows: await unmatched(env, num("limit", 30, 100), Number(url.searchParams.get("offset") ?? 0) || 0) });
  }

  if (url.pathname === "/library/search") {
    const q = (url.searchParams.get("q") ?? "").trim();
    if (q.length < 2) return json({ error: "q needs at least 2 characters" }, 400);
    return json({ q, ...(await searchLibrary(env, q, num("limit", 15, 50))) });
  }

  if (url.pathname === "/library/match" && req.method === "POST") {
    const out = await matchManually(env, (await req.json().catch(() => ({}))) as any);
    if (!("error" in out)) await bumpVersion(env, "manual match", true);
    return json(out, "error" in out ? 400 : 200);
  }

  if (url.pathname === "/library/sync-request") {
    if (req.method === "POST") return json(await requestLibrarySync(env, ctx));
    return json(await librarySyncRequest(env));
  }

  if (url.pathname === "/library/native-sync" && req.method === "POST") {
    const body = (await req.json().catch(() => ({}))) as any;
    const mode = body?.mode === "delta" ? "delta" : "full";
    const out = await importNativeLibrarySnapshot(env, body);
    const bonusMetadata = !("error" in out) && Array.isArray(body?.tracks)
      ? await revalidateBonusTrackMetadata(env,body.tracks.map((row:any)=>String(row?.id||row?.track_id||'')).filter(Boolean)).catch(error=>({error:String(error)}))
      : {checked:0,changed:0};
    return json({...out,bonusMetadata}, "requires_full" in out && out.requires_full ? 409 : "error" in out ? 400 : 200, {"x-sync-mode": mode});
  }

  if (url.pathname === "/plays/native" && req.method === "POST") {
    const out = await importNativePlays(env, await req.json().catch(() => ({})));
    const bonus = "acceptedEventIds" in out && Array.isArray(out.acceptedEventIds)
      ? await evaluateBonusForNativeEventIds(env, out.acceptedEventIds).catch(error => ({error:String(error)}))
      : {evaluated:0,awarded:0};
    console.log(JSON.stringify({ event: "native_play_import", ...out }));
    const status = "error" in out
      ? out.error === "all_events_rejected" ? 422 : out.error === "too_many_events" ? 413 : 400
      : "error" in bonus ? 500 : 200;
    return json({...out,bonus}, status);
  }

  if (url.pathname === "/plays/apple-counts/reconcile" && req.method === "POST") {
    const body:any=await req.json().catch(()=>({}));
    const ids=Array.isArray(body.trackIds)?[...new Set<string>(body.trackIds.filter((id:unknown)=>typeof id==='string'&&/^TR[0-9]+$/.test(id)))]:[];
    if(!ids.length||ids.length>100)return json({error:'invalid_track_ids'},400);
    const estimatedCount=await reconcileAppleCounts(env,ids);
    return json({ok:true,trackIds:ids,estimatedCount});
  }

  if (url.pathname === "/plays/reconcile" && req.method === "POST") {
    const body:any = await req.json().catch(() => ({}));
    // Deleting explicitly selected plays is independent of duplicate review.
    // Explicit user OK/Merge/Delete is available independently of Last.fm sync.
    const out = await reconcilePlays(env, body);
    console.log(JSON.stringify({ event: "manual_play_reconciliation", ...out }));
    return json(out, "error" in out ? 400 : 200);
  }

  if (url.pathname === "/settings/bonus") {
    if (req.method === "POST") {
      const out=await saveBonusSettings(env,await req.json().catch(()=>({})));
      return json(out,"error" in out?400:200);
    }
    return json(await bonusSettings(env));
  }
  if (url.pathname === "/bonus/events") return json(await bonusEvents(env,url));
  if (url.pathname === "/bonus/dashboard") return json(await bonusDashboard(env,url));
  if (url.pathname === "/bonus/track") {
    const trackId=String(url.searchParams.get("trackId")||"");
    if(!trackId)return json({error:"track_id_required"},400);
    return json(await bonusTrackProjection(env,trackId,url.searchParams.get("from")||undefined,url.searchParams.get("to")||undefined));
  }
  if (url.pathname === "/bonus/revoke" && req.method === "POST") {
    const body:any=await req.json().catch(()=>({}));
    const out=await revokeBonusEvent(env,String(body.eventId||""),String(body.reason||"manual_revoke"),body);
    return json(out,"error" in out?400:200);
  }

  if (url.pathname === "/native-player/version") return json(await nativePlayerVersion(env, vnToday()));
  if (url.pathname === "/library/identity") {
    const snapshot = await nativeLibraryIdentity(env, url.searchParams.get("revision") ?? "");
    return snapshot ? json(snapshot) : json({error: "library_changed"}, 409);
  }

  if (url.pathname === "/data-version") {
    const query = revisionQuery({library:'core',libraryActivity:true,libraryRatings:true,rules:true,plays:'all',snapshots:true,board:'all'});
    const state = await env.DB.prepare(`SELECT ${query.sql} AS revision`).bind(...query.args).first<{revision:string}>();
    return json({revision: `dependencies-v2:${state?.revision ?? '0'}`, day: vnToday()});
  }
  if (url.pathname === "/library/generation") {
    const row = await env.DB.prepare("SELECT generation FROM library_generation WHERE id=1").first<{generation:number}>();
    return json({generation:String(row?.generation ?? 0)});
  }
  if (url.pathname === "/library/metadata") {
    const generation = await env.DB.prepare("SELECT generation FROM library_generation WHERE id=1").first<{generation:number}>();
    const rows = await libraryMetadata(env,Number(url.searchParams.get("offset") ?? 0)||0,num("limit",1000,1000));
    const after = await env.DB.prepare("SELECT generation FROM library_generation WHERE id=1").first<{generation:number}>();
    if (generation?.generation !== after?.generation || String(after?.generation) !== url.searchParams.get("generation")) return json({error:"library_changed"},409);
    return json({generation:String(after?.generation),rows});
  }

  if (url.pathname === "/library/tracks") {
    return json({ rows: await libraryTracks(env, Number(url.searchParams.get("offset") ?? 0) || 0, num("limit", 1000, 1000)) });
  }

  if (url.pathname === "/library/import" && req.method === "POST") {
    const out = await importLibrary(env, (await req.json().catch(() => ({}))) as any);
    return json(out, "error" in out ? 400 : 200);
  }

  if (url.pathname === "/usage") return json(await usage(env));

  if (url.pathname === "/artwork") return cachedArtwork(env, async () => json(await artworkMap(env)));

  if (url.pathname === "/artwork/fill" && req.method === "POST") {
    const out = await fillArtwork(env, Math.min(Number(url.searchParams.get("n") ?? 20) || 20, 20));
    return json(out);
  }

  if (url.pathname === "/library/title-rules") {
    if (req.method === "POST") {
      const body = (await req.json().catch(() => null)) as any;
      const list = Array.isArray(body) ? body : Array.isArray(body?.rules) ? body.rules : [];
      // also accept the {b, c} shape of the user's rule list (b = Last.fm title, c = library title)
      const rules = list.map((r: any) => ({ from: r.from ?? r.b, to: r.to ?? r.c, artist: r.artist, track_id: r.track_id }));
      const results = await addTitleRules(env, rules);
      await resetUnmatched(env);
      await env.DB.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES('rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1").bind().run().catch(() => undefined);
      await bumpVersion(env, "title rules", true);
      return json({ results });
    }
    if (req.method === "DELETE") {
      const out = await deleteTitleRule(env, url.searchParams.get("from") ?? "");
      await env.DB.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES('rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1").bind().run().catch(() => undefined);
      await bumpVersion(env, "title rules", true);
      return json(out);
    }
    return json({ rules: await listTitleRules(env) });
  }

  if (url.pathname === "/library/baseline-sync") {
    if (req.method === "POST") {
      return json({
        error: "baseline_sync_retired",
        message: "Baseline lịch sử được giữ nguyên; thao tác cộng tự động đã bị khóa để tránh đếm trùng lượt native.",
      }, 410);
    }
    return json({ ...(await previewBaselineSync(env)), mode: "preview" });
  }

  if (url.pathname === "/settings/rules") {
    if (req.method === "POST") {
      const rules = await setRules(env, (await req.json().catch(() => ({}))) as any);
      await resetUnmatched(env); // let the matcher retry with the new rules
      await bumpVersion(env, "rules", true);
      return json({ rules });
    }
    return json({ rules: (await librarySummary(env)).rules });
  }

  if (url.pathname === "/settings/release-scan") {
    if (req.method === "POST") return json({ settings: await saveReleaseScanSettings(env.DB, await req.json().catch(() => ({}))) });
    return json({ settings: await getReleaseScanSettings(env.DB) });
  }

  if (url.pathname === "/settings/playlist-ranking") {
    if (req.method === "POST") {
      const {history: _history, ...settings} = await savePlaylistRankingSettings(env.DB, await req.json().catch(() => ({})));
      await bumpPlaylistProjectionRevision(env.DB);
      // A write acknowledgement must not re-import history into older clients:
      // their merge -> render -> save cycle can otherwise echo forever. GET is complete.
      return json({settings});
    }
    return json({ settings: await getPlaylistRankingSettings(env.DB) });
  }

  if (url.pathname === "/settings/playlist-ranking/preference") {
    if (req.method !== "POST") return json({error:"method_not_allowed"},405);
    const result=await savePlaylistPreferenceCommand(env.DB,await req.json().catch(() => ({})));
    if(result.ok)await bumpPlaylistProjectionRevision(env.DB);
    return result.ok?json(result):json({error:result.error},result.error==='playlist_ranking_settings_conflict'?503:400);
  }

  if (url.pathname === "/settings/playlist-ranking/projection") {
    if(req.method==='POST'){
      const input=await req.json().catch(()=>({})) as any;
      if(input.action==='activity'){
        const activity=await savePlaylistActivity(env.DB,input,env);
        return activity.ok?json(activity):json({error:activity.error},400);
      }
      const previous=await getCanonicalPlaylistRanks(env.DB,false,env,{includeAlbumActivity:false});
      const result=await savePlaylistRankProjection(env.DB,input,env);
      if(result.ok)await storeNotificationEvents(env,detectPlaylistRankEvents(previous.rows,result.rows,vnToday()));
      return result.ok?json(result):json({error:result.error},400);
    }
    return json(await getCanonicalPlaylistRanks(env.DB,url.searchParams.get("activity")==="1",env));
  }

  if (url.pathname === "/settings/alltime-ranking") {
    if (req.method === "POST") {
      const saved = await saveAllTimeRankingSettings(env.DB, await req.json().catch(() => ({})));
      if (saved.changed) {
        await invalidateHistoricalMonthsFrom(env.DB);
        await bumpVersion(env, "all-time ranking formula", true);
      }
      return json({ settings: saved.settings });
    }
    return json({ settings: await getAllTimeRankingSettings(env.DB) });
  }

  if (url.pathname === "/settings/song-ranking") {
    if (req.method === "POST") {
      const body = (await req.json().catch(() => ({}))) as { track_id?: string; weight?: number; contextual?: boolean; stop_rating?: boolean; no_rating?: boolean };
      const weight = typeof body.weight === "number" ? body.weight : body.contextual === true ? 0.9 : body.contextual === false ? 1 : NaN;
      const hasWeight = Number.isFinite(weight);
      const hasStopRating = typeof body.stop_rating === "boolean";
      const hasNoRating = typeof body.no_rating === "boolean";
      if (!body.track_id || (!hasWeight && !hasStopRating && !hasNoRating) || (hasWeight && !isSongRankingWeight(weight))) return json({ error: "track_id and a valid weight, stop_rating or no_rating are required" }, 400);
      let setting = hasWeight ? await saveSongRankingWeight(env, body.track_id, weight) : await getSongRankingWeight(env, body.track_id);
      if (setting && hasStopRating) setting = await saveSongStopRating(env, body.track_id, body.stop_rating!);
      if (setting && hasNoRating) setting = await saveSongNoRating(env, body.track_id, body.no_rating!);
      if (!setting) return json({ error: "song not found" }, 404);
      await invalidateHistoricalMonthsFrom(env.DB);
      await bumpVersion(env, `song ranking: ${body.track_id} ${setting.weight}${setting.stop_rating ? " stop" : ""}${setting.no_rating ? " no-rating" : ""}`, true);
      return json({ setting });
    }
    const setting = await getSongRankingWeight(env, url.searchParams.get("track_id") ?? "");
    return setting ? json({ setting }) : json({ error: "song not found" }, 404);
  }

  if (url.pathname === "/settings/gesture") {
    if (req.method === "POST") {
      return json({ settings: await saveGestureSettings(env.DB, await req.json().catch(() => ({}))) });
    }
    return json({ settings: await getGestureSettings(env.DB) });
  }

  if (url.pathname === "/settings/presentation") {
    if (req.method === "POST") {
      const settings = await savePresentationSettings(env.DB, await req.json().catch(() => ({})));
      return settings ? json({ settings }) : json({ error: "invalid presentation settings" }, 400);
    }
    return json({ settings: await getPresentationSettings(env.DB) });
  }

  if(url.pathname === "/settings/random-playback") {
    if(req.method==='POST'){
      const row=await saveRandomPlayback(env.DB,await req.json().catch(()=>null));
      if(row)await env.DB.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES('random-playback','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1").bind().run().catch(()=>undefined);
      return row?json({row}):json({error:'Invalid playback preference'},400);
    }
    return json({rows:await getRandomPlayback(env.DB)});
  }
  if(url.pathname === "/settings/album-favorites") {
    if(req.method==='POST'){
      const row=await saveAlbumFavorite(env.DB,await req.json().catch(()=>null));
      if(row)await env.DB.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES('album-favorites','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1").bind().run().catch(()=>undefined);
      return row?json({row}):json({error:'Invalid album favorite'},400);
    }
    return json({rows:await getAlbumFavorites(env.DB)});
  }

  const bumpExcessPlays = () => env.DB.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES('excess-plays','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1").bind().run().catch(() => undefined);

  if (url.pathname === "/settings/excess-plays") {
    if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    return json({ rows: await listExcessPlays(env) });
  }

  if (url.pathname === "/settings/excess-plays/reduce") {
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const body = (await req.json().catch(() => ({}))) as { trackId?: unknown; amount?: unknown };
    const result = await reduceExcessPlays(env, body);
    if ("error" in result) return json(result, 400);
    await bumpExcessPlays();
    await bumpVersion(env, `reduced ${result.reduced} excess plays on ${result.trackId}`, true);
    return json(result);
  }

  if (url.pathname === "/settings/excess-plays/add") {
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const body = (await req.json().catch(() => ({}))) as { trackId?: unknown; amount?: unknown };
    const result = await addDeficitPlays(env, body);
    if ("error" in result) return json(result, 400);
    await bumpExcessPlays();
    await bumpVersion(env, `added ${result.added} deficit plays on ${result.trackId}`, true);
    return json(result);
  }

  if (url.pathname === "/settings/excess-plays/ignore") {
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const body = (await req.json().catch(() => ({}))) as { trackId?: unknown; ignored?: unknown };
    const result = await setExcessPlayIgnored(env, body);
    if ("error" in result) return json(result, 400);
    await bumpExcessPlays();
    return json(result);
  }

  if (url.pathname === "/settings/excess-plays/snapshot-baseline") {
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const result = await snapshotExcessPlaysBaseline(env);
    await bumpExcessPlays();
    return json(result);
  }

  if (url.pathname === "/settings/song-merges") {
    if(req.method!=="GET")return json({error:"method_not_allowed"},405);
    return json({rows:await listSongMerges(env.DB)});
  }

  if (url.pathname === "/settings/album-groups") {
    if (req.method === "POST") {
      const saved = await addAlbumGroup(env, await req.json().catch(() => ({})));
      if (saved.error) return json({ error: saved.error }, 400);
      if (saved.changed) await bumpVersion(env, "album group added", true);
      return json({ settings: saved.settings });
    }
    if (req.method === "DELETE") {
      const body = await req.json().catch(() => ({})) as { artist?: unknown; edition?: unknown };
      const saved = await deleteAlbumGroup(
        env,
        body.artist ?? url.searchParams.get("artist"),
        body.edition ?? url.searchParams.get("edition"),
      );
      if (saved.error) return json({ error: saved.error }, 400);
      if (saved.changed) await bumpVersion(env, "album group removed", true);
      return json({ settings: saved.settings });
    }
    return json({ settings: await getAlbumGroupSettings(env.DB) });
  }

  if (url.pathname === "/board/compute") {
    // Recompute one period without storing it (used to compare with Lark's board).
    const kind = url.searchParams.get("kind") as BoardKind;
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    if (!["ww", "mm", "yy"].includes(kind) || !/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to)) {
      return json({ error: "kind (ww|mm|yy), from and to (YYYY-MM-DD) are required" }, 400);
    }
    return json({ kind, from, to, entries: await computeBoard(env, kind, from, to) });
  }

  if (url.pathname === "/history/artist-streaks" || url.pathname === "/history/album-streaks") {
    return json(await collectionStreaks(env, vnToday(), url.pathname === "/history/artist-streaks" ? "artists" : "albums"));
  }
  if (url.pathname === "/history/current-streaks") return json(await currentStreaks(env,vnToday()));
  if (url.pathname === "/history/song-streaks") {
    return json(await songStreaks(env, vnToday()));
  }
  if (url.pathname === "/history/songs") {
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    const top = Math.min(Number(url.searchParams.get("top") ?? 100) || 100, 5000);
    const months = Math.min(Number(url.searchParams.get("months") ?? 18) || 18, 36);
    return json({ asOf, ...(await songHistory(env, asOf, top, months)) });
  }

  if (url.pathname === "/history/song-ranks") {
    const ids = (url.searchParams.get("ids") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
    if (!ids.length) return json({ error: "ids is required" }, 400);
    const months = Math.min(Number(url.searchParams.get("months") ?? 36) || 36, 60);
    return json(await scopedSongHistory(env, ids, months, url.searchParams.get("asOf") ?? vnToday()));
  }

  if (url.pathname === "/new-additions") {
    const scope = url.searchParams.get("scope") ?? "", asOf = url.searchParams.get("asOf") ?? vnToday();
    if (!/^\d{4}(-(?:0[1-9]|1[0-2]))?$/.test(scope) || !/^\d{4}-\d{2}-\d{2}$/.test(asOf))
      return json({ error: "scope must be YYYY or YYYY-MM; asOf must be YYYY-MM-DD" }, 400);
    return json(await newAdditions(env, scope, asOf, num("limit", 25, 5000)));
  }
  if (url.pathname === "/overview") {
    const scope = url.searchParams.get("scope") ?? "all";
    if (!/^(all|ft0424|week|15d|1m|\d{4}|\d{4}-\d{2})$/.test(scope)) return json({ error: "scope must be all, ft0424, week, 15d, 1m, YYYY or YYYY-MM" }, 400);
    return json(await overview(env, scope, url.searchParams.get("asOf") ?? vnToday(), num("limit", 25, 5000)));
  }

  if (url.pathname === "/ratings") {
    return json({ rows: await ratings(env, url.searchParams.get("asOf") ?? vnToday()) });
  }

  if (url.pathname === "/star-up") {
    const asOf = url.searchParams.get("asOf") ?? vnToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return json({ error: "asOf must be YYYY-MM-DD" }, 400);
    return json(await starUpCandidates(env, asOf));
  }

  if (url.pathname === "/release-years") {
    return json({ rows: await releaseYears(env) });
  }

  if (url.pathname === "/snapshots" && req.method === "POST") {
    const added = await ensureSnapshots(env, vnToday());
    const board = await ensureBoard(env, vnToday());
    if (added.length || board.length) await bumpVersion(env, `snapshots: ${[...added, ...board].join(", ")}`);
    return json({ added, board });
  }

  if (url.pathname === "/match" && req.method === "POST") {
    const match = await matchPlays(env);
    const today=vnToday();
    await evaluateBonusSinceDate(env,new Date(Date.parse(today+'T00:00:00Z')-7*86400000).toISOString().slice(0,10));
    if (match.matched) await bumpVersion(env, `match: ${match.matched}`);
    return json(match);
  }

  return json({ error: "not found" }, 404);
}

import { API_BASE, API_TOKEN, BROWSER_PREVIEW, IOS_APP, MAC_APP } from '@/config';
import {
  loadLocalCurrentStreaksInNativeApp, applyLocalStatsInNativeApp, fetchLocalSyncJSONInNativeApp, localStatsStatusInNativeApp,
  loadLocalAlbumAllTimeInNativeApp, loadLocalAllTimeInNativeApp, loadLocalArtistAllTimeInNativeApp,
  loadLocalNotificationsInNativeApp, loadLocalRecentAPIInNativeApp, loadLocalReconciliationInNativeApp,
  loadLocalReleaseYearsInNativeApp, loadLocalSummaryInNativeApp, loadLocalDailyInNativeApp,
  loadLocalOverviewInNativeApp, loadLocalSongChartInNativeApp, loadLocalArtistChartInNativeApp,
  loadLocalScopedSongHistoryInNativeApp, loadLocalSongHistoryInNativeApp, loadLocalSongStreaksInNativeApp, loadLocalCollectionStreaksInNativeApp, loadLocalSongDetailInNativeApp,
  loadLocalCurrentAffinityInNativeApp, loadLocalAllTimeAffinityInNativeApp, loadLocalAffinityHistoryInNativeApp,
  loadLocalStatsActionInNativeApp,
  loadLocalPeriodHistoryInNativeApp,
  loadLocalArtistHistoryInNativeApp,
  loadLocalArtistDetailInNativeApp, loadLocalAlbumHistoryInNativeApp,
  loadLocalAlbumHistorySummaryInNativeApp,
  loadLocalLibraryGenerationInNativeApp, loadLocalLibraryMetadataInNativeApp,
  loadLocalLibrarySummaryInNativeApp, loadLocalUnmatchedInNativeApp,
  loadLocalSongRankingSettingInNativeApp,
  loadLocalBonusEventsInNativeApp, loadLocalBonusSettingsInNativeApp, loadLocalBonusTrackInNativeApp,
  loadLocalRatingsInNativeApp,
  loadLocalSettingInNativeApp, loadLocalBoardInNativeApp,
  loadLocalArtistPointsInNativeApp, loadLocalArtistsAllTimeInNativeApp, loadLocalArtistsWeekInNativeApp,
  loadLocalNewAdditionsInNativeApp,
  searchLocalLibraryInNativeApp, loadLocalTitleRulesInNativeApp,
} from '@/lib/ios-bridge';
import { loadLocalStarUp } from '@/lib/local-star-up';
import { onThisDayTargetDates } from '../../../../shared/on-this-day';
import type { StoryPeriodKind } from '../../../../shared/music-story';
import {
  buildLocalBonusDashboard,
  buildLocalLongevityIndex,
  buildLocalMusicStory,
  buildLocalPersonalRecords,
  buildLocalSongLifecycle,
  computeLocalStoryBounds,
} from '@/lib/local-insights';

async function loadCompactConfirmedErasJson(): Promise<string | undefined> {
  try {
    const mod = await import('@/lib/eras-index-store');
    const loaded = await mod.loadSharedMusicalEras();
    const compact = (loaded?.result?.segments || [])
      .filter(seg => seg.kind === 'era')
      .map(seg => {
        const t10 = (seg.topSongs || [])
          .slice(0, 10)
          .map(s => String(s.trackId || '').trim())
          .filter(Boolean);
        return {
          id: seg.id,
          s: seg.startDate || `${seg.startMonth}-01`,
          e: seg.endDate || `${seg.endMonth}-31`,
          t10,
          sig: t10[0] || null,
        };
      });
    return compact.length ? JSON.stringify(compact) : undefined;
  } catch {
    return undefined;
  }
}

type Parity = {ok?: boolean; lastfmFrom?: string; engineVersion?: string};
type MirrorReady = {schemaVersion?: number; lastfmFrom?: string};
const RANKING_ENGINE_VERSION = 'native-ranking-sql-v1';
// Keep the read gate aligned with the local-sync importer and native store.
// A stale value here made a healthy schema-v2 SQLite mirror look unverified,
// leaving the obsolete multi-megabyte aggregate alive after every launch.
const SCHEMA_VERSION = 2;
let durableReadiness: Promise<{lastfmFrom: string; rankReady: boolean} | null> | null = null;

function readiness() {
  // The installed Mac shell uses the desktop preview bundle with its native bridge enabled.
  if (!(MAC_APP || IOS_APP && !BROWSER_PREVIEW) || typeof window === 'undefined') return null;
  try {
    const parity = JSON.parse(window.localStorage.getItem('music-stats:local-rank-parity:v1') || 'null') as Parity | null;
    const mirror = JSON.parse(window.localStorage.getItem('music-stats:local-mirror-ready:v1') || 'null') as MirrorReady | null;
    const legacyVerified = parity?.ok === true && parity.engineVersion == null;
    const rankReady = parity?.ok === true
      && (parity.engineVersion === RANKING_ENGINE_VERSION || legacyVerified);
    const mirrorReady = mirror?.schemaVersion === SCHEMA_VERSION || rankReady;
    const lastfmFrom = String(mirror?.lastfmFrom || parity?.lastfmFrom || '');
    return mirrorReady && /^\d{4}-\d{2}-\d{2}$/.test(lastfmFrom)
      ? {lastfmFrom, rankReady} : null;
  } catch { return null; }
}

/**
 * A durable WebView marker is not permission to serve ranking routes without
 * checking native SQLite. It is only a startup hint that prevents parsing the
 * obsolete aggregate while Capacitor finishes registering its native bridge.
 */
export function hasStoredLocalStatsMirrorMarker() {
  return !!readiness()?.lastfmFrom;
}

const LOCAL_SETTINGS_ROUTES = new Set([
  '/settings/song-ranking',
  '/settings/bonus',
  '/settings/artist-ranking',
  '/settings/presentation',
  '/settings/gesture',
  '/settings/playlist-ranking',
  '/settings/alltime-ranking',
  '/settings/release-scan',
  '/settings/album-groups',
]);

function factualMirrorRoute(pathname: string) {
  return pathname === '/recent' || pathname === '/plays/reconciliation'
    || pathname === '/board' || pathname === '/notifications'
    || pathname === '/library' || pathname === '/library/unmatched'
    || LOCAL_SETTINGS_ROUTES.has(pathname) || pathname === '/library/generation'
    || pathname === '/library/metadata' || pathname === '/library/search'
    || pathname === '/library/title-rules'
    || pathname === '/bonus/events' || pathname === '/bonus/track';
}

function localRoute(pathname: string) {
  return factualMirrorRoute(pathname)
    || pathname === '/ratings' || pathname === '/star-up'
    || pathname === '/points/artists' || pathname === '/artists/alltime' || pathname === '/artists/week'
    || pathname === '/new-additions' || pathname === '/summary' || pathname === '/daily'
    || pathname === '/overview' || pathname === '/history/period' || pathname === '/history/song-ranks'
    || pathname === '/history/current-streaks' || pathname === '/history/artist-streaks' || pathname === '/history/album-streaks' || pathname === '/history/song-streaks' || pathname === '/history/songs' || pathname === '/history/artists'
    || pathname === '/history/albums' || pathname === '/history/albums-summary'
    || pathname === '/charts/songs' || pathname === '/charts/artists' || pathname === '/charts/albums'
    || pathname === '/insights/affinity' || pathname === '/insights/affinity-alltime' || pathname === '/insights/affinity-history'
    || pathname === '/insights/lifecycle' || pathname === '/insights/sessions' || pathname === '/insights/calendar'
    || pathname === '/insights/personal-records' || pathname === '/insights/simulator-input' || pathname === '/insights/world-map'
    || pathname === '/history/day' || pathname === '/history/eras-input' || pathname === '/history/longevity-index' || pathname === '/history/track-hours'
    || pathname === '/bonus/dashboard'
    || pathname === '/memories/on-this-day' || pathname === '/memories/on-this-month' || pathname === '/memories/story'
    || pathname === '/release-years' || pathname.startsWith('/song/') || pathname.startsWith('/artist/');
}

async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function loadReadinessManifest() {
  const value = MAC_APP
    ? await fetchLocalSyncJSONInNativeApp('/local-sync/manifest', API_TOKEN)
    : await fetch(`${API_BASE}/local-sync/manifest`, {headers:{Authorization:`Bearer ${API_TOKEN}`}}).then(async response => {
      const body = await response.json().catch(() => null);
      if (!response.ok || !body) throw new Error(String(body?.error || `HTTP ${response.status}`));
      return body;
    });
  const body = {
    schemaVersion: value?.schemaVersion, cursor: value?.cursor, lastfmFrom: value?.lastfmFrom, tables: value?.tables,
  };
  if (Number(value?.schemaVersion) !== SCHEMA_VERSION || await digest(body) !== value?.checksum) {
    throw new Error('invalid local sync manifest');
  }
  return value as {schemaVersion: number; cursor: number; lastfmFrom: string; checksum: string};
}

async function nativeReadiness() {
  if (!durableReadiness) durableReadiness = (async () => {
    const status = await localStatsStatusInNativeApp();
    if (!status?.mirrorReady || String(status.schemaVersion) !== String(SCHEMA_VERSION)
        || status.requiresSnapshot === true || !status.manifestChecksum || Number(status.tracks) <= 0) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(status.lastfmFrom || ''))) {
      return {
        lastfmFrom: String(status.lastfmFrom),
        rankReady: status.rankReady === true && status.rankingEngineVersion === RANKING_ENGINE_VERSION,
      };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    const manifest = await loadReadinessManifest();
    if (Number(status.syncCursor) > Number(manifest.cursor)) throw new Error('local cursor ahead of manifest');
    const recorded = await applyLocalStatsInNativeApp('readiness', {
      schemaVersion: SCHEMA_VERSION,
      cursor: Number(status.syncCursor) || 0,
      manifestChecksum: status.manifestChecksum,
      lastfmFrom: manifest.lastfmFrom,
      rankingEngineVersion: RANKING_ENGINE_VERSION,
      verifiedByParity: false,
    });
    if (recorded?.ok !== true || recorded?.rankReady !== true) throw new Error(String(recorded?.error || 'native readiness failed'));
    return {lastfmFrom: manifest.lastfmFrom, rankReady: true};
  })();
  try {
    const value = await durableReadiness;
    // A first-install read may arrive while the snapshot is still restoring.
    // Do not pin that temporary unready state for the lifetime of the WebView.
    if (!value) durableReadiness = null;
    return value;
  } catch (error) {
    durableReadiness = null;
    throw error;
  }
}

/**
 * Startup gate for the native app shell. A verified SQLite mirror already
 * contains every required Stats page, so the shell does not need to import
 * the legacy aggregate WebView snapshot before its first paint. If the durable
 * marker is missing, confirm against the native store; this is a small status
 * read and preserves the legacy restore path for new/unready installations.
 */
export async function hasVerifiedLocalStatsMirror() {
  // WebView storage can outlive a deleted, replaced or interrupted native DB.
  // It remains useful for ordinary read routing, but it must never by itself
  // suppress the aggregate offline restore before mount. Confirm the current
  // native store on every cold startup; this is one cheap status action.
  try {
    const native = await nativeReadiness();
    return !!native?.lastfmFrom && native.rankReady;
  } catch {
    return false;
  }
}

function today() {
  return new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
}

function readReadyLocalStatsPath(path: string, ready: {lastfmFrom: string; rankReady: boolean}): Promise<any> | null {
  const url = new URL(path, 'https://local.invalid');
  const asOf = url.searchParams.get('asOf') || today();
  const limit = Math.max(1, Math.min(5000, Number(url.searchParams.get('limit')) || 50));
  // The screen uses SQLite, while the background auto-sync scheduler still
  // needs the Worker's authoritative sync timestamps to preserve its cadence.
  if (url.pathname === '/library' && url.searchParams.get('cloudStatus') !== '1') {
    return loadLocalLibrarySummaryInNativeApp();
  }
  if (url.pathname === '/library/unmatched') {
    return loadLocalUnmatchedInNativeApp({
      limit: Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 30)),
      offset: Math.max(0, Number(url.searchParams.get('offset')) || 0),
    });
  }
  if (url.pathname === '/settings/song-ranking') {
    const trackId = url.searchParams.get('track_id')?.trim() || '';
    return trackId ? loadLocalSongRankingSettingInNativeApp(trackId).then(setting => setting ? {setting} : null) : null;
  }
  if (url.pathname === '/settings/bonus') {
    return loadLocalBonusSettingsInNativeApp();
  }
  if (url.pathname === '/bonus/events') {
    return loadLocalBonusEventsInNativeApp({
      from:url.searchParams.get('from') || undefined,
      to:url.searchParams.get('to') || undefined,
      limit:Math.max(1,Math.min(500,Number(url.searchParams.get('limit')) || 100)),
    });
  }
  if (url.pathname === '/bonus/track') {
    const trackId=(url.searchParams.get('trackId') || '').trim();
    return trackId?loadLocalBonusTrackInNativeApp(trackId,{
      from:url.searchParams.get('from') || undefined,
      to:url.searchParams.get('to') || undefined,
    }):null;
  }
  if (url.pathname === '/library/generation') {
    return loadLocalLibraryGenerationInNativeApp();
  }
  if (url.pathname === '/library/metadata') {
    return loadLocalLibraryMetadataInNativeApp({
      offset: Math.max(0, Number(url.searchParams.get('offset')) || 0),
      limit: Math.max(1, Math.min(1000, Number(url.searchParams.get('limit')) || 1000)),
    });
  }
  if (url.pathname === '/ratings') {
    return loadLocalRatingsInNativeApp({asOf, lastfmFrom: ready.lastfmFrom});
  }
  if (url.pathname === '/star-up') {
    return loadLocalStarUp({asOf, lastfmFrom: ready.lastfmFrom});
  }
  const settingKeys: Record<string, string> = {
    '/settings/artist-ranking': 'artist_rank_excludes_v1',
    '/settings/presentation': 'presentation_preferences_v1',
    '/settings/gesture': 'gesture_preferences_v1',
    '/settings/playlist-ranking': 'playlist_ranking_settings',
    '/settings/alltime-ranking': 'all_time_ranking_formula_v1',
    '/settings/release-scan': 'release_scan_settings',
    '/settings/album-groups': 'album_groups_v1',
  };
  if (settingKeys[url.pathname]) {
    return loadLocalSettingInNativeApp(settingKeys[url.pathname]).then(settings => ({settings:url.pathname==='/settings/artist-ranking'?{excluded:Array.isArray(settings)?settings:[]}:settings}));
  }
  if (url.pathname === '/board') {
    return loadLocalBoardInNativeApp({
      kind: url.searchParams.get('kind') || undefined,
      limit: Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 20)),
    });
  }
  if (url.pathname === '/points/artists') {
    return loadLocalArtistPointsInNativeApp({asOf, lastfmFrom: ready.lastfmFrom});
  }
  if (url.pathname === '/artists/alltime') {
    return loadLocalArtistsAllTimeInNativeApp({
      asOf, lastfmFrom: ready.lastfmFrom, sort: url.searchParams.get('sort') || 'hours', limit,
    });
  }
  if (url.pathname === '/artists/week') {
    return loadLocalArtistsWeekInNativeApp({
      asOf, lastfmFrom: ready.lastfmFrom,
      limit: Math.max(1, Math.min(50, Number(url.searchParams.get('limit')) || 10)),
    });
  }
  if (url.pathname === '/new-additions') {
    const scope = url.searchParams.get('scope') || '';
    return /^\d{4}(-\d{2})?$/.test(scope)
      ? loadLocalNewAdditionsInNativeApp({scope, asOf, limit}) : null;
  }
  if (url.pathname === '/library/search') {
    const q = url.searchParams.get('q')?.trim() || '';
    return q.length >= 2 ? searchLocalLibraryInNativeApp({q, lastfmFrom: ready.lastfmFrom, limit}) : null;
  }
  if (url.pathname === '/library/title-rules') return loadLocalTitleRulesInNativeApp();
  if (url.pathname === '/summary') {
    return loadLocalSummaryInNativeApp({asOf, lastfmFrom: ready.lastfmFrom});
  }
  if (url.pathname === '/daily') {
    return loadLocalDailyInNativeApp(asOf);
  }
  if (url.pathname === '/overview') {
    return loadLocalOverviewInNativeApp({
      scope: url.searchParams.get('scope') || 'all', asOf, lastfmFrom: ready.lastfmFrom,
      limit: Math.max(1, Math.min(5000, Number(url.searchParams.get('limit')) || 25)),
    });
  }
  if (url.pathname === '/recent') {
    return loadLocalRecentAPIInNativeApp(Math.min(500, limit))
      .then(value => value?.ready ? {rows: value.rows || [],syncCursor:Number(value.syncCursor)||0} : null);
  }
  if (url.pathname === '/plays/reconciliation') {
    const requested = Number(url.searchParams.get('limit')) || 0;
    return loadLocalReconciliationInNativeApp(requested)
      .then(value => value?.ready ? {rows: value.rows || [],syncCursor:Number(value.syncCursor)||0} : null);
  }
  if (url.pathname === '/history/period') {
    const scope = url.searchParams.get('scope') || '';
    const kind = url.searchParams.get('kind') || 'songs';
    if (!/^(ft0424|week|\d{4}(-(0[1-9]|1[0-2]))?)$/.test(scope) || !['songs', 'artists', 'monthSongs'].includes(kind)) return null;
    return loadLocalPeriodHistoryInNativeApp({
      scope, kind, asOf, lastfmFrom: ready.lastfmFrom,
      sort: url.searchParams.get('sort') || 'hours',
      limit: Math.max(1, Math.min(5000, Math.floor(Number(url.searchParams.get('limit'))) || 5000)),
    });
  }
  if (url.pathname === '/history/song-ranks') {
    const ids = (url.searchParams.get('ids') || '').split(',').map(value => value.trim()).filter(Boolean);
    return ids.length ? loadLocalScopedSongHistoryInNativeApp({
      ids, months: Number(url.searchParams.get('months')) || 60, asOf, lastfmFrom: ready.lastfmFrom,
    }) : null;
  }
  if (url.pathname === '/history/artist-streaks' || url.pathname === '/history/album-streaks') return loadLocalCollectionStreaksInNativeApp(asOf,url.pathname === '/history/artist-streaks'?'artists':'albums');
  if (url.pathname === '/history/current-streaks') return loadLocalCurrentStreaksInNativeApp(asOf);
  if (url.pathname === '/history/song-streaks') return loadLocalSongStreaksInNativeApp(asOf);
  if (url.pathname === '/history/songs') {
    return loadLocalSongHistoryInNativeApp({
      top: Number(url.searchParams.get('top')) || 100,
      months: Number(url.searchParams.get('months')) || 36,
      asOf, lastfmFrom: ready.lastfmFrom,
    });
  }
  if (url.pathname.startsWith('/song/')) {
    const id = decodeURIComponent(url.pathname.slice('/song/'.length));
    return id ? loadLocalSongDetailInNativeApp({id, asOf, lastfmFrom: ready.lastfmFrom}) : null;
  }
  if (url.pathname === '/insights/affinity') {
    return loadLocalCurrentAffinityInNativeApp({asOf});
  }
  if (url.pathname === '/insights/affinity-alltime') {
    return loadCompactConfirmedErasJson().then(erasJson =>
      loadLocalAllTimeAffinityInNativeApp({asOf, lastfmFrom: ready.lastfmFrom, erasJson}),
    );
  }
  if (url.pathname === '/insights/affinity-history') {
    const trackId = url.searchParams.get('trackId')?.trim() || '';
    return trackId
      ? loadCompactConfirmedErasJson().then(erasJson =>
          loadLocalAffinityHistoryInNativeApp({trackId, asOf, lastfmFrom: ready.lastfmFrom, erasJson}),
        )
      : null;
  }
  if (url.pathname === '/insights/lifecycle') {
    const entityId = url.searchParams.get('entityId')?.trim() || undefined;
    return loadLocalStatsActionInNativeApp('lifecycle-data', { asOf, entityId }, 45_000)
      .then(raw => raw ? buildLocalSongLifecycle(raw, asOf, entityId) : null);
  }
  if (url.pathname === '/history/day') {
    const date = url.searchParams.get('date')?.trim() || asOf;
    return loadLocalStatsActionInNativeApp('day-plays', { date });
  }
  if (url.pathname === '/insights/sessions') {
    const from = url.searchParams.get('from')?.trim() || asOf;
    const to = url.searchParams.get('to')?.trim() || asOf;
    return loadLocalStatsActionInNativeApp('range-plays', { from, to, asOf }, 45_000);
  }
  if (url.pathname === '/insights/calendar') {
    const from = url.searchParams.get('from')?.trim() || asOf;
    const to = url.searchParams.get('to')?.trim() || asOf;
    return loadLocalStatsActionInNativeApp('calendar-days', {
      from,
      to,
      asOf,
      mode: url.searchParams.get('mode')?.trim() || undefined,
      q: url.searchParams.get('q')?.trim() || undefined,
      artist: url.searchParams.get('artist')?.trim() || undefined,
      trackId: url.searchParams.get('trackId')?.trim() || undefined,
    }, 30_000);
  }
  if (url.pathname === '/insights/personal-records') {
    return loadLocalStatsActionInNativeApp('personal-records-data', { asOf }, 45_000)
      .then(raw => raw ? buildLocalPersonalRecords(raw, asOf) : null);
  }
  if (url.pathname === '/bonus/dashboard') {
    const today = asOf;
    const rawFrom = url.searchParams.get('from')?.trim() || '';
    const rawTo = url.searchParams.get('to')?.trim() || today;
    const shift30 = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : shift30(today);
    const to = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : today;
    const dashAsOf = to < today ? to : today;
    const trackFilter = url.searchParams.get('trackId')?.trim() || '';
    const ruleFilter = url.searchParams.get('rule')?.trim() || '';
    const statusFilter = url.searchParams.get('status')?.trim() || 'effective';
    const metric = url.searchParams.get('metric') === 'duration' ? 'duration' : 'plays';
    return loadLocalStatsActionInNativeApp('bonus-dashboard-data', {
      from, to, asOf: dashAsOf, lastfmFrom: ready.lastfmFrom, trackId: trackFilter || undefined,
    }, 45_000).then(raw => raw ? buildLocalBonusDashboard(raw, { from, to, today, trackFilter, ruleFilter, statusFilter, metric }) : null);
  }
  if (url.pathname === '/history/eras-input') {
    return loadLocalStatsActionInNativeApp('eras-input', { asOf }, 45_000);
  }
  if (url.pathname === '/history/longevity-index') {
    return loadLocalStatsActionInNativeApp('longevity-data', { asOf }, 45_000)
      .then(raw => raw ? buildLocalLongevityIndex(raw, asOf) : null);
  }
  if (url.pathname === '/history/track-hours') {
    return loadLocalStatsActionInNativeApp('track-hours', { asOf, lastfmFrom: ready.lastfmFrom }, 30_000);
  }
  if (url.pathname === '/memories/on-this-day') {
    const anchorDate = url.searchParams.get('date')?.trim() || asOf;
    const includeRecent = url.searchParams.get('includeRecent') === '1';
    const targetDates = onThisDayTargetDates(anchorDate, undefined, { includeRecent });
    return loadLocalStatsActionInNativeApp('on-this-day', {
      anchorDate, asOf, targetDates: targetDates.join(','),
    }, 30_000);
  }
  if (url.pathname === '/memories/on-this-month') {
    const anchorYear = Number(url.searchParams.get('year')) || Number(asOf.slice(0, 4));
    const month = Number(url.searchParams.get('month')) || Number(asOf.slice(5, 7));
    return loadLocalStatsActionInNativeApp('on-this-month', { anchorYear, month, asOf }, 30_000);
  }
  if (url.pathname === '/memories/story') {
    const rawKind = (url.searchParams.get('kind') || 'month').trim();
    const kind: StoryPeriodKind = rawKind === 'year' || rawKind === 'quarter' ? rawKind : 'month';
    const key = (url.searchParams.get('key') || (kind === 'year' ? asOf.slice(0, 4) : asOf.slice(0, 7))).trim();
    const bounds = computeLocalStoryBounds(kind, key, asOf);
    return loadLocalStatsActionInNativeApp('music-story-data', {
      from: bounds.from, to: bounds.to, compareFrom: bounds.compareFrom, compareTo: bounds.compareTo,
    }, 30_000).then(raw => raw ? buildLocalMusicStory(raw, kind, key, bounds) : null);
  }
  if (url.pathname === '/insights/simulator-input') {
    const mode = url.searchParams.get('mode') === 'ft0424' ? 'ft0424' : 'at';
    return loadLocalStatsActionInNativeApp('simulator-input', { mode, asOf, lastfmFrom: ready.lastfmFrom }, 45_000);
  }
  if (url.pathname === '/insights/world-map') {
    return loadLocalStatsActionInNativeApp('world-map', {
      from: url.searchParams.get('from')?.trim() || undefined,
      to: url.searchParams.get('to')?.trim() || undefined,
    }, 30_000);
  }
  if (url.pathname === '/history/artists') {
    return loadLocalArtistHistoryInNativeApp({
      top: Number(url.searchParams.get('top')) || 50,
      months: Number(url.searchParams.get('months')) || 12,
      asOf, lastfmFrom: ready.lastfmFrom,
    });
  }
  if (url.pathname.startsWith('/artist/')) {
    const artist = decodeURIComponent(url.pathname.slice('/artist/'.length));
    return artist ? loadLocalArtistDetailInNativeApp({artist, asOf, lastfmFrom: ready.lastfmFrom}) : null;
  }
  if (url.pathname === '/history/albums') {
    const artist = url.searchParams.get('artist')?.trim() || '';
    const album = url.searchParams.get('album')?.trim() || '';
    return artist && album ? loadLocalAlbumHistoryInNativeApp({
      artist, album, months: Number(url.searchParams.get('months')) || 36,
      asOf, lastfmFrom: ready.lastfmFrom,
    }) : null;
  }
  if (url.pathname === '/history/albums-summary') {
    return loadLocalAlbumHistorySummaryInNativeApp({asOf, lastfmFrom: ready.lastfmFrom, limit});
  }
  if (url.pathname === '/notifications') {
    return loadLocalNotificationsInNativeApp(Math.min(100, limit), url.searchParams.get('before') || '')
      .then(value => value?.ready ? {
        rows: value.rows || [], unread: Number(value.unread) || 0,
        next: value.next || null, settings: value.settings || {},
      } : null);
  }
  if (url.pathname === '/charts/songs') {
    const mode = url.searchParams.get('window') || '1m';
    if (mode !== 'at' && mode !== 'ft0424') {
      return loadLocalSongChartInNativeApp({window: mode, asOf, limit});
    }
    return loadLocalAllTimeInNativeApp({asOf, lastfmFrom: ready.lastfmFrom, mode, limit})
      .then(value => value ? {window: mode, asOf, rows: value.rows || []} : null);
  }
  if (url.pathname === '/charts/artists') {
    const mode = url.searchParams.get('window') || '1m';
    if (mode === 'at') {
      return loadLocalArtistAllTimeInNativeApp({asOf, lastfmFrom: ready.lastfmFrom, limit})
        .then(value => value ? {window: 'at', asOf, rows: value.rows || []} : null);
    }
    return loadLocalArtistChartInNativeApp({window: mode, asOf, lastfmFrom: ready.lastfmFrom, limit});
  }
  if (url.pathname === '/charts/albums') {
    return loadLocalAlbumAllTimeInNativeApp({asOf, lastfmFrom: ready.lastfmFrom, limit})
      .then(value => value ? {window: 'at', asOf, rows: value.rows || []} : null);
  }
  if (url.pathname === '/release-years') {
    return loadLocalReleaseYearsInNativeApp()
      .then(value => value ? {rows: value.rows || []} : null);
  }
  return null;
}

export function readLocalStatsPath(path: string): Promise<any> | null {
  const url = new URL(path, 'https://local.invalid');
  if (!localRoute(url.pathname)) return null;
  const ready = readiness();
  if (ready?.lastfmFrom && (ready.rankReady || factualMirrorRoute(url.pathname))) {
    return readReadyLocalStatsPath(path, ready);
  }
  if (!(MAC_APP || IOS_APP && !BROWSER_PREVIEW) || typeof window === 'undefined') return null;
  return nativeReadiness().then(native => {
    if (!native?.lastfmFrom || (!native.rankReady && !factualMirrorRoute(url.pathname))) {
      throw new Error('native mirror is not ready');
    }
    const value = readReadyLocalStatsPath(path, native);
    if (!value) throw new Error('unsupported local route');
    return value;
  });
}

import { API_BASE, API_TOKEN, BROWSER_PREVIEW, IOS_APP, MAC_APP } from '@/config';
import {
  applyLocalStatsInNativeApp, loadLocalAlbumAllTimeInNativeApp, loadLocalAllTimeInNativeApp,
  loadLocalArtistAllTimeInNativeApp, localStatsStatusInNativeApp, fetchLocalSyncJSONInNativeApp,
  syncBonusCommandsInNativeApp,
} from '@/lib/ios-bridge';
import { vnToday } from '@/lib/fmt';
import { refreshDurableLocalRecent } from '@/lib/native-play-sync';
import { invalidateNativeStats } from '@/lib/api';
import { subscribeAppForeground } from '@/lib/foreground';

const SCHEMA_VERSION = 2;
const SYNC_DIAGNOSTIC_KEY = 'music-stats:local-sync-diagnostic:v1';
const MIRROR_READY_KEY = 'music-stats:local-mirror-ready:v1';
const RANK_PARITY_KEY = 'music-stats:local-rank-parity:v1';
// Bump this whenever the native ranking SQL or its canonical comparison
// changes. A verified marker from another engine must never suppress parity.
const RANKING_ENGINE_VERSION = 'native-ranking-sql-v1';
const MAX_SNAPSHOT_ATTEMPTS = 2;
const MAX_CATCH_UP_ROUNDS = 3;
const MAX_DELTA_RESTARTS = 3;
// macOS transports bridge calls through a percent-encoded URL and its native
// listener accepts 64 KiB. Size the encoded payload, not the raw JSON, because
// Vietnamese metadata and punctuation can expand to three times their size.
// iOS uses Capacitor WKWebView postMessage directly and supports larger JSON batches.
const MAX_MAC_PAYLOAD_BYTES = 12_000;
const MAX_IOS_PAYLOAD_BYTES = 240_000;
const payloadEncoder = new TextEncoder();
let running: Promise<LocalStatsSyncResult> | null = null;
let lastAttempt = 0;

function recordSyncDiagnostic(value: Record<string, unknown>) {
  try {
    window.localStorage.setItem(SYNC_DIAGNOSTIC_KEY, JSON.stringify({
      ...value,
      recordedAt: new Date().toISOString(),
    }));
  } catch {}
}

type Manifest = {
  schemaVersion: number;
  cursor: number;
  lastfmFrom: string;
  tables: Array<{entity: string; rows: number}>;
  checksum: string;
};

type SnapshotPage = {
  schemaVersion: number;
  table: string;
  after: number;
  next: number;
  hasMore: boolean;
  rows: Array<Record<string, unknown>>;
  checksum: string;
};

type DeltaPage = {
  schemaVersion: number;
  after: number;
  next: number;
  hasMore: boolean;
  changes: Array<Record<string, any>>;
  checksum: string;
};

export type LocalStatsSyncResult = {
  ok: boolean;
  mode: 'unavailable'|'current'|'snapshot'|'delta'|'error';
  cursor?: number;
  imported?: number;
  error?: string;
  parity?: {ok: boolean; checks: Record<string, {ok: boolean; serverRows: number; localRows: number; firstMismatch: number | null}>};
};

function nativeShell() { return !BROWSER_PREVIEW && IOS_APP || MAC_APP; }

async function api<T>(path: string): Promise<T> {
  // WKWebView intermittently aborts the large local-sync responses, so those
  // three endpoints use URLSession through the Mac bridge. Parity endpoints
  // are ordinary API reads and must keep using fetch; the native bridge
  // deliberately rejects every remote path outside /local-sync/.
  const nativeMacRead = path.startsWith('/local-sync/')
    || path.startsWith('/charts/songs?window=at')
    || path.startsWith('/charts/artists?window=at')
    || path.startsWith('/charts/albums?');
  if (MAC_APP && nativeMacRead) {
    const value = await fetchLocalSyncJSONInNativeApp(path, API_TOKEN);
    if (!value) throw new Error(`${path}: native sync transport returned no data`);
    return value as T;
  }
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${API_TOKEN}` } });
      const value = await response.json().catch(() => null);
      if (!response.ok || !value) throw new Error(String(value?.error || `HTTP ${response.status}`));
      return value as T;
    } catch (error) {
      lastError = error;
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 750));
    }
  }
  throw new Error(`${path}: ${String(lastError instanceof Error ? lastError.message : lastError)}`);
}

async function checksum(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function verify<T extends {checksum: string}>(value: T, keys: string[]) {
  const body = Object.fromEntries(keys.map(key => [key, (value as any)[key]]));
  if (await checksum(body) !== value.checksum) throw new Error('local sync checksum mismatch');
}

async function loadManifest() {
  const manifest = await api<Manifest>('/local-sync/manifest?schema=2');
  await verify(manifest, ['schemaVersion','cursor','lastfmFrom','tables']);
  if (manifest.schemaVersion !== SCHEMA_VERSION) throw new Error('unsupported local sync schema');
  return manifest;
}

function markMirrorReady(manifest: Manifest, cursor: number) {
  try {
    window.localStorage.setItem(MIRROR_READY_KEY, JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      cursor,
      lastfmFrom: manifest.lastfmFrom,
      recordedAt: Date.now(),
    }));
  } catch {}
}

function markRankingReady(manifest: Manifest, cursor: number) {
  try {
    window.localStorage.setItem(RANK_PARITY_KEY, JSON.stringify({
      ok: true, checkedAt: Date.now(), cursor, lastfmFrom: manifest.lastfmFrom,
      engineVersion: RANKING_ENGINE_VERSION, source: 'native-durable-readiness',
    }));
  } catch {}
}

async function recordNativeReadiness(manifest: Manifest, status: Awaited<ReturnType<typeof localStatsStatusInNativeApp>>, verifiedByParity = false) {
  if (!status?.mirrorReady || !status.manifestChecksum) return false;
  const result = await applyLocalStatsInNativeApp('readiness', {
    schemaVersion: SCHEMA_VERSION,
    cursor: Number(status.syncCursor) || 0,
    manifestChecksum: status.manifestChecksum,
    lastfmFrom: manifest.lastfmFrom,
    rankingEngineVersion: RANKING_ENGINE_VERSION,
    verifiedByParity,
  });
  return result?.ok === true && result?.rankReady === true;
}

function chunks<T>(items: T[], base: Record<string, unknown>, listKey: 'rows' | 'changes' = 'rows'): T[][] {
  const result: T[][] = [];
  if (!items.length) return result;
  const useUrlEncoding = MAC_APP || !IOS_APP;
  const limit = useUrlEncoding ? MAX_MAC_PAYLOAD_BYTES : MAX_IOS_PAYLOAD_BYTES;
  const measure = (text: string) => payloadEncoder.encode(useUrlEncoding ? encodeURIComponent(text) : text).length;
  const baseBytes = measure(JSON.stringify({ ...base, [listKey]: [] }));
  const separatorBytes = useUrlEncoding ? 3 : 1; // "%2C" vs ","
  let current: T[] = [];
  let currentBytes = baseBytes;
  for (const item of items) {
    const itemBytes = measure(JSON.stringify(item)) + (current.length ? separatorBytes : 0);
    if (current.length && currentBytes + itemBytes > limit) {
      result.push(current);
      current = [item];
      currentBytes = baseBytes + measure(JSON.stringify(item));
    } else {
      current.push(item);
      currentBytes += itemBytes;
    }
  }
  if (current.length) result.push(current);
  return result;
}

async function applyNativeWithTransportRetry(
  action: 'snapshot-begin'|'snapshot-page'|'snapshot-finalize'|'delta', payload: unknown,
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try { return await applyLocalStatsInNativeApp(action, payload); }
    catch (error) { lastError = error; }
  }
  throw lastError;
}

async function fullSnapshot(manifest: Manifest) {
  const begun = await applyNativeWithTransportRetry('snapshot-begin', manifest);
  if (!begun?.ok) throw new Error(String(begun?.error || 'snapshot begin failed'));
  let imported = 0;
  for (const table of manifest.tables) {
    let after = 0;
    do {
      const page = await api<SnapshotPage>(`/local-sync/snapshot?schema=2&table=${encodeURIComponent(table.entity)}&after=${after}&limit=500`);
      await verify(page, ['schemaVersion','table','after','next','hasMore','rows']);
      if (page.schemaVersion !== SCHEMA_VERSION || page.table !== table.entity || page.after !== after
          || page.next < after || (page.hasMore && (!page.rows.length || page.next <= after))) {
        throw new Error(`snapshot_page_mismatch:${table.entity}`);
      }
      for (const rows of chunks(page.rows, {snapshotId: manifest.checksum, entity: table.entity})) {
        const result = await applyNativeWithTransportRetry('snapshot-page', {
          snapshotId: manifest.checksum,
          entity: table.entity,
          rows,
        });
        if (!result?.ok) throw new Error(String(result?.error || `snapshot page ${table.entity} failed`));
        imported += Number(result.accepted) || 0;
      }
      after = page.next;
      if (!page.hasMore) break;
    } while (true);
  }
  const finalized = await applyNativeWithTransportRetry('snapshot-finalize', manifest);
  if (!finalized?.ok) throw new Error(String(finalized?.error || 'snapshot finalize failed'));
  return { imported, cursor: Number(finalized.cursor) || manifest.cursor };
}

function canonicalRank(row: any) {
  return {
    rank: Number(row?.rank) || 0,
    track_id: String(row?.track_id || ''),
    title: String(row?.title || ''),
    artist: row?.artist == null ? null : String(row.artist),
    level: Number(row?.level) || 0,
    plays: Number(row?.plays) || 0,
    minutes: Number(row?.minutes) || 0,
    rank_weight: Number(row?.rank_weight) || 0,
  };
}

function compareRows(serverInput: any[], localInput: any[], canonical: (row: any) => unknown) {
  const serverRows = serverInput.map(canonical), localRows = localInput.map(canonical);
  const length = Math.max(serverRows.length, localRows.length);
  let firstMismatch: number | null = null;
  for (let index = 0; index < length; index += 1) {
    if (JSON.stringify(serverRows[index]) !== JSON.stringify(localRows[index])) { firstMismatch = index; break; }
  }
  return {ok: firstMismatch == null, serverRows: serverRows.length, localRows: localRows.length, firstMismatch};
}

async function compareAllTime(manifest: Manifest) {
  const asOf = vnToday();
  // Mac's loopback bridge is intentionally serial. Keep the parity reads
  // ordered so every request gets its own timeout window instead of six
  // concurrent requests spending most of that window waiting in the queue.
  const serverSongs = await api<{rows: any[]}>(`/charts/songs?window=at&asOf=${asOf}&limit=5000`);
  const localSongs = await loadLocalAllTimeInNativeApp({asOf, lastfmFrom: manifest.lastfmFrom, limit: 5000});
  const serverArtists = await api<{rows: any[]}>(`/charts/artists?window=at&asOf=${asOf}&limit=5000`);
  const localArtists = await loadLocalArtistAllTimeInNativeApp({asOf, lastfmFrom: manifest.lastfmFrom, limit: 5000});
  const serverAlbums = await api<{rows: any[]}>(`/charts/albums?asOf=${asOf}&limit=5000`);
  const localAlbums = await loadLocalAlbumAllTimeInNativeApp({asOf, lastfmFrom: manifest.lastfmFrom, limit: 5000});
  const checks = {
    songs: compareRows(serverSongs.rows || [], localSongs?.rows || [], canonicalRank),
    artists: compareRows(serverArtists.rows || [], localArtists?.rows || [], row => ({
      rank: Number(row?.rank) || 0, artist: String(row?.artist || ''), plays: Number(row?.plays) || 0,
      hours: Number(row?.hours) || 0, tracks: Number(row?.tracks) || 0,
    })),
    albums: compareRows(serverAlbums.rows || [], localAlbums?.rows || [], row => ({
      rank: Number(row?.rank) || 0, album_artist: String(row?.album_artist || ''), album: String(row?.album || ''),
      level: Number(row?.level) || 0, hours: Number(row?.hours) || 0, tracks: Number(row?.tracks) || 0,
    })),
  };
  const result = {ok: Object.values(checks).every(check => check.ok), checks};
  try {
    window.localStorage.setItem(RANK_PARITY_KEY, JSON.stringify({
      ...result, checkedAt: Date.now(), cursor: manifest.cursor, lastfmFrom: manifest.lastfmFrom,
      engineVersion: RANKING_ENGINE_VERSION,
    }));
  } catch {}
  return result;
}

function hasVerifiedRankingEngine(manifest: Manifest) {
  try {
    const value = JSON.parse(window.localStorage.getItem(RANK_PARITY_KEY) || 'null');
    if (value?.ok !== true || value.lastfmFrom !== manifest.lastfmFrom) return false;
    if (value.engineVersion === RANKING_ENGINE_VERSION) return true;
    // Compatibility bridge for mirrors verified by the immediately preceding
    // build: that marker contains all three successful canonical checks. Add
    // the explicit engine signature without issuing the three heavy reads.
    const checks = value?.checks;
    if (value.engineVersion == null && Number.isFinite(Number(value.checkedAt))
        && Number.isFinite(Number(value.cursor))
        && checks?.songs?.ok === true && checks?.artists?.ok === true && checks?.albums?.ok === true) {
      window.localStorage.setItem(RANK_PARITY_KEY, JSON.stringify({
        ...value, engineVersion: RANKING_ENGINE_VERSION, migratedAt: Date.now(),
      }));
      return true;
    }
    return false;
  } catch { return false; }
}

async function pullDelta(initialCursor: number) {
  let cursor = initialCursor;
  let imported = 0;
  const entities = new Set<string>();
  let restarts = 0;
  let pages = 0;
  pageLoop: do {
    if (++pages > 5000) throw new Error('delta_page_limit');
    const page = await api<DeltaPage>(`/local-sync/delta?schema=2&after=${cursor}&limit=200`);
    await verify(page, ['schemaVersion','after','next','hasMore','changes']);
    if (page.schemaVersion !== SCHEMA_VERSION || page.after !== cursor || page.next < cursor
        || (page.hasMore && page.next <= cursor)) throw new Error('delta_page_mismatch');
    let previousSeq = cursor;
    for (const change of page.changes) {
      const seq = Number(change?.seq);
      if (!Number.isSafeInteger(seq) || seq <= previousSeq || seq > page.next) throw new Error('delta_sequence_mismatch');
      previousSeq = seq;
    }
    if (page.changes.length && previousSeq !== page.next) throw new Error('delta_cursor_mismatch');
    const batches = chunks(page.changes, {schemaVersion: SCHEMA_VERSION}, 'changes');
    for (const changes of batches) {
      const next = Number(changes[changes.length - 1]?.seq) || cursor;
      const result = await applyNativeWithTransportRetry('delta', {
        schemaVersion: SCHEMA_VERSION,
        after: cursor,
        next,
        hasMore: true,
        changes,
      });
      if (!result?.ok) {
        const current = Number(result?.currentCursor);
        if (result?.error === 'cursor_mismatch' && Number.isSafeInteger(current) && current >= 0
            && restarts++ < MAX_DELTA_RESTARTS) {
          cursor = current;
          continue pageLoop;
        }
        throw new Error(String(result?.error || 'delta apply failed'));
      }
      const committed = Number(result.cursor);
      if (!Number.isSafeInteger(committed) || committed < next) throw new Error('delta_commit_cursor_mismatch');
      if (committed > next) {
        if (restarts++ >= MAX_DELTA_RESTARTS) throw new Error('delta_retry_limit');
        cursor = committed;
        continue pageLoop;
      }
      cursor = committed;
      imported += Number(result.applied) || 0;
      for (const change of changes) entities.add(change.entity);
    }
    if (!page.changes.length) cursor = page.next;
    if (!page.hasMore) break;
  } while (true);
  return { result: { imported, cursor }, entities };
}

async function catchUpSnapshot(initialCursor: number) {
  let cursor = initialCursor;
  let imported = 0;
  const entities = new Set<string>();
  for (let round = 0; round < MAX_CATCH_UP_ROUNDS; round += 1) {
    const manifest = await loadManifest();
    if (manifest.cursor < cursor) throw new Error('manifest_cursor_moved_backwards');
    if (manifest.cursor > cursor) {
      const delta = await pullDelta(cursor);
      cursor = delta.result.cursor;
      imported += delta.result.imported;
      for (const entity of delta.entities) entities.add(entity);
    }
    const confirmed = await loadManifest();
    if (confirmed.cursor === cursor) return {manifest: confirmed, cursor, imported, entities};
    if (confirmed.cursor < cursor) throw new Error('manifest_cursor_moved_backwards');
  }
  throw new Error('snapshot_catch_up_moving_manifest');
}

/** An ACK can arrive after the active mirror pass already ran cleanup. Wait
 * for that pass, then fetch fresh authority so the new receipt is reconciled. */
export async function syncLocalStatsAfterNativeAck():Promise<LocalStatsSyncResult> {
  if(running)await running;
  return syncLocalStats(true);
}

export function syncLocalStats(force = false): Promise<LocalStatsSyncResult> {
  if (!nativeShell()) return Promise.resolve({ok: false, mode: 'unavailable'});
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.resolve({ok: false, mode: 'error', error: 'offline'});
  }
  if (running) return running;
  if (!force && Date.now() - lastAttempt < 60_000) return Promise.resolve({ok: true, mode: 'current'});
  lastAttempt = Date.now();
  running = (async () => {
    const startedAt = new Date().toISOString();
    recordSyncDiagnostic({state: 'starting', startedAt});
    try {
      // The Mac loopback bridge intentionally serializes requests. Its
      // /local-sync-fetch handler waits for URLSession, so issuing /local-stats
      // concurrently can leave the status request queued until the browser's
      // 10-second timeout fires. Fetch the remote manifest first, then inspect
      // the local database.
      const manifest = await loadManifest();
      const status = await localStatsStatusInNativeApp();
      if (!status) throw new Error('unsupported local sync schema');
      const localCursor = Math.max(0, Number(status.syncCursor) || 0);
      let nativeRankReady = status.rankReady === true
        && status.rankingEngineVersion === RANKING_ENGINE_VERSION
        && status.lastfmFrom === manifest.lastfmFrom;
      // Existing canonical mirrors predate durable readiness fields. Adopt
      // the signed manifest cutoff and the already release-validated engine
      // without replaying three expensive chart requests. A non-empty marker
      // for another engine is deliberately rejected by the native store.
      if (!nativeRankReady && status.mirrorReady === true) {
        nativeRankReady = await recordNativeReadiness(manifest, status);
      }
      recordSyncDiagnostic({
        state: 'comparing', startedAt, localCursor, serverCursor: manifest.cursor,
        localTracks: Number(status.tracks) || 0,
      });
      const needsSnapshot = String(status.schemaVersion) !== String(SCHEMA_VERSION)
        || Number(status.tracks) === 0
        || status.requiresSnapshot === true
        || localCursor > manifest.cursor;
      if (needsSnapshot) {
        let snapshotManifest = manifest;
        let result: Awaited<ReturnType<typeof fullSnapshot>> | null = null;
        let lastSnapshotError: unknown;
        for (let attempt = 0; attempt < MAX_SNAPSHOT_ATTEMPTS; attempt += 1) {
          try {
            result = await fullSnapshot(snapshotManifest);
            break;
          } catch (error) {
            lastSnapshotError = error;
            if (attempt + 1 >= MAX_SNAPSHOT_ATTEMPTS
                || !String(error instanceof Error ? error.message : error).includes('snapshot_incomplete')) throw error;
            snapshotManifest = await loadManifest();
          }
        }
        if (!result) throw lastSnapshotError || new Error('snapshot failed');
        // Snapshot pages are intentionally independent HTTP reads. Close the
        // race with writes that landed after an already-downloaded page before
        // declaring the mirror ready or comparing ranking output.
        const caughtUp = await catchUpSnapshot(result.cursor);
        // Factual SQLite readiness is independent from ranking-formula parity.
        // Publish it as soon as the transactional mirror is cursor-aligned so
        // an unavailable parity endpoint cannot hide already-restored data.
        markMirrorReady(caughtUp.manifest, caughtUp.cursor);
        const refreshedStatus = await localStatsStatusInNativeApp();
        nativeRankReady = refreshedStatus?.rankReady === true
          || await recordNativeReadiness(caughtUp.manifest, refreshedStatus);
        if (nativeRankReady) markRankingReady(caughtUp.manifest, caughtUp.cursor);
        await refreshDurableLocalRecent({ready:true,localCursor:caughtUp.cursor,manifestCursor:caughtUp.manifest.cursor});
        const parity = nativeRankReady ? undefined : await compareAllTime(caughtUp.manifest);
        if (parity?.ok) {
          const parityStatus = await localStatsStatusInNativeApp();
          if (await recordNativeReadiness(caughtUp.manifest, parityStatus, true)) {
            markRankingReady(caughtUp.manifest, caughtUp.cursor);
          }
        }
        // Settings are part of the canonical snapshot. Refresh the synchronous
        // album resolver from the newly committed local row before screens
        // rebuild their album buckets; this never performs a page HTTP read.
        await import('./album-group-settings').then(module=>module.refreshAlbumGroups()).catch(()=>{});
        await import('./presentation-preferences-sync').then(module=>module.syncPresentationPreferences(true)).catch(()=>{});
        invalidateNativeStats(() => true);
        const completed = {
          ok: true, mode: 'snapshot' as const,
          imported: result.imported + caughtUp.imported,
          cursor: caughtUp.cursor,
          ...(parity ? {parity} : {}),
        };
        recordSyncDiagnostic({state: 'complete', startedAt, ...completed, serverCursor: caughtUp.manifest.cursor});
        return completed;
      }
      if (localCursor < manifest.cursor) {
        const {result, entities} = await pullDelta(localCursor);
        markMirrorReady(manifest, result.cursor);
        if (nativeRankReady) markRankingReady(manifest, result.cursor);
        const statisticsChanged = ['tracks', 'plays', 'aliases', 'rank_snapshots', 'settings'].some(entity => entities.has(entity));
        invalidateNativeStats(path => {
          if (path === '/library/generation' || path.startsWith('/library/metadata?')) return entities.has('tracks');
          if (path.startsWith('/board?') || path === '/board') return entities.has('board') || entities.has('board_periods');
          if (path === '/notifications' || path.startsWith('/notifications?')) return entities.has('notification_events') || entities.has('settings');
          return statisticsChanged;
        });
        if(entities.has('settings')){
          await import('./album-group-settings').then(module=>module.refreshAlbumGroups()).catch(()=>{});
          await import('./presentation-preferences-sync').then(module=>module.syncPresentationPreferences(true)).catch(()=>{});
        }
        await refreshDurableLocalRecent({ready:true,localCursor:result.cursor,manifestCursor:manifest.cursor});
        const parity = nativeRankReady || hasVerifiedRankingEngine(manifest) ? undefined : await compareAllTime(manifest);
        if (parity?.ok) {
          const parityStatus = await localStatsStatusInNativeApp();
          if (await recordNativeReadiness(manifest, parityStatus, true)) markRankingReady(manifest, result.cursor);
        }
        const completed = {ok: true, mode: 'delta' as const, ...result, parity};
        recordSyncDiagnostic({state: 'complete', startedAt, ...completed, serverCursor: manifest.cursor});
        return completed;
      }
      markMirrorReady(manifest, localCursor);
      if (nativeRankReady) markRankingReady(manifest, localCursor);
      await refreshDurableLocalRecent({ready:true,localCursor,manifestCursor:manifest.cursor});
      const parity = nativeRankReady || hasVerifiedRankingEngine(manifest) ? undefined : await compareAllTime(manifest);
      if (parity?.ok) {
        const parityStatus = await localStatsStatusInNativeApp();
        if (await recordNativeReadiness(manifest, parityStatus, true)) markRankingReady(manifest, localCursor);
      }
      const completed = {ok: true, mode: 'current' as const, cursor: localCursor, imported: 0, ...(parity ? {parity} : {})};
      recordSyncDiagnostic({state: 'complete', startedAt, ...completed, serverCursor: manifest.cursor});
      return completed;
    } catch (error) {
      const failed = {ok: false, mode: 'error' as const, error: String(error instanceof Error ? error.message : error)};
      recordSyncDiagnostic({state: 'failed', startedAt, ...failed});
      console.warn('Local stats sync failed', failed.error);
      return failed;
    } finally {
      running = null;
      // Native owns the durable bonus-command outbox. Retry it after the
      // foreground mirror read has painted instead of putting command HTTP in
      // front of local-first readiness. A successful ACK schedules one
      // bounded follow-up pull so the authoritative setting/event projection
      // converges without waiting for another lifecycle notification.
      void syncBonusCommandsInNativeApp(API_BASE,API_TOKEN).then(result=>{
        if ((Number(result?.acknowledged) || 0) > 0) {
          setTimeout(()=>{ void syncLocalStats(true); },0);
        }
      }).catch(()=>{});
    }
  })();
  return running;
}

export function startLocalStatsSync() {
  if (!nativeShell() || typeof window === 'undefined') return () => {};
  const refresh = () => { void syncLocalStats(); };
  window.addEventListener('online', refresh);
  // Native wake maintenance gets first chance to reconcile MediaPlayer and
  // durable playback. Keep the heavier mirror sync behind the first usable UI.
  const unsubscribeForeground=subscribeAppForeground(refresh,{deferMs:IOS_APP?1800:0,lane:'maintenance'});
  refresh();
  return () => {
    window.removeEventListener('online', refresh);
    unsubscribeForeground();
  };
}

import {isLargeCacheKey} from './large-cache';
import type {SleepListeningContext} from '../../../../shared/sleep-listening';
import { API_BASE, API_TOKEN, BROWSER_PREVIEW, IOS_APP, MAC_APP } from '@/config';
import { invalidate } from '@/lib/api';
import { acknowledgeNativeCompletedPlayOutbox, loadLocalRecentInNativeApp, loadNativeCompletedPlayOutbox, loadNativePlayExportStatusInNativeApp, reconcileAcknowledgedNativeExportsInNativeApp, saveCloudCompletedPlayInNativeApp } from '@/lib/ios-bridge';
import { canonicalAlbum } from '@/lib/album-groups';
import {acceptedNativeFallbacksSafeToForget} from '@/lib/accepted-native-cleanup';

// The packaged Mac app intentionally uses the browser Vite entry, therefore
// BROWSER_PREVIEW is true there too. Only a non-native browser preview may
// disable the durable native outbox transport.
const PREVIEW_ONLY = BROWSER_PREVIEW && !IOS_APP && !MAC_APP;
const STORAGE_KEY = 'music-stats:native-play-outbox:v1';
const RECENTLY_ACCEPTED_KEY = 'music-stats:native-play-recent:v1';
const MAX_OUTBOX = 2_000;
const MAX_RECENTLY_ACCEPTED = 100;
const RECENTLY_ACCEPTED_TTL_SECONDS = 6 * 60 * 60;
export const NATIVE_PLAY_OUTBOX_EVENT = 'stats:native-play-outbox';
// Native SQLite/UserDefaults owns unacknowledged events. A full presentation
// cache must never stop transport or the server acknowledgement.
let volatileOutbox: NativeCompletedPlay[] | null = null;
let volatileAccepted: NativeCompletedPlay[] | null = null;
function persistSyncRows(key: string, rows: NativeCompletedPlay[]): boolean {
  const value = JSON.stringify(rows);
  try { window.localStorage.setItem(key, value); return true; } catch {}
  // Evict only disposable response/semantic caches, never preferences, intents,
  // pending commands, or other outboxes. Stop as soon as the write succeeds.
  try {
    const storage = window.localStorage;
    const caches: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const candidate = storage.key(i);
      if (candidate && isLargeCacheKey(candidate)) caches.push(candidate);
    }
    for (const candidate of caches) {
      storage.removeItem(candidate);
      try { storage.setItem(key, value); return true; } catch {}
    }
  } catch {}
  return false;
}
let syncing: Promise<void> | null = null;
let retryAfter = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let completionFlushTimer: ReturnType<typeof setTimeout> | null = null;
let durableRecentRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let revision = 0;
const listeners = new Set<() => void>();
const cloudStagedEventIds = new Set<string>();
let durableLocalRecentRows: any[] = [];
let acceptedCleanupRunning:Promise<number>|null=null;
let acceptedCleanupCompletedKey='';

export type NativeCompletedPlay = {
  sleepContext?: SleepListeningContext;
  eventId: string;
  persistentId?: string;
  trackId?: string;
  title: string;
  artist: string;
  album?: string;
  startedAt: number;
  completedAt: number;
  duration: number;
  device: 'ios' | 'mac';
  /** Swift's durable event model uses intentId; the Worker wire contract uses
   * startIntentId. Both are accepted while old native outboxes drain. */
  intentId?: string;
  startIntentId?: string;
  startReason?: string;
  sourcePosition?: number;
  inLibrary?: boolean;
};

export function nativeCompletedPlayUploadRow(event: NativeCompletedPlay) {
  const {intentId, ...row} = event;
  const startIntentId = String(event.startIntentId || intentId || '').trim();
  return {...row, ...(startIntentId ? {startIntentId} : {})};
}

function readOutbox(): NativeCompletedPlay[] {
  if (volatileOutbox) return [...volatileOutbox];
  if (typeof window === 'undefined') return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(value) ? value.filter(item => item?.eventId && item?.title && item?.artist) : [];
  } catch { return []; }
}

function readRecentlyAccepted(): NativeCompletedPlay[] {
  if (typeof window === 'undefined') return [];
  try {
    const cutoff = Math.floor(Date.now() / 1000) - RECENTLY_ACCEPTED_TTL_SECONDS;
    const value = volatileAccepted ?? JSON.parse(window.localStorage.getItem(RECENTLY_ACCEPTED_KEY) || '[]');
    return Array.isArray(value)
      ? value.filter(item => item?.eventId && item?.title && item?.artist && Number(item.completedAt) >= cutoff)
      : [];
  } catch { return []; }
}

function publish() {
  revision += 1;
  listeners.forEach(listener => listener());
}

function writeOutbox(events: NativeCompletedPlay[]) {
  if (events.length > MAX_OUTBOX) console.warn(`Native play outbox exceeded ${MAX_OUTBOX}; retaining newest events.`);
  const next = events.slice(-MAX_OUTBOX);
  volatileOutbox = persistSyncRows(STORAGE_KEY, next) ? null : next;
  publish();
}

function rememberAccepted(events: NativeCompletedPlay[]) {
  if (!events.length) return;
  const byId = new Map(readRecentlyAccepted().map(event => [event.eventId, event]));
  events.forEach(event => byId.set(event.eventId, event));
  const next = [...byId.values()]
    .sort((a, b) => a.completedAt - b.completedAt)
    .slice(-MAX_RECENTLY_ACCEPTED);
  volatileAccepted = persistSyncRows(RECENTLY_ACCEPTED_KEY, next) ? null : next;
  publish();
}

/** Remove only the short-lived accepted-event presentation fallback after an
 * authoritative reconciliation delete. The durable outbox and native play
 * history are intentionally untouched. */
export function forgetAcceptedNativeCompletedPlays(values:readonly unknown[]) {
  if(typeof window==='undefined')return 0;
  const ids=new Set(values.map(value=>String(value || '').trim()).filter(Boolean));
  if(!ids.size)return 0;
  const current=readRecentlyAccepted();
  const next=current.filter(event=>!ids.has(event.eventId));
  if(next.length===current.length)return 0;
  volatileAccepted = persistSyncRows(RECENTLY_ACCEPTED_KEY, next) ? null : next;
  publish();
  return current.length-next.length;
}

async function stageNativeOutbox() {
  if (!IOS_APP && !MAC_APP) return;
  const native = await loadNativeCompletedPlayOutbox();
  if (native.dropped > 0) console.warn(`Native play outbox has dropped ${native.dropped} old events.`);
  if (!native.events.length) return;
  const current = readOutbox();
  const ids = new Set(current.map(item => item.eventId));
  const added:NativeCompletedPlay[]=[];
  for (const event of native.events) {
    if (event?.eventId && !ids.has(event.eventId)) {
      current.push(event);
      added.push(event);
      ids.add(event.eventId);
    }
  }
  writeOutbox(current);
  if(added.length)invalidate(path=>added.some(event=>nativeCompletedPlayInvalidates(path,event))
    || path.startsWith('/recent?') || path.startsWith('/plays/reconciliation'));
}

export type AcceptedNativeCleanupAuthority={ready:true;localCursor:number;manifestCursor:number};

export async function refreshDurableLocalRecent(authority?:AcceptedNativeCleanupAuthority) {
  if (!IOS_APP && !MAC_APP) return;
  try {
    const result = await loadLocalRecentInNativeApp(500);
    if (Array.isArray(result?.rows)) {
      durableLocalRecentRows = result.rows;
      publish();
      // Factual Recent is ready now. The exact export lookup is maintenance;
      // never hold first paint behind a restarting 10-second native request.
      if(authority)void reconcileDurableNativePlays(authority);
    }
  } catch {
    // The current in-memory copy remains valid while the native bridge restarts.
  }
}

async function reconcileDurableNativePlays(authority:AcceptedNativeCleanupAuthority) {
  const localCursor=Number(authority.localCursor),manifestCursor=Number(authority.manifestCursor);
  if(authority.ready!==true||!Number.isSafeInteger(localCursor)||!Number.isSafeInteger(manifestCursor)||localCursor<manifestCursor)return 0;
  let reconciled;
  try { reconciled=await reconcileAcknowledgedNativeExportsInNativeApp(manifestCursor); }
  catch { return 0; }
  const pruned=Math.max(0,Number(reconciled?.pruned)||0);
  if(pruned){
    const next=await loadLocalRecentInNativeApp(500).catch(()=>null);
    if(Array.isArray(next?.rows))durableLocalRecentRows=next.rows;
    invalidate(path=>path.startsWith('/recent?')||path.startsWith('/plays/reconciliation'));
    publish();
  }
  await pruneDurablyDeletedAcceptedNativePlays(authority);
  return pruned;
}

/** Upgrade cleanup for accepted events from clients predating reconciliation
 * tombstones. A bounded Recent page cannot prove deletion, so ask SQLite for
 * each exact export ID. Only an acknowledged export with no live canonical
 * native observation is safe to remove. Pending JS/native exports and unknown
 * IDs remain visible and retryable. */
async function pruneDurablyDeletedAcceptedNativePlays(authority:AcceptedNativeCleanupAuthority):Promise<number> {
  const accepted=readRecentlyAccepted();
  if(!accepted.length)return 0;
  const localCursor=Number(authority.localCursor);
  const manifestCursor=Number(authority.manifestCursor);
  if(authority.ready!==true||!Number.isSafeInteger(localCursor)||!Number.isSafeInteger(manifestCursor)||localCursor<manifestCursor)return 0;
  const pending=new Set(readOutbox().map(event=>event.eventId));
  const candidates=accepted.map(event=>event.eventId).sort().slice(0,100);
  if(!candidates.length)return 0;
  const key=`${localCursor}:${manifestCursor}:${candidates.join('\u001f')}`;
  if(acceptedCleanupCompletedKey===key)return 0;
  if(acceptedCleanupRunning)return acceptedCleanupRunning;
  acceptedCleanupRunning=(async()=>{
    let result;
    try { result=await loadNativePlayExportStatusInNativeApp(candidates); }
    catch { return 0; }
    if(!result?.ready||!Array.isArray(result.rows))return 0;
    const queryCursor=Number(result.localCursor ?? result.syncCursor);
    if(!Number.isSafeInteger(queryCursor)||queryCursor<manifestCursor)return 0;
    const rows=result.rows.map(row=>{
      const eventId=String(row?.eventId || row?.event_id || '').trim();
      return {...row,eventId,exportPending:pending.has(eventId)||row?.exportPending===1||row?.exportPending===true};
    });
    const deleted=acceptedNativeFallbacksSafeToForget(rows,{
      ready:true,localCursor:queryCursor,manifestCursor,
    });
    const removed=forgetAcceptedNativeCompletedPlays(deleted);
    if(removed)invalidate(path=>path.startsWith('/recent?')||path.startsWith('/plays/reconciliation'));
    // ACK can change without advancing local-sync. Memoize only when every
    // candidate has a terminal acknowledged export row; pending or unknown
    // IDs must be retried on the next startup/foreground refresh.
    const byEvent=new Map<string,any>(rows.map(row=>[row.eventId,row] as [string,any]));
    const terminal=candidates.every(id=>{
      const row=byEvent.get(id);
      return !!row&&Number(row.exportAcknowledgedAt)>0&&row.exportPending!==true;
    });
    if(terminal)acceptedCleanupCompletedKey=key;
    return removed;
  })();
  try { return await acceptedCleanupRunning; }
  finally { acceptedCleanupRunning=null; }
}

async function stageCloudStore(events: NativeCompletedPlay[]) {
  const pending = events.filter(event => !cloudStagedEventIds.has(event.eventId));
  for (let offset = 0; offset < pending.length; offset += 20) {
    const batch = pending.slice(offset, offset + 20);
    await Promise.all(batch.map(async event => {
      try {
        if (await saveCloudCompletedPlayInNativeApp(event)) cloudStagedEventIds.add(event.eventId);
      } catch {
        // SQLite staging is retried on the next focus/sync; server fallback is
        // deliberately allowed to continue independently.
      }
    }));
  }
}

function scheduleRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  const delay = Math.max(250, retryAfter - Date.now());
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushNativeCompletedPlays(true);
  }, delay);
}

function scheduleDurableRecentRefresh(delay = 350) {
  if (durableRecentRefreshTimer) clearTimeout(durableRecentRefreshTimer);
  durableRecentRefreshTimer = setTimeout(() => {
    durableRecentRefreshTimer = null;
    void refreshDurableLocalRecent();
  }, delay);
}

export function scheduleNativeCompletedPlayFlush(delay = 1000) {
  if (typeof window === 'undefined' || PREVIEW_ONLY || (!IOS_APP && !MAC_APP)) return;
  if (completionFlushTimer) clearTimeout(completionFlushTimer);
  completionFlushTimer = setTimeout(() => {
    completionFlushTimer = null;
    void flushNativeCompletedPlays(true);
  }, Math.max(0, delay));
}

function eventId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `play-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function enqueueNativeCompletedPlay(input: {
  persistentId?: string; trackId?: string; title?: string; artist?: string; album?: string;
  duration?: number; startedAt?: number; completedAt?: number;
}) {
  if (typeof window === 'undefined' || PREVIEW_ONLY || (!IOS_APP && !MAC_APP)) return;
  const title = String(input.title || '').trim();
  const artist = String(input.artist || '').trim();
  if (!title || !artist) return;
  const completedAt = Math.floor(Number(input.completedAt) || Date.now() / 1000);
  const duration = Math.max(0, Math.round(Number(input.duration) || 0));
  const event: NativeCompletedPlay = {
    eventId: eventId(), persistentId: String(input.persistentId || '').trim() || undefined,
    trackId: String(input.trackId || '').trim() || undefined,
    title, artist, album: String(input.album || '').trim() || undefined,
    startedAt: Math.max(0, Math.floor(Number(input.startedAt) || completedAt - duration)), completedAt, duration,
    device: MAC_APP ? 'mac' : 'ios',
  };
  const outbox = readOutbox();
  outbox.push(event);
  writeOutbox(outbox);
  // Native SQLite is the immediate source; CloudKit upload happens behind this
  // bridge. The existing server outbox remains as a transition fallback.
  void saveCloudCompletedPlayInNativeApp(event).then((saved) => {
    if (!saved) return;
    // Recent and exact history views can update locally. Do not invalidate all
    // rank/chart/detail screens after every completed song; their normal
    // foreground/server windows will refresh them without a render storm.
    invalidate(path => nativeCompletedPlayInvalidates(path,event)
      || path.startsWith('/recent?') || path.startsWith('/plays/reconciliation'));
    scheduleDurableRecentRefresh();
  }).catch(() => undefined);
  scheduleNativeCompletedPlayFlush();
}

export function flushNativeCompletedPlays(force = false): Promise<void> {
  if (typeof window === 'undefined' || PREVIEW_ONLY || (!IOS_APP && !MAC_APP)) return Promise.resolve();
  if (syncing) return syncing;
  if (!force && Date.now() < retryAfter) return Promise.resolve();
  syncing = (async () => {
    try {
      await stageNativeOutbox();
      await refreshDurableLocalRecent();
      const events = readOutbox();
      await stageCloudStore(events);
      if (!events.length) {
        retryAfter = 0;
        return;
      }
      const response = await fetch(`${API_BASE}/plays/native`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${API_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ events: events.slice(0, 100).map(nativeCompletedPlayUploadRow) }),
      });
      const result = await response.json().catch(() => ({})) as { acceptedEventIds?: string[]; acceptedStartIntentIds?: string[]; rejectedEvents?: Array<{eventId?:string|null}> };
      if (!response.ok && response.status !== 422) throw new Error(`native play sync ${response.status}`);
      const settled = new Set([
        ...(result.acceptedEventIds || []),
        ...(result.rejectedEvents || []).map(item=>String(item?.eventId || '')).filter(Boolean),
      ]);
      if (settled.size) {
        const current = readOutbox();
        const accepted = new Set(result.acceptedEventIds || []);
        rememberAccepted(current.filter(item => accepted.has(item.eventId)));
        writeOutbox(current.filter(item => !settled.has(item.eventId)));
        if (IOS_APP || MAC_APP) await acknowledgeNativeCompletedPlayOutbox([...settled],result.acceptedStartIntentIds || []);
        if (accepted.size) invalidate(path => path.startsWith('/recent?') || path.startsWith('/plays/reconciliation'));
        await refreshDurableLocalRecent();
        // A simultaneous foreground sync may have checked receipts before
        // this ACK. Run a fresh cursor-gated pass, including on iPhone.
        await import('./local-stats-sync').then(module=>module.syncLocalStatsAfterNativeAck());
      }
      if (!response.ok && !settled.size) throw new Error(`native play sync ${response.status}`);
      retryAfter = 0;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
    } catch {
      retryAfter = Date.now() + 30_000;
      scheduleRetry();
    } finally {
      syncing = null;
    }
    if (readOutbox().length && !retryAfter) await flushNativeCompletedPlays(true);
  })();
  return syncing;
}

/** Drain the native durable outbox on launch and whenever a native shell
 * announces an atomic completion. The shared `syncing` promise above
 * coalesces a lifecycle refresh and a completion notification into one POST. */
export function startNativeCompletedPlaySync() {
  if (typeof window === 'undefined' || PREVIEW_ONLY || (!IOS_APP && !MAC_APP)) return () => {};
  const drain = () => {
    // SQLite already committed the new play even when an earlier upload is still in flight.
    if (MAC_APP && syncing) void refreshDurableLocalRecent();
    scheduleNativeCompletedPlayFlush(500);
  };
  window.addEventListener(NATIVE_PLAY_OUTBOX_EVENT, drain);
  drain();
  return () => window.removeEventListener(NATIVE_PLAY_OUTBOX_EVENT, drain);
}

export function pendingNativeCompletedPlayCount() {
  return readOutbox().length;
}

/** Local-first recent plays. Pending rows stay visible while uploading, and
 * accepted rows remain briefly until the server snapshot containing the same
 * native_event_id arrives. */
export function nativeCompletedPlaySnapshot() {
  const byId = new Map<string, NativeCompletedPlay>();
  [...readRecentlyAccepted(), ...readOutbox()].forEach(event => byId.set(event.eventId, event));
  return [...byId.values()].sort((a, b) => b.completedAt - a.completedAt);
}

const identityText = (value: unknown) => String(value || '')
  .normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/g, ' ');
const persistentIdText = (value: unknown) => String(value || '')
  .trim().replace(/^0x/i, '').replace(/^0+/, '').toUpperCase();

export function nativeCompletedPlayInvalidates(path:string,event:Pick<NativeCompletedPlay,'trackId'|'artist'|'album'>) {
  let url:URL;
  try { url=new URL(path,'https://local.invalid'); } catch { return false; }
  if(url.pathname==='/history/song-ranks'){
    const trackId=String(event.trackId || '').trim();
    if(!trackId)return true;
    return String(url.searchParams.get('ids') || '').split(',').includes(trackId);
  }
  if(url.pathname==='/history/albums'){
    const artist=String(event.artist || '').normalize('NFC').trim().toLocaleLowerCase('vi');
    const requestArtist=String(url.searchParams.get('artist') || '').normalize('NFC').trim().toLocaleLowerCase('vi');
    if(!artist||artist!==requestArtist)return false;
    const eventAlbum=canonicalAlbum(event.artist,event.album).normalize('NFC').trim().toLocaleLowerCase('vi');
    const requestAlbum=canonicalAlbum(event.artist,url.searchParams.get('album')).normalize('NFC').trim().toLocaleLowerCase('vi');
    return !!eventAlbum&&eventAlbum===requestAlbum;
  }
  return false;
}

/** Return the newest locally completed play for a library row. This is used
 * for LP before upload/round-trip to the server; completedAt is deliberately
 * the only timestamp exposed here. */
export function latestNativeCompletedPlayAt(track: any): string | undefined {
  const trackId = String(track?.id || track?.tid || track?.statsTrackId || '').trim();
  const persistentId = persistentIdText(track?.applePid || track?.apple_pid || track?.persistentId);
  const title = identityText(track?.title);
  const artist = identityText(track?.artist || track?.albumArtist || track?.album_artist);
  const album = identityText(track?.originalAlbum || track?.album);
  const match = nativeCompletedPlaySnapshot().find(event => {
    const eventPersistentId = persistentIdText(event.persistentId);
    // A persistent ID is the strongest device identity. If both sides expose
    // one, a mismatch must not fall through to title/artist matching: sibling
    // editions can legitimately share those labels.
    if (persistentId && eventPersistentId) return persistentId === eventPersistentId;
    const eventTrackId = String(event.trackId || '').trim();
    if (trackId && eventTrackId) return trackId === eventTrackId;
    if (!title || !artist || title !== identityText(event.title) || artist !== identityText(event.artist)) return false;
    if(!album||!event.album)return true;
    return identityText(canonicalAlbum(artist,album))===identityText(canonicalAlbum(event.artist,event.album));
  });
  return match ? new Date(match.completedAt * 1000).toISOString() : undefined;
}

function vnParts(uts: number) {
  const date = new Date((uts + 7 * 3600) * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    play_date: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
  };
}

function rowTime(row: any) {
  const numeric = Number(row?.completed_at ?? row?.played_at);
  if (Number.isFinite(numeric)) return numeric > 1e12 ? numeric / 1000 : numeric;
  const parsed = Date.parse(String(row?.completed_at ?? row?.played_at ?? ''));
  return Number.isFinite(parsed) ? parsed / 1000 : 0;
}

/** Overlay durable local events on a server snapshot. completedAt is the sole
 * ordering/display timestamp; startedAt is intentionally not consulted. */
export function mergeNativeCompletedPlayRows(rows: any[], limit: number) {
  const serverRows = Array.isArray(rows) ? rows : [];
  const serverEventIds = new Set(serverRows.map(row => String(row?.native_event_id || '')).filter(Boolean));
  const serverIds = new Set(serverRows.map(row => String(row?.id || '')).filter(Boolean));
  const durableRows = durableLocalRecentRows
    .filter(row => !row?.serverId || !serverIds.has(String(row.serverId)))
    .filter(row => !serverEventIds.has(String(row?.playId || '')))
    .map(row => {
      const sources = new Set(Array.isArray(row?.sources) ? row.sources : []);
      const completedAt = Number(row?.completedAt) || 0;
      return {
        id: row?.serverId,
        native_event_id: String(row?.playId || '').startsWith('server:') ? undefined : row?.playId,
        ...vnParts(completedAt),
        source: sources.has('native') ? 'native' : sources.has('lastfm') ? 'lastfm' : 'lark',
        played_at: completedAt,
        completed_at: completedAt,
        title: row?.title,
        artist: row?.artist,
        album: row?.album,
        track_id: row?.trackId,
        native_device: row?.device,
        reconciliation_status: sources.has('native') && sources.has('lastfm') ? 'M' : sources.has('native') ? 'N' : sources.has('lastfm') ? 'L' : 'O',
      };
    });
  const localRows = nativeCompletedPlaySnapshot()
    .filter(event => !serverEventIds.has(event.eventId))
    .filter(event => !serverRows.some(row => row?.source === 'native'
      && String(row?.title || row?.track_title || '').trim().toLocaleLowerCase('vi') === event.title.toLocaleLowerCase('vi')
      && String(row?.artist || row?.track_artist || '').trim().toLocaleLowerCase('vi') === event.artist.toLocaleLowerCase('vi')
      && Math.abs(rowTime(row) - event.completedAt) <= 5))
    .map(event => ({
      ...vnParts(event.completedAt),
      source: 'native',
      played_at: event.completedAt,
      completed_at: event.completedAt,
      title: event.title,
      artist: event.artist,
      album: event.album,
      track_id: event.trackId,
      native_event_id: event.eventId,
      native_device: event.device,
      reconciliation_status: 'N',
      local_pending: true,
    }));
  return [...localRows, ...durableRows, ...serverRows]
    .sort((a, b) => rowTime(b) - rowTime(a))
    .slice(0, Math.max(1, limit));
}

export function nativeCompletedPlayRevision() {
  return revision;
}

export function subscribeNativeCompletedPlays(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

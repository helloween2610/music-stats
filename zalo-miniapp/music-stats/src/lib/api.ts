import {windowRefreshGate} from './periodic-refresh';
import {activateRankingWindow, isRankingPath, rankingPayloadFresh, rankingWindow, requestRankingRefresh, screenUsesPlaylistRanking} from './ranking-refresh';
import {registerMemoryProbe} from './memory-diagnostics';
// Đọc dữ liệu từ server. Kết quả lưu theo path, dùng chung cho mọi màn.
// Giữ bản thành công gần nhất trong máy; revision check cập nhật sớm khi có mạng.
// Khi offline, dùng cache ngay và không chờ timeout.
// Path lỗi được gọi lại sau 30 giây, khi màn được vẽ lại.
import { createContext, useContext, useEffect, useReducer, useRef } from "react";
import {BoundedReadCache} from "./bounded-read-cache";
import {affectsApiReads,collectApiReads,recordApiRead} from './api-read-scope';
import {ServerRefreshSchedule, serverRefreshWindow} from "./server-refresh-schedule";
import { API_BASE, API_TOKEN, BROWSER_PREVIEW, FETCH_TIMEOUT_MS, DATA_SOURCE, IOS_APP, MAC_APP } from "@/config";
import { LastGoodStore, cacheScope, validResponse, savedArtistBoard } from "./last-good";
import { registerOfflineStore } from './offline-snapshot';
import { readLocalStatsPath } from './local-stats-read';
import { subscribeAppForeground } from './foreground';

let storage: Storage | undefined;
try { storage = window.localStorage; } catch {}
export const lastGood = new LastGoodStore(cacheScope(API_BASE, API_TOKEN) + ':song-eligibility-3-v2', storage, IOS_APP ? 24_000_000 : 4_000_000, IOS_APP ? 48 : 24);

export const artworkStore = new LastGoodStore(cacheScope(API_BASE, API_TOKEN) + ':artwork', storage, IOS_APP ? 8_000_000 : 4_000_000, 4);
// Settings are written on the server; the native mirror may lag behind its acknowledgement.
const songRankingSettings = new LastGoodStore(cacheScope(API_BASE, API_TOKEN) + ':song-ranking-settings', storage, 500_000, 1000);
const legacyStore = new LastGoodStore(cacheScope(API_BASE, API_TOKEN), storage);
const legacyArtwork = legacyStore.get('/artwork');
if (!artworkStore.get('/artwork') && legacyArtwork && validResponse('/artwork', legacyArtwork.data)) {
  legacyStore.removeWhere(path => path === '/artwork');
  artworkStore.set('/artwork', legacyArtwork.data, legacyArtwork.at, legacyArtwork.generation);
}

const libraryMetadataStore = new LastGoodStore(cacheScope(API_BASE, API_TOKEN) + ':library-metadata', storage, IOS_APP ? 12_000_000 : 4_000_000, IOS_APP ? 8 : 4);
if (IOS_APP && typeof document !== 'undefined' && typeof window.addEventListener === 'function') {
  const flush = () => { for (const store of [lastGood, artworkStore, libraryMetadataStore]) store.flush(); };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
}
registerOfflineStore('api', lastGood);
registerOfflineStore('artwork', artworkStore);
registerOfflineStore('library-metadata', libraryMetadataStore);

export type Entry = {
  path: string;
  st: "loading" | "ok" | "err";
  data: any;
  status: number | string | null;
  code: string; // trường "error" của response lỗi, vd. "d1_daily_limit"
  at: number;
  dataAt: number; // thời điểm tải thành công gần nhất
  generation?: string;
  local?: boolean;
};

const RETRY_MS = 30000;
// Revision checks still invalidate changed data sooner; the longer local window
// keeps a reopened app usable without a network connection.
export const CLIENT_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const ScreenApiScope=createContext<string|undefined>(undefined);
const SCREEN_READS=new Map<{current:Set<string>|undefined},string>();
let currentRankingScreen="";
const ACTIVE_READS = new Set<{current:Set<string>|undefined}>();
const CACHE = new BoundedReadCache<Entry>(128,key=>[...ACTIVE_READS].some(reader=>reader.current?.has(key)));
registerMemoryProbe('api-read',()=>({entries:CACHE.size,loading:[...CACHE.values()].filter(e=>e.st==='loading').length,readers:ACTIVE_READS.size}));
const FORCE_REFRESH = new Set<string>();
// A local-sync delta can land while the first native SQLite reads are still
// in flight. Cancelling those cache entries makes their responses get ignored,
// briefly paints Home, then sends the whole screen back through loading for a
// second read. Let the first read settle and schedule a stale-while-refresh
// pass instead; the user-visible payload never disappears.
const NATIVE_REFRESH_AFTER_SETTLE = new Set<string>();
const usesNativeStats = MAC_APP || IOS_APP && !BROWSER_PREVIEW;
const SUBS = new Set<(path?:string) => void>();
const notify = (path?:string) => { CACHE.trim(); SUBS.forEach((f) => f(path)); };

function pruneCompletedMetadataGeneration(path:string,data:any) {
  if(!path.startsWith('/library/metadata?')||!Array.isArray(data?.rows))return;
  const params=new URLSearchParams(path.split('?')[1]);
  const generation=params.get('generation');
  const limit=Number(params.get('limit'));
  if(!generation||data.generation!==generation||!Number.isFinite(limit)||limit<1||data.rows.length>=limit)return;
  const belongsToCurrent=(candidate:string)=>{
    if(!candidate.startsWith('/library/metadata?'))return true;
    return new URLSearchParams(candidate.split('?')[1]).get('generation')===generation;
  };
  libraryMetadataStore.removeWhere(candidate=>!belongsToCurrent(candidate));
  for(const candidate of [...CACHE.keys()])if(!belongsToCurrent(candidate))CACHE.delete(candidate);
}

const artworkRefreshGate=windowRefreshGate('stats:artwork-window:v1');
let nextArtworkRefresh = 0;
export async function refreshMissingLibraryArtwork() {
  if (!artworkRefreshGate.due() || Date.now() < nextArtworkRefresh || navigator.onLine === false) return;
  nextArtworkRefresh = Date.now() + 30000;
  try {
    const fresh = await getFresh('/artwork');
    if (!validResponse('/artwork', fresh)) throw new Error('Invalid artwork');
    const saved = artworkStore.get('/artwork');
    const current = CACHE.get('/artwork')?.data || saved?.data;
    const data = {
      artists: {...current?.artists, ...fresh.artists},
      albums: {...current?.albums, ...fresh.albums},
      tracks: {...current?.tracks, ...fresh.tracks},
    };
    const at = Date.now();
    artworkStore.set('/artwork', data, at, saved?.generation);
    CACHE.set('/artwork', {path:'/artwork', st:'ok', data, status:null, code:'', at, dataAt:at, generation:saved?.generation});
    artworkRefreshGate.complete();
    notify('/artwork');
  } catch {
    nextArtworkRefresh = Date.now() + RETRY_MS;
  }
}

// Persist a refreshed portrait without replacing album/track caches.
export function rememberArtistArtwork(artist:string,source:string) {
  if(!artist.trim()||!/^https:\/\//.test(source))return;
  const saved=artworkStore.get('/artwork');
  const current=CACHE.get('/artwork')?.data||saved?.data;
  const base=validResponse('/artwork',current)?current:{artists:{},tracks:{},albums:{}};
  const data={...base,artists:{...base.artists,[artist]:source}},at=Date.now();
  artworkStore.set('/artwork',data,at,saved?.generation);
  CACHE.set('/artwork',{path:'/artwork',st:'ok',data,status:null,code:'',at,dataAt:at,generation:saved?.generation});
  notify('/artwork');
}

export function rememberAlbumArtwork(artist: unknown, titles: Array<unknown>, source: unknown, trackIds: string[] = []) {
  const cleanArtist = String(artist || '').normalize('NFC').trim();
  const cleanSource = String(source || '').trim();
  const cleanTitles = [...new Set(titles.map(title => String(title || '').normalize('NFC').trim()).filter(Boolean))];
  if (!cleanArtist || !cleanSource || cleanTitles.length === 0) return false;
  const saved = artworkStore.get('/artwork');
  const current = CACHE.get('/artwork')?.data || saved?.data;
  const base = validResponse('/artwork', current) ? current : { artists: {}, tracks: {}, albums: {} };
  const albums = { ...base.albums };
  for (const title of cleanTitles) albums[`${cleanArtist}\u001f${title}`] = cleanSource;
  const tracks = { ...base.tracks };
  for (const id of trackIds) tracks[id] = cleanSource;
  const data = { ...base, albums, tracks };
  const at = Date.now();
  artworkStore.set('/artwork', data, at, saved?.generation);
  CACHE.set('/artwork', { path: '/artwork', st: 'ok', data, status: null, code: '', at, dataAt: at, generation: saved?.generation });
  notify('/artwork');
  return true;
}

let inspecting = false;
export const isInspectingSavedData = () => inspecting;
export function inspectSavedData<T>(read: () => T) {
  const previous = inspecting;
  inspecting = true;
  try { return collectApiReads(read); } finally { inspecting = previous; }
}

export function fetchJson(path: string, cacheOnly = false, showSavedWhileLocal = false): Entry {
  recordApiRead(path);
  const old = CACHE.get(path);
  if (!inspecting && (old?.st === "loading" || old?.local && Date.now() - old.at < RETRY_MS)) return old;
  const metadata = path.startsWith('/library/metadata?');
  const persistentStore = path === '/artwork' ? artworkStore : metadata ? libraryMetadataStore : lastGood;
  if (path === '/artwork') cacheOnly = true;
  const saved = persistentStore.get(path) || savedArtistBoard(persistentStore, path);
  const valid = saved && validResponse(path, saved.data) ? saved : undefined;
  if (inspecting) return {path, st: valid ? 'ok' : 'loading', data: valid?.data ?? null,
    dataAt: valid?.at ?? 0, generation: valid?.generation, status: null, code: '', at: Date.now()};
  // Keep the saved ranking until the next VN window, even across WebView launches.
  if(isRankingPath(path) && !FORCE_REFRESH.has(path)) {
    if(old?.data!=null && rankingPayloadFresh(old.dataAt))return old;
    if(valid && rankingPayloadFresh(valid.at)) {
      const e:Entry={path,st:'ok',data:valid.data,dataAt:valid.at,at:Date.now(),generation:valid.generation,status:null,code:''};
      CACHE.set(path,e);return e;
    }
  }
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  // The iOS SQLite mirror versions its track rows with tracks_cursor. Once
  // SQLite confirms that generation, each validated page of it is immutable.
  if (IOS_APP && metadata && cacheOnly && valid && !FORCE_REFRESH.has(path)) {
    const version = CACHE.get('/library/generation');
    const generation = valid.data.generation;
    if (version?.local && version.st === 'ok' && version.at > 0 &&
        version.data?.generation === generation && /^local-tracks-v2-[1-9]\d*$/.test(generation)) {
      const entry: Entry = {path, st:'ok', data:valid.data, dataAt:valid.at,
        generation:valid.generation, status:null, code:'', at:Date.now(), local:true};
      CACHE.set(path,entry);
      return entry;
    }
  }
  // A page already read from this SQLite track generation is immutable. A
  // background generation check must not retransmit every old page while it
  // is loading. Cold persisted pages still require the live check above.
  if(IOS_APP && metadata && cacheOnly && old?.local && old.st==='ok' && old.at>0 &&
      /^local-tracks-v2-[1-9]\d*$/.test(old.data?.generation||'') &&
      old.data.generation===new URLSearchParams(path.split('?')[1]).get('generation') && !FORCE_REFRESH.has(path))return old;
  const localRead = readLocalStatsPath(path);
  if (localRead) {
    const e: Entry = {
      // SQLite is authoritative in the native shells. A persisted LastGood
      // response can be several launches old, so exposing it while the native
      // bridge is still reading causes a cold-start flash of incorrect totals.
      // A value already read in this WebView session remains safe to retain;
      // the persisted response is adopted only if the local read actually
      // fails below.
      path, st: 'loading', data: old?.data ?? (showSavedWhileLocal ? valid?.data : null) ?? null,
      dataAt: old?.dataAt ?? (showSavedWhileLocal ? valid?.at : 0) ?? 0, generation: old?.generation ?? valid?.generation,
      status: null, code: '', at: Date.now(), local: true,
    };
    FORCE_REFRESH.delete(path);
    CACHE.set(path, e);
    localRead.then((data) => {
      if (CACHE.get(path) !== e) return;
      if (data == null) throw new Error('local_not_found');
      if (!validResponse(path, data)) throw new Error('Invalid local response');
      e.st = 'ok'; e.dataAt = Date.now(); e.at = e.dataAt;
      e.data = persistentStore.set(path, data, e.dataAt, e.generation, IOS_APP);
      pruneCompletedMetadataGeneration(path,data);
      if (NATIVE_REFRESH_AFTER_SETTLE.delete(path)) e.at = 0;
      notify(path);
    }).catch((err) => {
      if (CACHE.get(path) !== e) return;
      NATIVE_REFRESH_AFTER_SETTLE.delete(path);
      // Local SQLite is authoritative once the mirror is ready: never fall back
      // to Cloudflare D1 on missing records (e.g. non-library artists from Apple Search)
      // or transient local errors. Only allow server fallback during initial fresh-install
      // bootstrap before the SQLite mirror finishes restoring.
      if (e.data == null && valid) {
        e.data = valid.data;
        e.dataAt = valid.at;
        e.generation = valid.generation;
      }
      const localMetadataPage = metadata && new URLSearchParams(path.split('?')[1]).get('generation')?.startsWith('local-');
      const mirrorNotReady = err instanceof Error && err.message === 'native mirror is not ready';
      if (mirrorNotReady && !offline && (typeof navigator === 'undefined' || navigator.onLine !== false) && !localMetadataPage && !(cacheOnly && valid)) {
        requestServerPage(e, persistentStore);
        return;
      }
      const notFound = err instanceof Error && err.message === 'local_not_found';
      e.st = e.data != null ? 'ok' : 'err';
      e.code = e.data != null ? '' : (notFound ? 'not_found' : 'local_read_failed');
      if (e.st === 'err' && notFound) e.status = 404;
      e.at = Date.now();
      notify(path);
    });
    return e;
  }
  if (offline) {
    if (old?.data != null) return old;
    if (valid) {
      const e: Entry = { path, st: "err", data: valid.data, dataAt: valid.at, generation: valid.generation, status: "mạng", code: "offline", at: Date.now() };
      CACHE.set(path, e);
      return e;
    }
    if (old?.st === "err") return old;
    const e: Entry = { path, st: "err", data: null, dataAt: 0, status: "mạng", code: "offline", at: Date.now() };
    CACHE.set(path, e);
    return e;
  }
  if (old && (old.st === "err" && Date.now() - old.at <= RETRY_MS
    || old.st === "ok" && Date.now() - old.dataAt < CLIENT_CACHE_MAX_AGE_MS)) return old;
  if (old) CACHE.delete(path);
  if (cacheOnly && valid) {
    FORCE_REFRESH.delete(path);
    const e: Entry = { path, st: "ok", data: valid.data, dataAt: valid.at, generation: valid.generation, status: null, code: "", at: Date.now() };
    CACHE.set(path, e);
    return e;
  }
  const force = FORCE_REFRESH.delete(path);
  if (valid && !force && Date.now() - valid.at < CLIENT_CACHE_MAX_AGE_MS) {
    const e: Entry = { path, st: "ok", data: valid.data, dataAt: valid.at, generation: valid.generation, status: null, code: "", at: Date.now() };
    CACHE.set(path, e);
    return e;
  }
  const e: Entry = { path, st: "loading", data: valid?.data ?? null, dataAt: valid?.at ?? 0, generation: valid?.generation, status: null, code: "", at: 0 };
  CACHE.set(path, e);
  requestServerPage(e, persistentStore);
  return e;
}

function requestServerPage(e: Entry, persistentStore: LastGoodStore) {
  const {path} = e;
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const to = setTimeout(() => ctl?.abort(), FETCH_TIMEOUT_MS);
  fetch(API_BASE + path, {
    headers: { Authorization: "Bearer " + API_TOKEN },
    signal: ctl ? ctl.signal : undefined,
  })
    .then(async (r) => {
      e.status = r.status;
      let j: any = null;
      try { j = await r.json(); } catch {}
      if (!r.ok) {
        e.code = (j && j.error) || "";
        throw new Error("HTTP " + r.status);
      }
      if (!validResponse(path, j)) {
        e.code = "invalid_data";
        throw new Error("Invalid server response");
      }
      e.generation = r.headers.get("x-data-generation") || e.generation;
      return j;
    })
    .then(
      (d) => {
        if (CACHE.get(path) !== e) return; // Ignore a response invalidated during the request.
        e.st = "ok"; e.data = d; e.dataAt = Date.now();
        persistentStore.set(path, d, e.dataAt, e.generation, IOS_APP);
        pruneCompletedMetadataGeneration(path,d);
      },
      (err) => {
        if (CACHE.get(path) !== e) return;
        e.st = "err";
        if (path.startsWith('/library/metadata?') && e.code === "library_changed") {
          // The metadata page and its generation are one protocol. Keeping the old
          // generation in the 24-hour persistent cache causes an endless 409/retry
          // loop after a library mutation, so force one fresh generation read.
          CACHE.delete("/library/generation");
          FORCE_REFRESH.add("/library/generation");
          lastGood.removeWhere(path => path === "/library/generation");
          libraryMetadataStore.removeWhere(path => path.startsWith("/library/metadata?"));
        }
        if (e.status == null) e.status = /abort/i.test(String(err)) ? "timeout" : "mạng";
      },
    )
    .finally(() => {
      e.at = Date.now();
      clearTimeout(to);
      notify(path);
    });
}

// Chỉ xoá trạng thái request để tải mới; luôn giữ dữ liệu thành công gần nhất.
export function invalidate(test: (path: string) => boolean, rankings=false) {
  const requested=test;test=path=>requested(path)&&(rankings||!isRankingPath(path));
  // Generic revision/day refreshes must preserve same-session SQLite values
  // just like native sync. Deleting them masquerades as a cold start.
  invalidateNativeStats(test,rankings);
  // Predicates may read the LRU cache, moving keys to its end.
  // Snapshot entries so those reads cannot extend this iteration forever.
  for (const [path, entry] of [...CACHE]) {
    if (entry.local !== true && test(path)) { FORCE_REFRESH.add(path); CACHE.delete(path); }
  }
  notify();
}

export function invalidateNativeStats(test: (path: string) => boolean, rankings=false) {
  let changed = false;
  // Predicates may read the LRU cache, moving keys to its end.
  // Snapshot entries so those reads cannot extend this iteration forever.
  for (const [path, entry] of [...CACHE]) {
    if (entry.local !== true || !test(path) || (!rankings&&isRankingPath(path))) continue;
    if(rankings&&isRankingPath(path))FORCE_REFRESH.add(path);
    changed = true;
    if (entry.st === 'loading') {
      NATIVE_REFRESH_AFTER_SETTLE.add(path);
      continue;
    }
    if (entry.data != null) {
      // Make the warm entry immediately refreshable without deleting its
      // payload. fetchJson() carries this data into the new loading entry, so
      // buildVM can keep rendering the current Home while SQLite catches up.
      entry.at = 0;
      continue;
    }
    FORCE_REFRESH.add(path);
    CACHE.delete(path);
  }
  if (changed) notify();
}

export async function postJson(path: string, body?: unknown, options: {timeoutMs?: number} = {}) {
  let status: number | string | null = null, data: any = null, code = "";
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutMs = Math.max(0, Number(options.timeoutMs) || 0);
  const timer = controller && timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const r = await fetch(API_BASE + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + API_TOKEN, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...(controller ? {signal: controller.signal} : {}),
    });
    status = r.status;
    try { data = await r.json(); } catch {}
    if (!r.ok) code = (data && data.error) || "";
  } catch (error) {
    status = controller?.signal.aborted ? "timeout" : "mạng";
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (path === '/settings/song-ranking' && status === 200 && data?.setting?.track_id) {
    songRankingSettings.set(`/settings/song-ranking?track_id=${encodeURIComponent(data.setting.track_id)}`, data);
    if (IOS_APP || MAC_APP) {
      void import('./local-stats-sync').then(m => m.syncLocalStats(true)).catch(() => {});
    }
  }
  return { status, data, code };
}

// Read display data stale-first, sharing the same persistent cache as full screens.
// Keep getFresh for status checks and explicit refresh operations.
export async function getSavedData(path: string): Promise<any> {
  const entry = fetchJson(path);
  if (entry.data != null) return entry.data;
  if (entry.st === 'err') throw new Error(entry.code || String(entry.status || 'Không tải được dữ liệu'));
  return new Promise((resolve, reject) => {
    const listener = (changed?: string) => {
      if (changed && changed !== path) return;
      const next = CACHE.get(path);
      if (next?.st === 'loading') return;
      SUBS.delete(listener);
      if (!next) { reject(new Error('Dữ liệu đang được cập nhật')); return; }
      if (next.data != null) resolve(next.data);
      else reject(new Error(next.code || String(next.status || 'Không tải được dữ liệu')));
    };
    SUBS.add(listener);
    listener(path);
  });
}

// GET không lưu bộ nhớ tạm (hỏi trạng thái).
export async function getFresh(path: string) {
  if (path.startsWith('/settings/song-ranking?')) {
    try {
      const data = await getRemoteFresh(path);
      songRankingSettings.set(path, data);
      return data;
    } catch {
      const saved = songRankingSettings.get(path);
      if (saved) return saved.data;
      const local = readLocalStatsPath(path);
      if (local) return local;
      throw new Error('Không tải được cài đặt xếp hạng');
    }
  }
  const localRead = readLocalStatsPath(path);
  if (localRead) {
    try {
      const data = await localRead;
      if (data != null) return data;
      throw new Error('local_not_found');
    } catch (err) {
      if (!(err instanceof Error && err.message === 'native mirror is not ready')) {
        throw err;
      }
    }
  }
  return getRemoteFresh(path);
}

async function getRemoteFresh(path: string) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('offline');
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const to = setTimeout(() => ctl?.abort(), FETCH_TIMEOUT_MS);
  try {
    const r = await fetch(API_BASE + path, { headers: { Authorization: "Bearer " + API_TOKEN }, signal: ctl?.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  } finally { clearTimeout(to); }
}

// Read-only refresh: discard request state, retain last-good data, and let mounted
// screens request their dependencies. Never call /sync or a Last.fm endpoint.
async function refreshSharedPreferences(force=false) {
  await Promise.all([
    import('./presentation-preferences-sync').then(m=>m.syncPresentationPreferences(force)),
    import('./alltime-ranking-preferences').then(m=>m.syncAllTimeRankingFormula(force)),
  ]);
}
let refreshing: Promise<boolean> | null = null;
export function refreshServerData(): Promise<boolean> {
  const requestedPaths=new Set([...SCREEN_READS].filter(([,scope])=>scope===currentRankingScreen).flatMap(([ref])=>[...(ref.current||[])]));
  const playlist=screenUsesPlaylistRanking(currentRankingScreen);
  const player=currentRankingScreen==='player';
  if (refreshing) return refreshing;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(false);
  const redraw = () => new Promise<boolean>((resolve) => {
    const started = Date.now();
    invalidate(path=>requestedPaths.has(path),true);
    const check = () => {
      const entries = [...CACHE.values()].filter(entry=>requestedPaths.has(entry.path));
      if (entries.some(e => e.st === 'loading') && Date.now() - started < 30000) {
        setTimeout(check, 100); return;
      }
      if(player)void import('./ios-bridge').then(m=>m.refreshNativeRankingBadgesInNativeApp()).catch(()=>{});
      void requestRankingRefresh('screen',playlist).then(()=>{
        // Native history is durable in SQLite; optional WebView cache quota must
        // not report a successful data refresh as a failed server download.
        [libraryMetadataStore,artworkStore,lastGood].forEach(store=>store.flush());
        resolve(entries.every(e => e.st === 'ok'));
      },()=>resolve(false));
    };
    setTimeout(check, 200);
  });
  refreshing = (usesNativeStats
    ? import('./local-stats-sync').then(async ({syncLocalStats}) => {const synced=await syncLocalStats(true);await refreshSharedPreferences(true);return synced.ok && redraw();}).catch(() => false)
    : refreshSharedPreferences(true).then(redraw)).finally(() => { refreshing = null; });
  return refreshing;
}

// Scheduled slots are checks, not unconditional invalidations. Saved payloads stay
// visible while the lightweight revision request runs, including after reopening.
let checkingRevision: Promise<boolean> | null = null;
export function checkServerChanges(): Promise<boolean> {
  if (checkingRevision) return checkingRevision;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(false);
  checkingRevision = (async () => {
    void import('./random-playback').then(m => m.syncRandomPlayback()).catch(() => {});
    void import('./album-favorites').then(m => m.syncAlbumFavorites()).catch(() => {});
    try {
      const state = await getFresh('/data-version');
      if (typeof state?.revision !== 'string' || typeof state?.day !== 'string') return false;
      const previous = lastGood.get('server-revision')?.data;
      if (previous?.revision === state.revision && previous?.day === state.day) return false;
      let nativeSyncedDeltaOrSnapshot = false;
      if (usesNativeStats) {
        const {syncLocalStats} = await import('./local-stats-sync');
        const synced = await syncLocalStats(true);
        if (!synced.ok) return false;
        nativeSyncedDeltaOrSnapshot = synced.mode === 'delta' || synced.mode === 'snapshot';
      }
      lastGood.set('server-revision', state);
      const newDay = previous?.day !== state.day;
      // syncLocalStats already invalidated every affected local SQLite path when applying a
      // delta or snapshot. Re-invalidating those in-flight local paths would immediately queue
      // a duplicate second wave via NATIVE_REFRESH_AFTER_SETTLE.
      invalidate(path => path !== '/artwork' && !path.startsWith('/library/metadata?') &&
        (!usesNativeStats || (!nativeSyncedDeltaOrSnapshot && newDay) || !CACHE.get(path)?.local));
      return true;
    } catch { return false; } // retain the saved screen offline
  })().finally(() => { checkingRevision = null; });
  return checkingRevision;
}

// Scheduled score refreshes and lightweight cross-device activity checks are
// independent. Only a changed server revision pulls data; hidden/offline apps pause.
export function useServerUpdates() {
  useEffect(() => {
    if (DATA_SOURCE !== 'Server') return;
    const schedule = new ServerRefreshSchedule(Date.now());
    const refreshRanks=async()=>{
      await refreshSharedPreferences().catch(()=>{});
      invalidate(isRankingPath,true);
      const started=Date.now();
      const finish=()=>{
        if([...CACHE.values()].some(e=>isRankingPath(e.path)&&e.st==='loading')&&Date.now()-started<30000){setTimeout(finish,100);return;}
        void import('./ios-bridge').then(m=>m.refreshNativeRankingBadgesInNativeApp()).catch(()=>{});
        void requestRankingRefresh('all',true).catch(()=>{});
      };
      setTimeout(finish,200);
    };
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const now = Date.now();
      const visibleOnline=!document.hidden && navigator.onLine !== false;
      const refresh=activateRankingWindow(now,visibleOnline);
      if(refresh)void refreshRanks();
      // Existing avatars can be replaced on another device. Refresh the map
      // in the background too, not only when an image is missing.
      if (visibleOnline) {
        if(!refresh)void refreshSharedPreferences().catch(()=>{});
        void refreshMissingLibraryArtwork();
      }
      if (schedule.takeDue(now, visibleOnline)) void checkServerChanges();
      timer = setTimeout(check, Math.max(1, Math.min(serverRefreshWindow(now).next,rankingWindow(now).next) - now));
    };
    check();
    let activityTimer: ReturnType<typeof setTimeout>;
    const stopActivity=()=>clearTimeout(activityTimer);
    const checkActivity=()=>{
      if(document.hidden||navigator.onLine===false)return;
      void checkServerChanges();
      void import('./playlists').then(m=>m.syncPlaylistActivity()).catch(()=>{});
      activityTimer=setTimeout(checkActivity,5*60_000);
    };
    const startActivity=()=>{
      stopActivity();
      if(!document.hidden&&navigator.onLine!==false)activityTimer=setTimeout(checkActivity,10_000);
    };
    startActivity();
    const resume=()=>{check();startActivity();};
    const onVisibility=()=>{if(document.hidden)stopActivity();};
    // Stagger server/ranking work behind native wake and local-stats recovery.
    const unsubscribeForeground=subscribeAppForeground(resume,{deferMs:IOS_APP?2200:0,lane:'maintenance'});
    document.addEventListener('visibilitychange',onVisibility);
    window.addEventListener('online', resume);
    window.addEventListener('offline', stopActivity);
    return () => {
      clearTimeout(timer);
      stopActivity();
      document.removeEventListener('visibilitychange',onVisibility);
      window.removeEventListener('offline',stopActivity);
      unsubscribeForeground();
      window.removeEventListener('online', resume);
    };
  }, []);
}

const ERROR_RETRY_LISTENERS = new Set<{ paths: { current: Set<string> | undefined }; trigger: () => void }>();
let sharedErrorRetryTimer: ReturnType<typeof setInterval> | null = null;
function ensureSharedErrorRetryTimer() {
  if (sharedErrorRetryTimer) return;
  sharedErrorRetryTimer = setInterval(() => {
    if (document.hidden || ERROR_RETRY_LISTENERS.size === 0) return;
    const now = Date.now();
    const expiredErrors: string[] = [];
    for (const entry of CACHE.values()) {
      if (entry.st === "err" && now - entry.at > RETRY_MS) expiredErrors.push(entry.path);
    }
    if (expiredErrors.length === 0) return;
    for (const listener of ERROR_RETRY_LISTENERS) {
      if (expiredErrors.some((path) => affectsApiReads(listener.paths.current, path))) listener.trigger();
    }
  }, RETRY_MS + 1000);
}

// Vẽ lại component khi có request bất kỳ hoàn tất, và mỗi 31 giây nếu còn path lỗi.
export function useApiRefresh(batchStartupCharts = false, screen?:string) {
  const [revision, bump] = useReducer((x: number) => x + 1, 0);
  const paths=useRef<Set<string>>();
  const inheritedScreen=useContext(ScreenApiScope);
  const scope=screen||inheritedScreen;
  if(screen)currentRankingScreen=screen;
  if(scope)SCREEN_READS.set(paths,scope);
  useEffect(() => {
    let raf = 0;
    let chartTimer: ReturnType<typeof setTimeout> | undefined;
    let chartBatchStarted = 0;
    let waitingForPlayerIdle = false;
    let scrollBlockedAt = 0;
    let active = true;
    const onPlayerScrollIdle = () => {
      waitingForPlayerIdle = false;
      if (active && !raf) raf = requestAnimationFrame(redraw);
    };
    function redraw() {
      if (!active) return;
      if(document.querySelector('body[data-app-scrolling="true"],.native-player-scroll[data-scrolling="true"]')){
        const now = performance.now();
        if (!scrollBlockedAt) scrollBlockedAt = now;
        if (!waitingForPlayerIdle) {
          waitingForPlayerIdle = true;
          window.addEventListener('native-player-scroll-idle', onPlayerScrollIdle, { once: true });
        }
        // Scroll-idle is advisory: navigation can replace the scroll owner
        // after a SQLite response settles, so the new screen may subscribe
        // after the one idle event already fired. Keep a lightweight frame
        // check as a fallback; otherwise that screen can stay on its loading
        // fallback forever even though CACHE is already `ok`.
        if ((batchStartupCharts && document.body.dataset.appScrolling === 'true') || now - scrollBlockedAt < 1200) {
          raf=requestAnimationFrame(redraw);
          return;
        }
      }
      if (waitingForPlayerIdle) {
        waitingForPlayerIdle = false;
        window.removeEventListener('native-player-scroll-idle', onPlayerScrollIdle);
      }
      scrollBlockedAt = 0;
      // Preserve the moving frame; apply the latest response once the transition settles.
      if(document.querySelector('.zaui-routes-forward-enter-active,.zaui-routes-backward-enter-active,.zaui-routes-no-animation-enter-active,.shortcut-backdrop:not([data-entered]),.shortcut-backdrop[data-closing],.shortcut-sheet[data-dragging]')){
        raf=requestAnimationFrame(redraw);return;
      }
      raf=0;bump();
    }
    const sub = (path?:string) => {
      if(!affectsApiReads(paths.current,path))return;
      if (batchStartupCharts && path && path !== '/summary' && performance.now() < 15000) {
        if (raf) return;
        // A series of native results can arrive one bridge message at a time.
        // Paint once the burst goes quiet, with a deadline for slow responses.
        const now = performance.now();
        if (!chartBatchStarted) chartBatchStarted = now;
        clearTimeout(chartTimer);
        chartTimer = setTimeout(() => {
          chartTimer = undefined;
          chartBatchStarted = 0;
          if (active && !raf) raf = requestAnimationFrame(redraw);
        }, Math.max(0, Math.min(220, chartBatchStarted + 750 - now)));
        return;
      }
      clearTimeout(chartTimer);
      chartTimer = undefined;
      chartBatchStarted = 0;
      if (!raf) raf = requestAnimationFrame(redraw);
    };
    SUBS.add(sub);
    ACTIVE_READS.add(paths);
    // A native SQLite response can settle between the render that records its
    // path and this passive effect subscribing. Reconcile once after attaching
    // so a fast first read cannot leave the page on its loading fallback until
    // an unrelated request or navigation happens to redraw it.
    sub();
    const retryEntry = { paths, trigger: sub };
    ERROR_RETRY_LISTENERS.add(retryEntry);
    ensureSharedErrorRetryTimer();
    return () => {
      active = false;
      SUBS.delete(sub);
      ACTIVE_READS.delete(paths);
      SCREEN_READS.delete(paths);
      ERROR_RETRY_LISTENERS.delete(retryEntry);
      if (ERROR_RETRY_LISTENERS.size === 0 && sharedErrorRetryTimer) {
        clearInterval(sharedErrorRetryTimer);
        sharedErrorRetryTimer = null;
      }
      CACHE.trim();
      clearTimeout(chartTimer);
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('native-player-scroll-idle', onPlayerScrollIdle);
    };
  }, [batchStartupCharts]);
  const readView=<T,>(read:()=>T):T=>{
    const collected=collectApiReads(read);
    paths.current=collected.paths;
    return collected.value;
  };
  return Object.assign(readView,{revision});
}

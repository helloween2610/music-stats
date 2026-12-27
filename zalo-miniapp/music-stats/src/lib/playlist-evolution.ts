import type { Playlist, PlaylistSnapshot, PlaylistTrack } from './playlists';
import type { NativeQueueItem } from './ios-bridge';
import { API_BASE, API_TOKEN, CAN_WRITE } from '@/config';

export interface PlaylistVersionItem {
  position: number;
  sourceTrackId: string;
  occurrenceKey?: string;
  canonicalHint?: string;
  titleAtCapture: string;
  artistAtCapture: string;
  albumAtCapture?: string;
  durationS?: number;
}

export interface PlaylistVersion {
  versionId: string;
  playlistKey: string;
  parentId: string | null;
  deviceId: string;
  observedAt: number;
  sourceKind: 'snapshot' | 'edit' | 'backup';
  nameAtCapture: string;
  itemCount: number;
  orderedDigest: string;
  status: 'committed';
  schemaVersion: 1;
  items: PlaylistVersionItem[];
}

export interface PlaylistVersionDiff {
  olderVersionId: string;
  newerVersionId: string;
  added: PlaylistVersionItem[];
  removed: PlaylistVersionItem[];
  reordered: boolean;
  reorderedCount: number;
  renamed: boolean;
  oldName: string;
  newName: string;
  netDelta: number;
}

/** Compact deduplicated track metadata shared across all versions of all playlists. */
export interface CompactTrackMeta {
  t: string; // titleAtCapture
  a: string; // artistAtCapture
  al?: string; // albumAtCapture
  d?: number; // durationS
}

/** Compact on-disk version record: stores only ordered track IDs (~85-90% smaller). */
export interface CompactPlaylistVersion {
  id: string;
  pk: string;
  pid: string | null;
  dev: string;
  at: number;
  src: 'snapshot' | 'edit' | 'backup';
  name: string;
  dig: string;
  ids: string[];
}

const LEGACY_LOCAL_KEY = 'music_stats_playlist_versions_v1';
const DEVICE_ID_KEY = 'music_stats_device_id_v1';
const IDB_NAME = 'stats-playlist-evolution-v1';
const IDB_VERSION = 1;

const trackCatalog = new Map<string, CompactTrackMeta>();
const compactByPlaylist = new Map<string, CompactPlaylistVersion[]>();
const expandedCache = new Map<string, PlaylistVersion[]>();
const dirtyTracks = new Map<string, CompactTrackMeta>();
const dirtyPlaylists = new Map<string, CompactPlaylistVersion[] | null>();

const listeners = new Set<() => void>();
let idb: IDBDatabase | null = null;
let idbInit: Promise<void> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> | null = null;
let migratedLegacy = false;

function emit() {
  for (const fn of listeners) {
    try { fn(); } catch {}
  }
}

function getDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_ID_KEY);
      if (existing) return existing;
      const generated = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(DEVICE_ID_KEY, generated);
      return generated;
    }
  } catch {}
  return 'local';
}

function expandVersion(cv: CompactPlaylistVersion): PlaylistVersion {
  const occ = new Map<string, number>();
  const items: PlaylistVersionItem[] = cv.ids.map((sourceTrackId, position) => {
    const count = (occ.get(sourceTrackId) || 0) + 1;
    occ.set(sourceTrackId, count);
    const meta = trackCatalog.get(sourceTrackId);
    return {
      position,
      sourceTrackId,
      occurrenceKey: `${sourceTrackId}#${count}`,
      titleAtCapture: meta?.t || sourceTrackId,
      artistAtCapture: meta?.a || '',
      albumAtCapture: meta?.al,
      durationS: meta?.d,
    };
  });
  return {
    versionId: cv.id,
    playlistKey: cv.pk,
    parentId: cv.pid,
    deviceId: cv.dev,
    observedAt: cv.at,
    sourceKind: cv.src,
    nameAtCapture: cv.name,
    itemCount: cv.ids.length,
    orderedDigest: cv.dig,
    status: 'committed',
    schemaVersion: 1,
    items,
  };
}

function upsertTrackMeta(sourceTrackId: string, meta: CompactTrackMeta) {
  const cur = trackCatalog.get(sourceTrackId);
  if (cur && cur.t === meta.t && cur.a === meta.a && cur.al === meta.al && cur.d === meta.d) {
    return;
  }
  trackCatalog.set(sourceTrackId, meta);
  dirtyTracks.set(sourceTrackId, meta);
}

function scheduleFlush() {
  if (typeof indexedDB === 'undefined') return;
  if (!idbInit) void initPlaylistEvolutionStore();
  if (flushTimer !== undefined) return;
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    void flushPlaylistEvolutionStore();
  }, 400);
}

export async function flushPlaylistEvolutionStore(): Promise<void> {
  if (flushing) return flushing;
  if (!idb || (dirtyTracks.size === 0 && dirtyPlaylists.size === 0)) return;

  const trackBatch = new Map(dirtyTracks);
  const playlistBatch = new Map(dirtyPlaylists);
  dirtyTracks.clear();
  dirtyPlaylists.clear();

  flushing = new Promise<void>(resolve => {
    try {
      const tx = idb!.transaction(['tracks', 'playlists'], 'readwrite');
      const tStore = tx.objectStore('tracks');
      const pStore = tx.objectStore('playlists');
      for (const [id, meta] of trackBatch) {
        tStore.put({ id, ...meta });
      }
      for (const [pk, list] of playlistBatch) {
        if (list === null) pStore.delete(pk);
        else pStore.put({ pk, versions: list });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  }).finally(() => {
    flushing = null;
    if (dirtyTracks.size > 0 || dirtyPlaylists.size > 0) scheduleFlush();
  });
  return flushing;
}

function migrateLegacyLocalStorage(): boolean {
  if (migratedLegacy) return false;
  migratedLegacy = true;
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(LEGACY_LOCAL_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;

    let imported = 0;
    for (const [pk, list] of Object.entries(parsed)) {
      if (!Array.isArray(list) || compactByPlaylist.has(pk)) continue;
      const compactList: CompactPlaylistVersion[] = [];
      for (const v of list as any[]) {
        if (!v || typeof v.versionId !== 'string' || !Array.isArray(v.items)) continue;
        const ids: string[] = [];
        for (const item of v.items) {
          const sid = String(item?.sourceTrackId || '').trim();
          if (!sid) continue;
          ids.push(sid);
          upsertTrackMeta(sid, {
            t: String(item.titleAtCapture || sid).trim(),
            a: String(item.artistAtCapture || '').trim(),
            al: item.albumAtCapture ? String(item.albumAtCapture).trim() : undefined,
            d: Number(item.durationS) > 0 ? Math.round(Number(item.durationS)) : undefined,
          });
        }
        compactList.push({
          id: v.versionId,
          pk,
          pid: v.parentId ?? null,
          dev: String(v.deviceId || 'local'),
          at: Number(v.observedAt) || Date.now(),
          src: v.sourceKind === 'edit' || v.sourceKind === 'backup' ? v.sourceKind : 'snapshot',
          name: String(v.nameAtCapture || 'Playlist'),
          dig: String(v.orderedDigest || computeOrderedDigest(ids.map(sourceTrackId => ({ sourceTrackId })))),
          ids,
        });
      }
      if (compactList.length > 0) {
        compactByPlaylist.set(pk, compactList);
        dirtyPlaylists.set(pk, compactList);
        expandedCache.delete(pk);
        imported++;
      }
    }
    // Remove legacy localStorage blob once migrated into IndexedDB memory/queue
    localStorage.removeItem(LEGACY_LOCAL_KEY);
    return imported > 0;
  } catch {
    return false;
  }
}

export function initPlaylistEvolutionStore(): Promise<void> {
  if (idbInit) return idbInit;
  if (typeof indexedDB === 'undefined') {
    migrateLegacyLocalStorage();
    idbInit = Promise.resolve();
    return idbInit;
  }
  idbInit = (async () => {
    try {
      idb = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        const timer = setTimeout(() => reject(new Error('idb open timeout')), 5000);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('playlists')) db.createObjectStore('playlists', { keyPath: 'pk' });
        };
        req.onsuccess = () => { clearTimeout(timer); resolve(req.result); };
        req.onerror = () => { clearTimeout(timer); reject(req.error); };
        req.onblocked = () => { clearTimeout(timer); reject(new Error('idb blocked')); };
      });

      const [tRows, pRows] = await new Promise<[any[], any[]]>((resolve, reject) => {
        const tx = idb!.transaction(['tracks', 'playlists'], 'readonly');
        const tReq = tx.objectStore('tracks').getAll();
        const pReq = tx.objectStore('playlists').getAll();
        let tDone: any[] | null = null;
        let pDone: any[] | null = null;
        const finish = () => { if (tDone && pDone) resolve([tDone, pDone]); };
        tReq.onsuccess = () => { tDone = tReq.result || []; finish(); };
        pReq.onsuccess = () => { pDone = pReq.result || []; finish(); };
        tx.onerror = () => reject(tx.error);
      });

      for (const row of tRows) {
        if (row?.id && !trackCatalog.has(row.id)) {
          trackCatalog.set(row.id, { t: row.t || row.id, a: row.a || '', al: row.al, d: row.d });
        }
      }
      for (const row of pRows) {
        if (row?.pk && Array.isArray(row.versions)) {
          const inMem = compactByPlaylist.get(row.pk) || [];
          // Merge disk history before any newly captured in-memory versions
          const seen = new Set(row.versions.map((v: CompactPlaylistVersion) => v.id));
          const merged = [...row.versions, ...inMem.filter(v => !seen.has(v.id))];
          compactByPlaylist.set(row.pk, merged);
          expandedCache.delete(row.pk);
        }
      }

      migrateLegacyLocalStorage();
      await flushPlaylistEvolutionStore();
      emit();
    } catch {
      migrateLegacyLocalStorage();
    }
  })();
  return idbInit;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  void initPlaylistEvolutionStore();
  window.addEventListener('pagehide', () => void flushPlaylistEvolutionStore());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flushPlaylistEvolutionStore();
  });
}

export function subscribePlaylistVersions(listener: () => void): () => void {
  if (!idbInit && typeof indexedDB !== 'undefined') void initPlaylistEvolutionStore();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const EMPTY_VERSIONS: PlaylistVersion[] = [];

export function getPlaylistVersions(playlistKey: string): PlaylistVersion[] {
  const compact = compactByPlaylist.get(playlistKey);
  if (!compact || compact.length === 0) return EMPTY_VERSIONS;
  let expanded = expandedCache.get(playlistKey);
  if (!expanded) {
    const raw = compact.map(expandVersion);
    const deduped: PlaylistVersion[] = [];
    for (const v of raw) {
      const prev = deduped[deduped.length - 1];
      if (prev) {
        const d = diffPlaylistVersions(prev, v);
        if (d.added.length === 0 && d.removed.length === 0 && !d.reordered && !d.renamed) {
          continue;
        }
      }
      deduped.push(v);
    }
    expanded = deduped;
    expandedCache.set(playlistKey, expanded);
  }
  return expanded;
}

export function getPlaylistEvolutionStorageStats(): {
  playlists: number;
  versions: number;
  uniqueTracks: number;
  estimatedBytes: number;
} {
  let versions = 0;
  let bytes = 0;
  for (const list of compactByPlaylist.values()) {
    versions += list.length;
    bytes += JSON.stringify(list).length * 2;
  }
  bytes += JSON.stringify([...trackCatalog.entries()]).length * 2;
  return {
    playlists: compactByPlaylist.size,
    versions,
    uniqueTracks: trackCatalog.size,
    estimatedBytes: bytes,
  };
}

export function clearPlaylistVersions(playlistKey?: string): void {
  if (!playlistKey) {
    for (const pk of compactByPlaylist.keys()) dirtyPlaylists.set(pk, null);
    compactByPlaylist.clear();
    expandedCache.clear();
    trackCatalog.clear();
    dirtyTracks.clear();
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(LEGACY_LOCAL_KEY); } catch {}
    scheduleFlush();
    emit();
    return;
  }
  compactByPlaylist.delete(playlistKey);
  expandedCache.delete(playlistKey);
  dirtyPlaylists.set(playlistKey, null);
  scheduleFlush();
  emit();
}

/**
 * Deterministic FNV-1a 64-bit-ish hex digest over the exact ordered sourceTrackId sequence.
 * Independent of display titles or canonical alias changes; preserves duplicates and order.
 */
export function computeOrderedDigest(items: Array<{ sourceTrackId: string }>): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  const payload = items.map(i => i.sourceTrackId).join('\u001f');
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${items.length}:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function extractCompactIdsAndUpsertTracks(
  playlist: Pick<Playlist, 'items'>,
  tracks: Record<string, PlaylistTrack>,
): string[] {
  const ids: string[] = [];
  for (let i = 0; i < playlist.items.length; i++) {
    const rawId = String(playlist.items[i] || '').trim();
    if (!rawId) continue;
    const t = tracks[rawId];
    const sourceTrackId = String(t?.persistentId || rawId).trim();
    ids.push(sourceTrackId);
    upsertTrackMeta(sourceTrackId, {
      t: String(t?.title || rawId).trim(),
      a: String(t?.albumArtist || t?.artist || '').trim(),
      al: String(t?.album || '').trim() || undefined,
      d: Number(t?.duration) > 0 ? Math.round(Number(t?.duration)) : undefined,
    });
  }
  return ids;
}

export interface CaptureOptions {
  observedAt?: number;
  sourceKind?: 'snapshot' | 'edit' | 'backup';
  deviceId?: string;
  explicitEmptyConfirmed?: boolean;
  versionId?: string;
}

/**
 * Capture a committed version of a playlist if its ordered track sequence or name changed.
 * - Stores only ordered track IDs per version + deduplicated shared track metadata in IndexedDB.
 * - Never writes an empty snapshot unless `explicitEmptyConfirmed` is true.
 * - Allows A -> B -> A as 3 distinct valid versions (no global UNIQUE on digest).
 * - Deduplicates idempotent retries with the same `versionId`.
 */
export function capturePlaylistVersion(
  playlist: Pick<Playlist, 'id' | 'name' | 'items'>,
  tracks: Record<string, PlaylistTrack>,
  options: CaptureOptions = {},
): PlaylistVersion | null {
  const playlistKey = String(playlist.id || '').trim();
  if (!playlistKey) return null;

  const ids = extractCompactIdsAndUpsertTracks(playlist, tracks);
  if (ids.length === 0 && !options.explicitEmptyConfirmed) {
    return null;
  }

  const existing = compactByPlaylist.get(playlistKey) || [];
  if (options.versionId) {
    const dup = existing.find(v => v.id === options.versionId);
    if (dup) return expandVersion(dup);
  }

  const latest = existing.length > 0 ? existing[existing.length - 1] : null;
  const orderedDigest = computeOrderedDigest(ids.map(sourceTrackId => ({ sourceTrackId })));
  const nameAtCapture = String(playlist.name || '').trim() || 'Playlist';

  if (latest && latest.dig === orderedDigest && latest.name === nameAtCapture) {
    return null;
  }

  const now = options.observedAt ?? Date.now();
  const compact: CompactPlaylistVersion = {
    id: options.versionId || `pv_${now}_${Math.random().toString(36).slice(2, 7)}`,
    pk: playlistKey,
    pid: latest ? latest.id : null,
    dev: options.deviceId || getDeviceId(),
    at: now,
    src: options.sourceKind || 'snapshot',
    name: nameAtCapture,
    dig: orderedDigest,
    ids,
  };

  const nextList = [...existing, compact];
  compactByPlaylist.set(playlistKey, nextList);
  expandedCache.delete(playlistKey);
  dirtyPlaylists.set(playlistKey, nextList);
  scheduleFlush();
  emit();
  const expanded = expandVersion(compact);
  void pushVersionsToServer([expanded]);
  return expanded;
}

const pushedIds = new Set<string>();

async function pushVersionsToServer(versions: PlaylistVersion[]): Promise<void> {
  if (!CAN_WRITE || !API_BASE || !API_TOKEN || typeof fetch === 'undefined') return;
  const toPush = versions.filter(v => v.versionId && !pushedIds.has(v.versionId));
  if (!toPush.length) return;
  try {
    const res = await fetch(`${API_BASE}/playlist-versions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ versions: toPush }),
    });
    if (res.ok) {
      for (const v of toPush) pushedIds.add(v.versionId);
    }
  } catch {}
}

/**
 * Sync a playlist's version history with D1 so Mac and iPhone share the exact same timeline.
 * - Pulls remote committed versions from GET /playlist-versions and merges into IndexedDB.
 * - Pushes any local-only versions back to D1 (idempotent by versionId).
 */
export async function syncPlaylistVersionsWithServer(
  playlistKey: string,
  playlistName?: string,
): Promise<void> {
  if (!playlistKey || !API_BASE || !API_TOKEN || typeof fetch === 'undefined') return;
  await initPlaylistEvolutionStore();
  try {
    const qs = `playlistKey=${encodeURIComponent(playlistKey)}${playlistName ? `&nameKey=${encodeURIComponent(playlistName)}` : ''}`;
    const res = await fetch(`${API_BASE}/playlist-versions?${qs}`, {
      headers: { Authorization: `Bearer ${API_TOKEN}` },
    });
    if (!res.ok) return;
    const data = await res.json();
    const remote: PlaylistVersion[] = Array.isArray(data?.versions) ? data.versions : [];
    const localExisting = compactByPlaylist.get(playlistKey) || [];
    const remoteIdSet = new Set(remote.map(v => v.versionId));
    for (const id of remoteIdSet) pushedIds.add(id);

    // Merge remote versions into local IndexedDB store
    if (remote.length > 0) {
      const mergedById = new Map<string, CompactPlaylistVersion>();
      for (const cv of localExisting) mergedById.set(cv.id, cv);
      for (const rv of remote) {
        const ids: string[] = [];
        for (const item of rv.items || []) {
          const sid = String(item.sourceTrackId || '').trim();
          if (!sid) continue;
          ids.push(sid);
          upsertTrackMeta(sid, {
            t: String(item.titleAtCapture || sid).trim(),
            a: String(item.artistAtCapture || '').trim(),
            al: item.albumAtCapture ? String(item.albumAtCapture).trim() : undefined,
            d: Number(item.durationS) > 0 ? Math.round(Number(item.durationS)) : undefined,
          });
        }
        mergedById.set(rv.versionId, {
          id: rv.versionId,
          pk: playlistKey,
          pid: rv.parentId ?? null,
          dev: rv.deviceId || 'remote',
          at: Number(rv.observedAt) || 0,
          src: rv.sourceKind || 'snapshot',
          name: rv.nameAtCapture || 'Playlist',
          dig: rv.orderedDigest,
          ids,
        });
      }
      const sorted = [...mergedById.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
      compactByPlaylist.set(playlistKey, sorted);
      expandedCache.delete(playlistKey);
      dirtyPlaylists.set(playlistKey, sorted);
      scheduleFlush();
      emit();
    }

    // Push any local-only versions not yet on server
    const localOnly = localExisting
      .filter(cv => !remoteIdSet.has(cv.id))
      .map(expandVersion);
    if (localOnly.length > 0) {
      await pushVersionsToServer(localOnly);
    }
  } catch {}
}

/**
 * Batch-capture all non-empty playlists from a verified PlaylistSnapshot.
 * Only writes changed playlists to IndexedDB (async, non-blocking).
 */
export function captureSnapshotVersions(
  snapshot: PlaylistSnapshot | null | undefined,
  options: Omit<CaptureOptions, 'versionId'> = {},
): number {
  if (!snapshot || !Array.isArray(snapshot.playlists) || snapshot.playlists.length === 0) {
    return 0;
  }
  const deviceId = options.deviceId || getDeviceId();
  const observedAt = options.observedAt ?? (snapshot.exportedAt ? Date.parse(snapshot.exportedAt) || Date.now() : Date.now());
  const sourceKind = options.sourceKind || 'snapshot';
  let added = 0;

  for (const playlist of snapshot.playlists) {
    const playlistKey = String(playlist.id || '').trim();
    if (!playlistKey) continue;
    const ids = extractCompactIdsAndUpsertTracks(playlist, snapshot.tracks || {});
    if (ids.length === 0 && !options.explicitEmptyConfirmed) continue;

    const existing = compactByPlaylist.get(playlistKey) || [];
    const latest = existing.length > 0 ? existing[existing.length - 1] : null;
    const orderedDigest = computeOrderedDigest(ids.map(sourceTrackId => ({ sourceTrackId })));
    const nameAtCapture = String(playlist.name || '').trim() || 'Playlist';

    if (latest && latest.dig === orderedDigest && latest.name === nameAtCapture) {
      continue;
    }

    const compact: CompactPlaylistVersion = {
      id: `pv_${observedAt}_${added}_${Math.random().toString(36).slice(2, 6)}`,
      pk: playlistKey,
      pid: latest ? latest.id : null,
      dev: deviceId,
      at: observedAt,
      src: sourceKind,
      name: nameAtCapture,
      dig: orderedDigest,
      ids,
    };
    const nextList = [...existing, compact];
    compactByPlaylist.set(playlistKey, nextList);
    expandedCache.delete(playlistKey);
    dirtyPlaylists.set(playlistKey, nextList);
    added++;
  }

  if (added > 0) {
    scheduleFlush();
    emit();
  }
  return added;
}

/**
 * Longest Increasing Subsequence length in O(N log N) to detect genuine relative
 * reorder without O(N^2) matrix cost and without false positives when inserting/removing.
 */
function lisLength(seq: number[]): number {
  const tails: number[] = [];
  for (const x of seq) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (tails[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = x;
  }
  return tails.length;
}

/**
 * Diff two playlist versions accurately handling duplicates and relative order:
 * - [A,B,A,C] -> [A,C,B,D]: +D, -1 A, reordered=true (B/C swapped)
 * - [A,B,C] -> [X,A,B,C]: +X, reordered=false
 */
function itemIdentityKey(item: PlaylistVersionItem): string {
  const title = String(item.titleAtCapture || '').trim();
  const artist = String(item.artistAtCapture || '').trim();
  if (title && title !== item.sourceTrackId) {
    const norm = (s: string) => s.normalize('NFC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
    return `ta:${norm(title)}\u001f${norm(artist)}`;
  }
  return item.sourceTrackId;
}

export function diffPlaylistVersions(
  older: PlaylistVersion,
  newer: PlaylistVersion,
): PlaylistVersionDiff {
  const oldCounts = new Map<string, number>();
  const newCounts = new Map<string, number>();
  for (const item of older.items) {
    const key = itemIdentityKey(item);
    oldCounts.set(key, (oldCounts.get(key) || 0) + 1);
  }
  for (const item of newer.items) {
    const key = itemIdentityKey(item);
    newCounts.set(key, (newCounts.get(key) || 0) + 1);
  }

  const added: PlaylistVersionItem[] = [];
  const seenNew = new Map<string, number>();
  for (const item of newer.items) {
    const key = itemIdentityKey(item);
    const count = (seenNew.get(key) || 0) + 1;
    seenNew.set(key, count);
    if (count > (oldCounts.get(key) || 0)) {
      added.push(item);
    }
  }

  const removed: PlaylistVersionItem[] = [];
  const seenOld = new Map<string, number>();
  for (const item of older.items) {
    const key = itemIdentityKey(item);
    const count = (seenOld.get(key) || 0) + 1;
    seenOld.set(key, count);
    if (count > (newCounts.get(key) || 0)) {
      removed.push(item);
    }
  }

  const commonOldQueues = new Map<string, number[]>();
  const commonQuota = new Map<string, number>();
  for (const [id, oldC] of oldCounts) {
    const common = Math.min(oldC, newCounts.get(id) || 0);
    if (common > 0) commonQuota.set(id, common);
  }

  const usedOld = new Map<string, number>();
  for (let i = 0; i < older.items.length; i++) {
    const id = itemIdentityKey(older.items[i]);
    const q = commonQuota.get(id) || 0;
    const u = usedOld.get(id) || 0;
    if (u < q) {
      usedOld.set(id, u + 1);
      const arr = commonOldQueues.get(id) || [];
      arr.push(i);
      commonOldQueues.set(id, arr);
    }
  }

  const mappedPositions: number[] = [];
  const consumed = new Map<string, number>();
  for (const item of newer.items) {
    const id = itemIdentityKey(item);
    const arr = commonOldQueues.get(id);
    if (!arr) continue;
    const idx = consumed.get(id) || 0;
    if (idx < arr.length) {
      mappedPositions.push(arr[idx]);
      consumed.set(id, idx + 1);
    }
  }

  const commonTotal = mappedPositions.length;
  const lis = lisLength(mappedPositions);
  const reorderedCount = Math.max(0, commonTotal - lis);

  return {
    olderVersionId: older.versionId,
    newerVersionId: newer.versionId,
    added,
    removed,
    reordered: reorderedCount > 0,
    reorderedCount,
    renamed: older.nameAtCapture !== newer.nameAtCapture,
    oldName: older.nameAtCapture,
    newName: newer.nameAtCapture,
    netDelta: newer.itemCount - older.itemCount,
  };
}

/**
 * Find the latest confirmed version recorded on or before the end of a Vietnam day (YYYY-MM-DD).
 */
export function versionAtVietnamDate(
  versions: PlaylistVersion[],
  vnDate: string,
): { version: PlaylistVersion | null; trackingStartedAt: number | null } {
  if (!versions.length) return { version: null, trackingStartedAt: null };
  const sorted = [...versions].sort((a, b) => a.observedAt - b.observedAt);
  const trackingStartedAt = sorted[0].observedAt;
  const endOfVnDayMs = Date.parse(`${vnDate}T23:59:59.999+07:00`);
  if (!Number.isFinite(endOfVnDayMs)) {
    return { version: sorted[sorted.length - 1], trackingStartedAt };
  }
  let match: PlaylistVersion | null = null;
  for (const v of sorted) {
    if (v.observedAt <= endOfVnDayMs) match = v;
    else break;
  }
  return { version: match, trackingStartedAt };
}

export function vnMonthKey(ts: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date(ts));
  const y = parts.find(p => p.type === 'year')?.value || '2026';
  const m = parts.find(p => p.type === 'month')?.value || '01';
  return `${y}-${m}`;
}

export function groupVersionsByMonth(
  versions: PlaylistVersion[],
): Array<{ month: string; label: string; versions: PlaylistVersion[] }> {
  const desc = [...versions].sort((a, b) => b.observedAt - a.observedAt);
  const map = new Map<string, PlaylistVersion[]>();
  for (const v of desc) {
    const mk = vnMonthKey(v.observedAt);
    const list = map.get(mk) || [];
    list.push(v);
    map.set(mk, list);
  }
  return [...map.entries()].map(([month, list]) => ({
    month,
    label: `T${Number(month.slice(5, 7))}/${month.slice(2, 4)}`,
    versions: list,
  }));
}

export interface VersionReplayPlan {
  playableItems: NativeQueueItem[];
  unavailableItems: PlaylistVersionItem[];
  hasDuplicates: boolean;
}

/**
 * Build an ordered replay queue for a historical playlist version without mutating
 * Apple Music playlists. Preserves historical track order & duplicates.
 */
export function buildReplayQueueFromVersion(
  version: PlaylistVersion,
  currentTracks: Record<string, PlaylistTrack>,
  library: any[] = [],
): VersionReplayPlan {
  const byPid = new Map<string, { persistentId?: string; title: string; artist: string; album?: string; duration?: number; available: boolean }>();
  for (const [id, t] of Object.entries(currentTracks || {})) {
    const pid = String(t.persistentId || id).trim().toUpperCase();
    if (!pid) continue;
    byPid.set(pid, {
      persistentId: t.persistentId || id,
      title: t.title,
      artist: t.albumArtist || t.artist || '',
      album: t.album,
      duration: t.duration,
      available: !t.missing,
    });
  }
  for (const row of library || []) {
    const pid = String(row?.apple_pid || row?.persistentId || row?.id || '').trim().toUpperCase();
    if (!pid) continue;
    if (!byPid.has(pid)) {
      byPid.set(pid, {
        persistentId: row?.apple_pid || row?.persistentId,
        title: String(row?.title || ''),
        artist: String(row?.album_artist || row?.artist || ''),
        album: row?.album,
        duration: Number(row?.duration_s || row?.duration) || undefined,
        available: row?.in_library !== 0,
      });
    }
  }

  const playableItems: NativeQueueItem[] = [];
  const unavailableItems: PlaylistVersionItem[] = [];
  const seen = new Set<string>();
  let hasDuplicates = false;

  for (const item of version.items) {
    const key = item.sourceTrackId.toUpperCase();
    if (seen.has(key)) hasDuplicates = true;
    seen.add(key);

    const live = byPid.get(key);
    if (live && live.available) {
      playableItems.push({
        persistentId: live.persistentId || item.sourceTrackId,
        title: live.title || item.titleAtCapture,
        artist: live.artist || item.artistAtCapture,
        album: live.album || item.albumAtCapture,
        duration: live.duration || item.durationS,
      });
    } else if (byPid.size === 0 && item.sourceTrackId) {
      playableItems.push({
        persistentId: item.sourceTrackId,
        title: item.titleAtCapture,
        artist: item.artistAtCapture,
        album: item.albumAtCapture,
        duration: item.durationS,
      });
    } else {
      unavailableItems.push(item);
    }
  }

  return { playableItems, unavailableItems, hasDuplicates };
}

import {sameCachedData} from './last-good';
import {memoryCounters,registerMemoryProbe} from './memory-diagnostics';
import { BROWSER_PREVIEW, IOS_APP, MAC_APP } from '@/config';
import exportMetadata from '@/data/export-metadata.json';
import { loadNativeLibrarySnapshotInNativeApp, watchNativeLibraryChanges, NATIVE_PLAYBACK_CHANGED_EVENT } from './ios-bridge';
import { latestLastPlayed } from './last-played';

export type LocalLibraryTrack = {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  album_artist?: string;
  genre?: string;
  duration_s?: number;
  year?: number;
  releaseDate?: string;
  date_added?: string;
  last_played?: string;
  apple_plays?: number;
  apple_skips?: number;
  my_rating?: number;
  apple_pid?: string;
  persistentId?: string;
  catalog_id?: string;
  in_library: 0 | 1;
  loved?: boolean;
  disliked?: boolean;
  isCloudItem?: boolean;
  library_metadata?: string;
  statisticsPending?: boolean;
};

const STORAGE_KEY = 'music-stats:local-library:v1';
const NATIVE_LIBRARY = IOS_APP || MAC_APP;
let storage: Storage | undefined;
try { storage = window.localStorage; } catch {}

const normalize = (value: unknown) => String(value || '').normalize('NFC').trim();
const idFor = (row: any, fallback: string) => normalize(row.id || row.apple_pid || row.persistentId) || `local:${fallback}`;

function exportRows(): LocalLibraryTrack[] {
  return Object.entries(exportMetadata.items || {}).map(([key, value]: [string, any]) => {
    const [artist, album, title] = key.split('\u001f');
    const pid = normalize(value?.persistentId);
    return {
      id: idFor({ apple_pid: pid }, key), title: normalize(title), artist: normalize(artist), album: normalize(album),
      album_artist: normalize(artist), releaseDate: value?.releaseDate || undefined,
      year: value?.releaseDate ? Number(String(value.releaseDate).slice(0, 4)) || undefined : undefined,
      apple_pid: pid || undefined, persistentId: pid || undefined,
      loved: value?.loved === true, disliked: value?.disliked === true,
      library_metadata: JSON.stringify(value || {}), in_library: 1 as const,
    };
  }).filter(row => row.title && row.artist);
}

function readRows(): LocalLibraryTrack[] {
  // The bundled export is an iOS bootstrap only. Web preview/tests must keep
  // using their normal server fixtures instead of silently shadowing them.
  // macOS has its own SQLite mirror and ITLibrary identity namespace; loading
  // the bundled iPhone export there can briefly promote another device's rows
  // before the native/SQLite reads settle.
  if (!IOS_APP || BROWSER_PREVIEW) return [];
  const exported = exportRows();
  let base = exported;
  try {
    const value = JSON.parse(storage?.getItem(STORAGE_KEY) || '[]');
    if (Array.isArray(value) && value.length) base = mergeLocalLibraryVisibility(value.filter(row => row && row.id && row.title), exported);
  } catch {}
  return base;
}

function normalizeRow(row: any): LocalLibraryTrack {
  const pid = normalize(row.apple_pid || row.persistentId);
  const inLibrary = row.in_library === 0 || row.in_library === false || row.inLibrary === false ? 0 : 1;
  let storedMetadata: any = row?.metadata;
  if (!storedMetadata && row?.library_metadata) {
    try { storedMetadata = typeof row.library_metadata === 'string' ? JSON.parse(row.library_metadata) : row.library_metadata; } catch {}
  }
  const isCloudItem = typeof row?.isCloudItem === 'boolean'
    ? row.isCloudItem
    : typeof storedMetadata?.isCloudItem === 'boolean' ? storedMetadata.isCloudItem : undefined;
  return {
    ...row,
    id: idFor(row, `${row.artist || ''}\u001f${row.album || ''}\u001f${row.title || ''}`),
    title: normalize(row.title), artist: normalize(row.artist) || undefined,
    album: normalize(row.album) || undefined, album_artist: normalize(row.album_artist || row.artist) || undefined,
    apple_pid: pid || undefined, persistentId: pid || undefined, in_library: inLibrary as 0 | 1,
    isCloudItem,
    library_metadata: row.library_metadata ?? (storedMetadata ? JSON.stringify(storedMetadata) : undefined),
  };
}

/** A missing flag is unknown. Only MediaPlayer's literal true means unavailable offline. */
export function trackCloudItemState(row: any): boolean | undefined {
  if (typeof row?.isCloudItem === 'boolean') return row.isCloudItem;
  const source = row?.metadata ?? row?.library_metadata;
  if (!source) return undefined;
  try {
    const value = typeof source === 'string' ? JSON.parse(source) : source;
    return typeof value?.isCloudItem === 'boolean' ? value.isCloudItem : undefined;
  } catch { return undefined; }
}

let rows = readRows();
let nativeSnapshot: LocalLibraryTrack[] | undefined;
let revision = rows.length ? 1 : 0;
const listeners = new Set<() => void>();
let refreshInFlight: Promise<LocalLibraryTrack[]> | undefined;
let lastRefreshAt = 0;
let refreshAfterFlight=false;
const diagnostics=memoryCounters('local-library-load');
registerMemoryProbe('local-library',()=>({rows:rows.length,nativeRows:nativeSnapshot?.length||0,inFlight:refreshInFlight?1:0}));

export function getLocalLibrary(): LocalLibraryTrack[] { return rows; }
export function getNativeLibrarySnapshot(): LocalLibraryTrack[] | undefined { return nativeSnapshot; }
// `rows` can initially be the small bundled export used to bootstrap metadata.
// Only a successful `/library-local` response proves that absence means a song
// really left this device's Music library.
// `/library-local` is a positive metadata overlay, not a complete membership
// manifest: MediaPlayer can omit cloud rows whose metadata is unavailable.
// Native absence must therefore never make a song "removed". The canonical
// SQLite mirror receives explicit removals through removedApplePids/deltas.
export function localLibraryMembershipReady() { return !NATIVE_LIBRARY; }
export function subscribeLocalLibrary(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }
export function localLibraryRevision() { return revision; }

const persistentIdKey = (value: unknown) => String(value || '')
  .trim().replace(/^0x/i, '').replace(/^0+/, '').toUpperCase();

const nativeMatcherCache = new WeakMap<readonly LocalLibraryTrack[], (track: any) => LocalLibraryTrack | undefined>();

/** Last-played is device state. Only an exact persistent ID may overlay it;
 * title/album fallbacks are deliberately too weak for duplicate editions. */
export function exactNativeLibraryTrack(nativeRows: readonly LocalLibraryTrack[], track: any): LocalLibraryTrack | undefined {
  const key = persistentIdKey(track?.apple_pid || track?.persistentId || track?.persistentID || track?.applePid);
  if (!key) return undefined;
  const matches = nativeRows.filter(row => persistentIdKey(row.apple_pid || row.persistentId) === key);
  return matches.length === 1 ? matches[0] : undefined;
}

export function nativeLibraryTrackMatcher(nativeRows: readonly LocalLibraryTrack[]) {
  const cached=nativeMatcherCache.get(nativeRows);
  if(cached)return cached;
  const text = (value: unknown) => String(value || '').normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/g, ' ');
  const pidKey = (value: unknown) => String(value || '').trim().replace(/^0x/i, '').replace(/^0+/, '').toUpperCase();
  const append = (index: Map<string, LocalLibraryTrack[]>, key: string, row: LocalLibraryTrack) => {
    if (key) index.set(key, [...(index.get(key) || []), row]);
  };
  const byPid = new Map<string, LocalLibraryTrack[]>();
  const byCatalog = new Map<string, LocalLibraryTrack[]>();
  const byIdentity = new Map<string, LocalLibraryTrack[]>();
  const byTitleArtist = new Map<string, LocalLibraryTrack[]>();
  for (const row of nativeRows) {
    append(byPid, pidKey(row.apple_pid || row.persistentId), row);
    append(byCatalog, String(row.catalog_id || '').trim(), row);
    append(byIdentity, [row.artist, row.album, row.title].map(text).join('\u001f'), row);
    append(byTitleArtist, [row.artist, row.title].map(text).join('\u001f'), row);
  }
  const unique = (matches?: LocalLibraryTrack[]) => matches?.length === 1 ? matches[0] : undefined;
  const matcher=(track: any): LocalLibraryTrack | undefined => {
    const pid = pidKey(track?.apple_pid || track?.persistentId || track?.persistentID || track?.applePid);
    const catalogId = String(track?.catalog_id || track?.catalogId || track?.storeId || '').trim();
    const pidMatch = unique(byPid.get(pid));
    if (pidMatch) return pidMatch;
    const catalogMatch = unique(byCatalog.get(catalogId));
    if (catalogMatch) return catalogMatch;
    // Non-song rows must never match a placeholder native item by empty text.
    if (!text(track?.title) || !text(track?.artist || track?.albumArtist || track?.album_artist)) return undefined;
    const album = track?.originalAlbum || track?.album;
    const identityMatch = unique(byIdentity.get([track?.artist || track?.albumArtist || track?.album_artist, album, track?.title].map(text).join('\u001f')));
    if (identityMatch) return identityMatch;
    // Once a canonical row carries a PID or album identity, a title+artist
    // match from another edition is not a safe replacement. Real libraries
    // contain duplicate title/artist pairs with different persistent IDs.
    if (pid || text(album)) return undefined;
    return unique(byTitleArtist.get([track?.artist || track?.albumArtist || track?.album_artist, track?.title].map(text).join('\u001f')));
  };
  nativeMatcherCache.set(nativeRows,matcher);
  return matcher;
}

export function overlayPositiveNativePersistentId<T extends { persistentId?: string }>(
  item: T,
  native: Pick<LocalLibraryTrack, 'apple_pid' | 'persistentId'> | undefined,
): T {
  const persistentId = normalize(native?.apple_pid || native?.persistentId);
  return persistentId ? { ...item, persistentId } : item;
}

const nativeIdentity = (row: Partial<LocalLibraryTrack>) => {
  const pid = normalize(row.apple_pid || row.persistentId).replace(/^0x/i, '').replace(/^0+/, '').toUpperCase();
  if (pid) return `pid:${pid}`;
  return `row:${[row.artist, row.album, row.title].map(value => normalize(value).toLocaleLowerCase('vi').replace(/\s+/g, ' ')).join('\u001f')}`;
};

/**
 * Keep server track ids (TR...) as the statistics identity while taking live
 * library membership and Music.app metadata from the native snapshot. Native
 * only tracks are appended, but a native persistent id must never replace a
 * matched server id: ranks/history are keyed by the latter.
 */
export function reconcileLocalLibraryMetadata(
  serverRows: readonly LocalLibraryTrack[],
  nativeRows: readonly LocalLibraryTrack[],
): LocalLibraryTrack[] {
  // `/library-local` is a positive identity overlay. Explicit non-members are
  // never allowed to promote a canonical row or become library rows by being
  // appended. On macOS playlist-only/cloud items remain available from the
  // separate playlist roster; true removals arrive through canonical deltas.
  const positiveNativeRows = nativeRows.filter(row => row.in_library !== 0 && (row as any).inLibrary !== false);
  if (!positiveNativeRows.length) return serverRows.map(normalizeRow);
  const matchNative = nativeLibraryTrackMatcher(positiveNativeRows);
  const used = new Set<string>();
  const merged: LocalLibraryTrack[] = serverRows.map(source => {
    const server = normalizeRow(source);
    const native = matchNative(server);
    // A native match is authoritative positive evidence. Absence is only
    // unknown: preserve the canonical SQLite membership (including a genuine
    // explicit removal) instead of turning a partial MPMediaQuery into mass
    // `in_library=0` updates.
    if (!native) return server;
    used.add(nativeIdentity(native));
    const persistentId = normalize(native.apple_pid || native.persistentId);
    return {
      ...server,
      in_library: 1 as const,
      apple_pid: persistentId || server.apple_pid,
      persistentId: persistentId || server.persistentId,
      album: native.album || server.album,
      album_artist: native.album_artist || native.artist || server.album_artist,
      duration_s: native.duration_s || server.duration_s,
      year: native.year || server.year,
      // A matched canonical song shares one added date across devices. Music's
      // local import date can differ by years; use it only when canonical is absent.
      date_added: server.date_added || native.date_added,
      last_played: String(latestLastPlayed(server.last_played, native.last_played) || '') || undefined,
      apple_plays: native.apple_plays ?? server.apple_plays,
      apple_skips: native.apple_skips ?? server.apple_skips,
      my_rating: native.my_rating ?? server.my_rating,
      loved: typeof native.loved === 'boolean' ? native.loved : server.loved,
      disliked: typeof native.disliked === 'boolean' ? native.disliked : server.disliked,
      isCloudItem: trackCloudItemState(native) ?? trackCloudItemState(server),
      library_metadata: native.library_metadata ?? server.library_metadata,
    };
  });
  for (const source of positiveNativeRows) {
    if (used.has(nativeIdentity(source))) continue;
    merged.push({...normalizeRow(source),statisticsPending:true});
  }
  return merged;
}

export function mergeLocalLibraryVisibility(
  nativeRows: readonly LocalLibraryTrack[],
  fallbackRows: readonly LocalLibraryTrack[],
): LocalLibraryTrack[] {
  const matchFallback = nativeLibraryTrackMatcher(fallbackRows);
  return nativeRows.map(source => {
    const row = normalizeRow(source);
    const fallback = matchFallback(row);
    if (!fallback) return row;
    return {
      ...row,
      loved: typeof source.loved === 'boolean' ? source.loved : fallback.loved,
      disliked: typeof source.disliked === 'boolean' ? source.disliked : fallback.disliked,
      library_metadata: source.library_metadata ?? fallback.library_metadata,
    };
  });
}

function publish(next: LocalLibraryTrack[]) {
  if (!next.length) return rows;
  // MediaPlayer on iOS does not expose Apple Music's Suggest Less flag. Keep
  // that visibility state from the bundled/exported metadata when refreshing
  // the otherwise authoritative native library snapshot.
  const normalized = mergeLocalLibraryVisibility(next, rows.length ? rows : exportRows());
  const unchanged = nativeSnapshot && normalized.length===rows.length && normalized.every((row,index)=>{
    const previous=rows[index];
    // Missing optional fields and explicit undefined are the same native value.
    // Object key order is not a metadata change.
    const keys=new Set([...Object.keys(row),...Object.keys(previous)]);
    return [...keys].every(key=>sameCachedData((row as any)[key],(previous as any)[key]));
  });
  if (unchanged) {nativeSnapshot=rows;diagnostics.unchanged=(diagnostics.unchanged||0)+1;return rows;}
  nativeSnapshot = normalized;
  diagnostics.published=(diagnostics.published||0)+1;
  rows = normalized;
  revision += 1;
  listeners.forEach(listener => listener());
  return rows;
}

/** Screen mounts reuse the successful snapshot; they are not library changes. */
export function ensureLocalLibrary():Promise<LocalLibraryTrack[]> {
  if(nativeSnapshot){diagnostics.reused=(diagnostics.reused||0)+1;return Promise.resolve(rows);}
  return refreshLocalLibrary('bootstrap');
}

/** Observe real device changes even offline, independently of server sync. */
export function watchLocalLibraryChanges():()=>void {
  let stopped=false,remove:(()=>void)|undefined,lastRevision:string|undefined;
  void watchNativeLibraryChanges(state=>{
    if(stopped || state.revision && state.revision===lastRevision)return;
    lastRevision=state.revision;
    window.dispatchEvent(new Event('stats:music-library-changed'));
    void refreshLocalLibrary('change');
  }).then(cleanup=>{if(stopped)cleanup();else remove=cleanup;}).catch(()=>{});
  return ()=>{stopped=true;remove?.();};
}

export function refreshLocalLibrary(reason:'explicit'|'bootstrap'|'foreground'|'change'|'sync'='explicit'): Promise<LocalLibraryTrack[]> {
  if (!NATIVE_LIBRARY || (BROWSER_PREVIEW && !MAC_APP)) return Promise.resolve(rows);
  if(refreshInFlight){if(reason==='change'||reason==='sync')refreshAfterFlight=true;return refreshInFlight;}
  // The Capacitor bridge can become ready just after the WebView mounts. Retry
  // only empty/failed reads; successful snapshots are served from native cache.
  const load = async () => {
    lastRefreshAt = Date.now();
    diagnostics[reason]=(diagnostics[reason]||0)+1;
    for (const delay of [0, 500, 1500]) {
      if (delay) await new Promise(resolve => window.setTimeout(resolve, delay));
      try {
        diagnostics.requests=(diagnostics.requests||0)+1;
        const value = await loadNativeLibrarySnapshotInNativeApp();
        if (Array.isArray(value) && value.length) return publish(value);
      } catch {}
    }
    return rows;
  };
  refreshInFlight = load()
    .finally(() => {
      refreshInFlight = undefined;
      if(refreshAfterFlight){refreshAfterFlight=false;void refreshLocalLibrary('change');}
    });
  return refreshInFlight;
}

export function refreshLocalLibraryOnForeground() {
  if (Date.now() - lastRefreshAt < 2000) return;
  void refreshLocalLibrary('foreground');
}

// A play initiated inside the app should update every mounted screen
// immediately instead of waiting for the next native/server synchronization.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener(NATIVE_PLAYBACK_CHANGED_EVENT, event => {
  const detail = (event as CustomEvent<{ action?: string; persistentId?: string; playedAt?: string }>).detail;
  if (detail?.action !== 'completed') return;
  const persistentId = String(detail?.persistentId || '').trim().replace(/^0x/i, '').replace(/^0+/, '').toUpperCase();
  if (!persistentId || !detail?.playedAt) return;
  let changed = false;
  const next = rows.map(row => {
    const rowId = String(row.apple_pid || row.persistentId || row.id || '').trim().replace(/^0x/i, '').replace(/^0+/, '').toUpperCase();
    if (rowId !== persistentId) return row;
    const last_played = latestLastPlayed(row.last_played, detail.playedAt);
    if (!last_played || last_played === row.last_played) return row;
    changed = true;
    return { ...row, last_played: String(last_played) };
  });
  if (changed) publish(next);
});

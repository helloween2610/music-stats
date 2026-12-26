import {largeCacheStorage} from './large-cache';
import { albumTone, artistTone, durationTone, ratingTone, releaseTone, type Tone } from './metadata';
import { lastPlayedSeconds, latestLastPlayed } from './last-played';

export type NativePlayerSemanticTrack = {
  id?: string;
  libraryTrackId?: string;
  persistentId?: string;
  apple_pid?: string;
  title?: string;
  artist?: string;
  album?: string;
  album_artist?: string;
  img?: string;
  titleTone?: Tone;
  artistTone?: Tone;
  albumTone?: Tone;
  yearTone?: Tone;
  durationTone?: Tone;
  allTimeRank?: number;
  allTimeChange?: number;
  allTimeComparison?: string;
  lastPlayed?: string | number;
};

type SemanticSnapshot = { revision: number; tracks: NativePlayerSemanticTrack[] };
const SEMANTIC_STORAGE_KEY = 'stats:native-player-semantics:v1';

const semanticFields = [
  'id', 'libraryTrackId', 'persistentId', 'apple_pid', 'title', 'artist', 'album', 'album_artist', 'img', 'titleTone',
  'artistTone', 'albumTone', 'yearTone', 'durationTone', 'allTimeRank', 'allTimeChange', 'allTimeComparison', 'lastPlayed',
] as const;

function readStoredSemantics(): NativePlayerSemanticTrack[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(largeCacheStorage.getItem(SEMANTIC_STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter(track => track && typeof track === 'object') : [];
  } catch { return []; }
}

// These normalizers are also required while the module creates its initial
// signature from persisted semantics. Keep them above that initialization so
// a non-empty localStorage snapshot cannot hit the const temporal dead zone.
const fold = (value: unknown) => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('vi').trim();
const pidKey = (value: unknown) => String(value || '').trim().replace(/^0x/i, '').replace(/^0+/, '').toUpperCase();

let snapshot: SemanticSnapshot = { revision: 0, tracks: readStoredSemantics() };

const listeners = new Set<() => void>();
let lastImmutableTracks: NativePlayerSemanticTrack[] | undefined;
let pendingTracks: NativePlayerSemanticTrack[] | undefined;
let pendingImmutable = false;
let waitingForScrollIdle = false;
let persistTimer:number|undefined;

function scheduleSemanticPersistence() {
  if(typeof window==='undefined'||persistTimer!==undefined)return;
  // Many independent startup payloads settle in the first second. Persist the
  // latest unified LP once instead of rewriting ~2 MB for every intermediate
  // render; the in-memory snapshot and UI notification remain immediate.
  persistTimer=window.setTimeout(()=>{
    persistTimer=undefined;
    try{largeCacheStorage.setItem(SEMANTIC_STORAGE_KEY,JSON.stringify(snapshot.tracks));}catch{}
  },750);
}

const semanticKey = (track: NativePlayerSemanticTrack) => {
  const pid = pidKey(track.persistentId || track.apple_pid);
  if (pid) return `p:${pid}`;
  const id = String(track.id || track.libraryTrackId || '').trim();
  if (id) return `i:${id}`;
  return `m:${fold(track.title)}\u001f${fold(track.artist)}\u001f${fold(track.album)}`;
};
type SemanticIndex = {
  byPid: Map<string, NativePlayerSemanticTrack>;
  byID: Map<string, NativePlayerSemanticTrack>;
  byIdentity: Map<string, NativePlayerSemanticTrack>;
  byTitleArtist: Map<string, NativePlayerSemanticTrack>;
};
const semanticIndexes = new WeakMap<NativePlayerSemanticTrack[], SemanticIndex>();

function indexSemanticTracks(tracks: NativePlayerSemanticTrack[]) {
  const cached = semanticIndexes.get(tracks);
  if (cached) return cached;
  const index: SemanticIndex = { byPid: new Map(), byID: new Map(), byIdentity: new Map(), byTitleArtist: new Map() };
  const rememberNewest = (map: Map<string, NativePlayerSemanticTrack>, key: string, track: NativePlayerSemanticTrack) => {
    const previous = map.get(key);
    if (!previous || lastPlayedSeconds(track.lastPlayed) > lastPlayedSeconds(previous.lastPlayed)) map.set(key, track);
  };
  for (const track of tracks) {
    const pid = pidKey(track.persistentId || track.apple_pid);
    const id = String(track.id || track.libraryTrackId || '');
    const titleArtist = `${fold(track.title)}\u001f${fold(track.artist)}`;
    const identity = `${titleArtist}\u001f${fold(track.album)}`;
    if (pid && !index.byPid.has(pid)) index.byPid.set(pid, track);
    if (id && !index.byID.has(id)) index.byID.set(id, track);
    rememberNewest(index.byIdentity, identity, track);
    rememberNewest(index.byTitleArtist, titleArtist, track);
  }
  semanticIndexes.set(tracks, index);
  return index;
}

const mergedSemantics = new Map(snapshot.tracks.map(track => [semanticKey(track), track]));

export function publishNativePlayerSemanticTracks(value?: NativePlayerSemanticTrack[], immutable = false) {
  if (!value?.length) return;
  if (typeof document !== 'undefined' && document.querySelector('body[data-app-scrolling="true"],.native-player-scroll[data-scrolling="true"]')) {
    pendingTracks = value;
    pendingImmutable = immutable;
    if (!waitingForScrollIdle) {
      waitingForScrollIdle = true;
      window.addEventListener('native-player-scroll-idle', () => {
        waitingForScrollIdle = false;
        const next = pendingTracks;
        pendingTracks = undefined;
        publishNativePlayerSemanticTracks(next, pendingImmutable);
      }, { once: true });
    }
    return;
  }
  if (immutable && lastImmutableTracks === value) return;
  lastImmutableTracks = immutable ? value : undefined;
  // A page usually publishes only its own rows. Keep semantics learned on earlier
  // pages so Queue/Now Playing does not fall back to an older native LP after
  // leaving an Album or Artist screen.
  let changed = false;
  for (const source of value) {
    const key = semanticKey(source);
    const previous = mergedSemantics.get(key);
    let next: NativePlayerSemanticTrack | undefined;
    for (const field of semanticFields) {
      const incoming = source[field];
      if (incoming === undefined || incoming === previous?.[field]) continue;
      const resolved = field === 'lastPlayed'
        ? latestLastPlayed(previous?.lastPlayed, source.lastPlayed)
        : incoming;
      if (resolved === previous?.[field]) continue;
      next ??= {...previous};
      Object.assign(next, {[field]: resolved});
    }
    if (next || !previous) {
      mergedSemantics.set(key, next || {});
      changed = true;
    }
  }
  if (!changed) return;
  snapshot = { revision: snapshot.revision + 1, tracks: [...mergedSemantics.values()] };
  scheduleSemanticPersistence();
  listeners.forEach(listener => listener());
}

export function nativePlayerSemanticSnapshot() { return snapshot; }
export function subscribeNativePlayerSemantics(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }

export function findNativePlayerSemanticTrack(target: {
  persistentID?: string; trackID?: string; title?: string; subtitle?: string; album?: string;
}, tracks: NativePlayerSemanticTrack[]) {
  const index = indexSemanticTracks(tracks);
  const pid = pidKey(target.persistentID);
  const byPid = pid ? index.byPid.get(pid) : undefined;
  const trackID = String(target.trackID || '');
  const byID = trackID ? index.byID.get(trackID) : undefined;
  const title = fold(target.title), artist = fold(target.subtitle), album = fold(target.album);
  const titleArtist = `${title}\u001f${artist}`;
  const byIdentity = album ? index.byIdentity.get(`${titleArtist}\u001f${album}`) : undefined;
  const byTitleArtist = index.byTitleArtist.get(titleArtist);
  // Music.app can expose a different persistent ID or a decorated album title
  // for the same library song. Keep exact-match tones/ranks, but enrich its LP
  // with the newest value across all matching identities.
  const selected = byPid || byID || byIdentity || byTitleArtist;
  if (!selected) return undefined;
  const lastPlayed = latestLastPlayed(byPid?.lastPlayed, byID?.lastPlayed, byIdentity?.lastPlayed, byTitleArtist?.lastPlayed);
  return lastPlayed === selected.lastPlayed ? selected : { ...selected, lastPlayed };
}

export function nativePlayerTones(now: {
  year?: string; duration?: number; inLibrary?: boolean;
}, detail?: any, semantic?: NativePlayerSemanticTrack) {
  const minutes = Number(detail?.allTime?.minutes) || 0;
  const year = Number(now.year || detail?.track?.year) || 0;
  const duration = Number(now.duration || detail?.track?.duration_s) || 0;
  const autoStars = Number(detail?.track?.auto_stars) || 0;
  return {
    song: now.inLibrary === false ? 'outside-library' as Tone : semantic?.titleTone || ratingTone(autoStars * 20),
    artist: semantic?.artistTone || artistTone(0),
    album: semantic?.albumTone || albumTone(0),
    year: semantic?.yearTone || releaseTone(year),
    duration: semantic?.durationTone || durationTone(duration, minutes / 60),
  };
}

export function nativeMiniQueuePosition(total: number, currentIndex: number) {
  if (total <= 0) return null;
  return { current: Math.min(total, Math.max(1, currentIndex + 1)), total };
}

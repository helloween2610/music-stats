import type { Playlist, PlaylistSnapshot, PlaylistTrack } from './playlists';

export type PlaylistOverlapScope = 'all' | 'folder';

export type ResolvedTrackIdentity = {
  key: string;
  trackId?: string;
  verified: boolean;
};

export type OverlapTrackEntry = {
  key: string;
  itemId: string;
  trackId?: string;
  title: string;
  artist: string;
  album?: string;
  verified: boolean;
};

export type PlaylistOverlapMatch = {
  playlist: Playlist;
  distinctCount: number;
  commonCount: number;
  unionCount: number;
  /** Percentage 0..100, or null when unionCount === 0 (N/A). */
  jaccardPct: number | null;
  /** Containment A -> B percentage 0..100 (|A ∩ B| / |A|), or null when |A| === 0. */
  containmentPct: number | null;
  onlyHereCount: number;
  onlyThereCount: number;
};

export type PlaylistOverlapPairDetail = {
  common: OverlapTrackEntry[];
  onlyHere: OverlapTrackEntry[];
  onlyThere: OverlapTrackEntry[];
};

export type PlaylistOverlapSummary = {
  playlistId: string;
  scope: PlaylistOverlapScope;
  eligiblePlaylistCount: number;
  overlappingPlaylistCount: number;
  distinctTrackCount: number;
  sharedTrackCount: number;
  uniqueTracks: OverlapTrackEntry[];
  unverifiedTrackCount: number;
  topMatches: PlaylistOverlapMatch[];
  getPairDetail: (otherPlaylistId: string) => PlaylistOverlapPairDetail;
};

export type PlaylistOverlapOptions = {
  scope?: PlaylistOverlapScope;
  limit?: number;
  eligible?: (playlist: Playlist) => boolean;
  excludeTrack?: (track: PlaylistTrack) => boolean;
  resolveIdentity?: (track: PlaylistTrack | undefined, itemId: string) => ResolvedTrackIdentity;
};

const normalizePid = (id: unknown) => {
  const raw = String(id || '').trim();
  if (!raw) return '';
  try { return (/^\d+$/.test(raw) ? BigInt(raw).toString(16) : raw).toUpperCase(); }
  catch { return raw.toUpperCase(); }
};

const defaultResolveIdentity = (track: PlaylistTrack | undefined, itemId: string): ResolvedTrackIdentity => {
  const pid = normalizePid(track?.persistentId);
  if (pid) return { key: `pid:${pid}`, verified: false };
  return { key: `raw:${itemId}`, verified: false };
};

const normalizeFolder = (folder: string | undefined) =>
  String(folder || '').normalize('NFC').trim().toLocaleLowerCase('vi');

function extractDistinctTracks(
  playlist: Playlist,
  tracks: Record<string, PlaylistTrack>,
  resolveIdentity: (track: PlaylistTrack | undefined, itemId: string) => ResolvedTrackIdentity,
  excludeTrack?: (track: PlaylistTrack) => boolean,
): Map<string, OverlapTrackEntry> {
  const map = new Map<string, OverlapTrackEntry>();
  for (const itemId of playlist.items || []) {
    const track = tracks[itemId];
    if (track && excludeTrack?.(track)) continue;
    const resolved = resolveIdentity(track, itemId);
    if (!resolved.key || map.has(resolved.key)) continue;
    map.set(resolved.key, {
      key: resolved.key,
      itemId,
      trackId: resolved.trackId,
      title: String(track?.title || '').trim() || itemId,
      artist: String(track?.artist || track?.albumArtist || '').trim(),
      album: track?.album ? String(track.album).trim() : undefined,
      verified: resolved.verified,
    });
  }
  return map;
}

export function computePlaylistOverlap(
  current: Playlist,
  data: PlaylistSnapshot,
  options: PlaylistOverlapOptions = {},
): PlaylistOverlapSummary {
  const scope: PlaylistOverlapScope = options.scope || 'all';
  const limit = Math.max(1, options.limit ?? 5);
  const resolveIdentity = options.resolveIdentity || defaultResolveIdentity;
  const excludeTrack = options.excludeTrack;
  const tracks = data.tracks || {};

  const currentMap = extractDistinctTracks(current, tracks, resolveIdentity, excludeTrack);
  const currentKeys = new Set(currentMap.keys());
  const currentFolder = normalizeFolder(current.folder);

  let unverifiedTrackCount = 0;
  for (const entry of currentMap.values()) {
    if (!entry.verified) unverifiedTrackCount++;
  }

  const eligibleOthers: Playlist[] = [];
  const seenPlaylistIds = new Set<string>([current.id]);
  for (const candidate of data.playlists || []) {
    if (!candidate || seenPlaylistIds.has(candidate.id)) continue;
    if (options.eligible && !options.eligible(candidate)) continue;
    if (scope === 'folder' && normalizeFolder(candidate.folder) !== currentFolder) continue;
    seenPlaylistIds.add(candidate.id);
    eligibleOthers.push(candidate);
  }

  const sharedKeysAcrossScope = new Set<string>();
  const matches: PlaylistOverlapMatch[] = [];
  const otherById = new Map<string, Playlist>();

  for (const other of eligibleOthers) {
    otherById.set(other.id, other);
    // Fast distinct scan of candidate without allocating full entry objects unless needed for pair detail.
    const otherKeys = new Set<string>();
    let commonCount = 0;
    for (const itemId of other.items || []) {
      const track = tracks[itemId];
      if (track && excludeTrack?.(track)) continue;
      const { key } = resolveIdentity(track, itemId);
      if (!key || otherKeys.has(key)) continue;
      otherKeys.add(key);
      if (currentKeys.has(key)) {
        commonCount++;
        sharedKeysAcrossScope.add(key);
      }
    }
    if (commonCount <= 0) continue;
    const distinctCount = otherKeys.size;
    const unionCount = currentKeys.size + distinctCount - commonCount;
    const jaccardPct = unionCount > 0 ? (commonCount / unionCount) * 100 : null;
    const containmentPct = currentKeys.size > 0 ? (commonCount / currentKeys.size) * 100 : null;
    matches.push({
      playlist: other,
      distinctCount,
      commonCount,
      unionCount,
      jaccardPct,
      containmentPct,
      onlyHereCount: currentKeys.size - commonCount,
      onlyThereCount: distinctCount - commonCount,
    });
  }

  matches.sort((a, b) => {
    if (b.commonCount !== a.commonCount) return b.commonCount - a.commonCount;
    const ja = a.jaccardPct ?? -1;
    const jb = b.jaccardPct ?? -1;
    if (jb !== ja) return jb - ja;
    return a.playlist.id.localeCompare(b.playlist.id);
  });

  const uniqueTracks: OverlapTrackEntry[] = [];
  for (const entry of currentMap.values()) {
    if (!sharedKeysAcrossScope.has(entry.key)) uniqueTracks.push(entry);
  }

  const pairDetailCache = new Map<string, PlaylistOverlapPairDetail>();
  const getPairDetail = (otherPlaylistId: string): PlaylistOverlapPairDetail => {
    const cached = pairDetailCache.get(otherPlaylistId);
    if (cached) return cached;
    const other = otherById.get(otherPlaylistId);
    if (!other) return { common: [], onlyHere: [...currentMap.values()], onlyThere: [] };
    const otherMap = extractDistinctTracks(other, tracks, resolveIdentity, excludeTrack);
    const common: OverlapTrackEntry[] = [];
    const onlyHere: OverlapTrackEntry[] = [];
    const onlyThere: OverlapTrackEntry[] = [];
    for (const entry of currentMap.values()) {
      if (otherMap.has(entry.key)) common.push(entry);
      else onlyHere.push(entry);
    }
    for (const entry of otherMap.values()) {
      if (!currentMap.has(entry.key)) onlyThere.push(entry);
    }
    const detail = { common, onlyHere, onlyThere };
    pairDetailCache.set(otherPlaylistId, detail);
    return detail;
  };

  return {
    playlistId: current.id,
    scope,
    eligiblePlaylistCount: eligibleOthers.length,
    overlappingPlaylistCount: matches.length,
    distinctTrackCount: currentMap.size,
    sharedTrackCount: sharedKeysAcrossScope.size,
    uniqueTracks,
    unverifiedTrackCount,
    topMatches: matches.slice(0, limit),
    getPairDetail,
  };
}

// Small bounded LRU cache keyed by playlist + scope + roster/library revision.
const OVERLAP_CACHE_MAX = 16;
const overlapCache = new Map<string, PlaylistOverlapSummary>();

export function getCachedPlaylistOverlap(
  cacheKey: string,
  compute: () => PlaylistOverlapSummary,
): PlaylistOverlapSummary {
  const hit = overlapCache.get(cacheKey);
  if (hit) {
    overlapCache.delete(cacheKey);
    overlapCache.set(cacheKey, hit);
    return hit;
  }
  const value = compute();
  overlapCache.set(cacheKey, value);
  if (overlapCache.size > OVERLAP_CACHE_MAX) {
    const oldest = overlapCache.keys().next().value;
    if (oldest !== undefined) overlapCache.delete(oldest);
  }
  return value;
}

export function clearPlaylistOverlapCache() {
  overlapCache.clear();
}

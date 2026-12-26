export interface SecondListenTrackInput {
  id: string;
  canonicalId?: string;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  durationSeconds?: number | null;
  dateAddedMs?: number | null;
  lastPlayedMs?: number | null;
  inLibrary?: boolean;
  disliked?: boolean;
  archived?: boolean;
  noRating?: boolean;
  stopRating?: boolean;
  /** Baseline plays prior to live tracking (e.g. plays_to_12_2024). */
  baselinePlays?: number | null;
  /** Canonical logged plays since baseline. Null/undefined if unknown. */
  loggedCanonicalPlays?: number | null;
  /** Total canonical lifetime plays when already summed (baseline + logged). */
  totalCanonicalPlays?: number | null;
  /** Confirmed completed non-sleep/non-read plays count. Null if unknown. */
  nonSleepCompletedPlays?: number | null;
  /** Confirmed sleep/read-only play count. */
  sleepOrReadPlays?: number | null;
  /** Confirmed intentional start count. Null if intent coverage unknown. */
  intentionalStartCount?: number | null;
  /** True if track is currently playing or already in active queue. */
  inActiveQueue?: boolean;
  albumFavorite?: boolean;
  artistHours90d?: number | null;
}

export interface SecondListenConfig {
  maxAgeDays: number;
  minPlays: number;
  maxPlays: number;
  minHoursSinceLastPlay: number;
  maxPerAlbumOrArtistInQueue: number;
}

export const DEFAULT_SECOND_LISTEN_CONFIG: SecondListenConfig = {
  maxAgeDays: 180,
  minPlays: 1,
  maxPlays: 3,
  minHoursSinceLastPlay: 48,
  maxPerAlbumOrArtistInQueue: 2,
};

export interface SecondListenCandidate {
  id: string;
  canonicalId: string;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  durationSeconds: number;
  dateAddedMs: number;
  lastPlayedMs: number;
  ageDays: number;
  daysSinceLastPlay: number;
  lifetimePlays: number;
  albumFavorite: boolean;
  score: number;
  reason: string;
  intentKnown: boolean;
}

export interface SecondListenResult {
  candidates: SecondListenCandidate[];
  totalEligible: number;
}

function hashSeed(input: string, seed: number): number {
  let h = (2166136261 ^ seed) >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 0xffffffff;
}

function resolveLifetimePlays(track: SecondListenTrackInput): number | null {
  if (Number.isFinite(track.totalCanonicalPlays) && track.totalCanonicalPlays != null && track.totalCanonicalPlays >= 0) {
    // Guard: if baseline is also explicitly provided and exceeds totalCanonicalPlays, respect baseline+logged.
    const base = Number.isFinite(track.baselinePlays) && track.baselinePlays != null ? Math.max(0, Number(track.baselinePlays)) : 0;
    const logged = Number.isFinite(track.loggedCanonicalPlays) && track.loggedCanonicalPlays != null ? Math.max(0, Number(track.loggedCanonicalPlays)) : 0;
    if (base > 0 && Number(track.totalCanonicalPlays) < base) return base + logged;
    return Math.round(Number(track.totalCanonicalPlays));
  }
  if (track.loggedCanonicalPlays == null || !Number.isFinite(track.loggedCanonicalPlays)) return null;
  if (track.baselinePlays === undefined) return null; // Missing baseline coverage: do not assume 0 baseline
  const base = track.baselinePlays == null ? 0 : Math.max(0, Number(track.baselinePlays));
  return Math.round(base + Math.max(0, Number(track.loggedCanonicalPlays)));
}

function buildReason(candidate: {
  lifetimePlays: number;
  albumFavorite: boolean;
  ageDays: number;
  intentKnown: boolean;
}): string {
  const parts: string[] = [`Đã nghe ${candidate.lifetimePlays} lần`];
  if (candidate.albumFavorite) {
    parts.push('Album yêu thích');
  } else if (candidate.ageDays <= 30) {
    parts.push(`Mới thêm ${Math.max(1, Math.round(candidate.ageDays))} ngày`);
  } else if (!candidate.intentKnown) {
    parts.push('Chưa ghi nhận chủ động nghe lại');
  } else {
    parts.push('Chưa chủ động nghe lại');
  }
  return parts.join(' · ');
}

export function computeSecondListenCandidates(
  tracks: SecondListenTrackInput[],
  options: {
    nowMs?: number;
    seed?: number;
    config?: Partial<SecondListenConfig>;
  } = {},
): SecondListenResult {
  const cfg: SecondListenConfig = { ...DEFAULT_SECOND_LISTEN_CONFIG, ...(options.config || {}) };
  const nowMs = options.nowMs ?? Date.now();
  const seed = options.seed ?? 0;
  const seenCanonical = new Set<string>();

  type Prelim = {
    track: SecondListenTrackInput;
    canonicalId: string;
    lifetimePlays: number;
    ageDays: number;
    daysSinceLastPlay: number;
    intentKnown: boolean;
    artistKey: string;
  };

  const eligible: Prelim[] = [];
  for (const track of tracks || []) {
    if (!track?.id) continue;
    if (track.inLibrary === false) continue;
    if (track.disliked || track.archived) continue;
    if (track.noRating) continue; // Default MVP excludes No rating; Stop rating remains eligible
    if (track.inActiveQueue) continue;

    // Require valid date_added within maxAgeDays
    if (track.dateAddedMs == null || !Number.isFinite(track.dateAddedMs) || track.dateAddedMs <= 0) continue;
    const ageDays = (nowMs - track.dateAddedMs) / 86400000;
    if (ageDays < 0 || ageDays > cfg.maxAgeDays) continue;

    // Require valid lastPlayed >= minHoursSinceLastPlay ago
    if (track.lastPlayedMs == null || !Number.isFinite(track.lastPlayedMs) || track.lastPlayedMs <= 0) continue;
    const hoursSinceLastPlay = (nowMs - track.lastPlayedMs) / 3600000;
    if (hoursSinceLastPlay < cfg.minHoursSinceLastPlay) continue;

    // Reliable canonical lifetime plays 1..3 (including baseline)
    const lifetimePlays = resolveLifetimePlays(track);
    if (lifetimePlays == null || lifetimePlays < cfg.minPlays || lifetimePlays > cfg.maxPlays) continue;

    // Require at least 1 proven non-sleep/read completed play
    if (track.nonSleepCompletedPlays != null && Number.isFinite(track.nonSleepCompletedPlays)) {
      if (track.nonSleepCompletedPlays < 1) continue;
    } else if (track.sleepOrReadPlays != null && track.sleepOrReadPlays >= lifetimePlays) {
      continue;
    } else {
      // Unknown completion evidence: strict MVP excludes unproven completions
      continue;
    }

    // Exclude tracks that already have confirmed intentional replay (2+ intentional starts)
    const intentKnown = track.intentionalStartCount != null && Number.isFinite(track.intentionalStartCount);
    if (intentKnown && Number(track.intentionalStartCount) >= 2) continue;

    // Dedupe by canonicalId
    const canonicalId = (track.canonicalId || track.id).trim();
    if (seenCanonical.has(canonicalId)) continue;
    seenCanonical.add(canonicalId);

    eligible.push({
      track,
      canonicalId,
      lifetimePlays,
      ageDays,
      daysSinceLastPlay: hoursSinceLastPlay / 24,
      intentKnown,
      artistKey: (track.artist || '').trim().toLocaleLowerCase(),
    });
  }

  // Compute percentile artist affinity across candidate artists with known hours
  const artistHoursValues = new Map<string, number>();
  for (const item of eligible) {
    if (item.artistKey && item.track.artistHours90d != null && Number.isFinite(item.track.artistHours90d)) {
      const prev = artistHoursValues.get(item.artistKey);
      const val = Math.max(0, Number(item.track.artistHours90d));
      if (prev === undefined || val > prev) artistHoursValues.set(item.artistKey, val);
    }
  }
  const sortedArtistHours = [...artistHoursValues.values()].sort((a, b) => a - b);
  const artistPercentile = (artistKey: string): number => {
    const val = artistHoursValues.get(artistKey);
    if (val === undefined || sortedArtistHours.length === 0) return 0.5;
    if (sortedArtistHours.length === 1) return val > 0 ? 1 : 0.5;
    let below = 0;
    for (const v of sortedArtistHours) if (v < val) below++;
    return below / (sortedArtistHours.length - 1);
  };

  const candidates: SecondListenCandidate[] = eligible.map(({ track, canonicalId, lifetimePlays, ageDays, daysSinceLastPlay, intentKnown, artistKey }) => {
    const earlyStage = lifetimePlays === 1 ? 1 : lifetimePlays === 2 ? 0.65 : 0.35;
    const albumAffinity = track.albumFavorite ? 1 : 0;
    const artistAffinity = artistPercentile(artistKey);
    const freshness = Math.max(0, Math.min(1, 1 - ageDays / cfg.maxAgeDays));
    const gap = Math.max(0, Math.min(1, daysSinceLastPlay / 30));
    const baseScore = 0.30 * earlyStage + 0.25 * albumAffinity + 0.15 * artistAffinity + 0.15 * freshness + 0.15 * gap;
    // Small seeded jitter when user clicks Refresh (seed > 0) so ordering varies among similarly-scored tracks without ruining priority
    const jitter = seed > 0 ? (hashSeed(canonicalId, seed) - 0.5) * 0.14 : 0;
    const score = Math.max(0, Math.min(1, baseScore + jitter));
    return {
      id: track.id,
      canonicalId,
      title: track.title,
      artist: track.artist,
      album: track.album,
      persistentId: track.persistentId,
      durationSeconds: Number.isFinite(track.durationSeconds) && Number(track.durationSeconds) > 0 ? Number(track.durationSeconds) : 0,
      dateAddedMs: track.dateAddedMs!,
      lastPlayedMs: track.lastPlayedMs!,
      ageDays,
      daysSinceLastPlay,
      lifetimePlays,
      albumFavorite: !!track.albumFavorite,
      score,
      reason: buildReason({ lifetimePlays, albumFavorite: !!track.albumFavorite, ageDays, intentKnown }),
      intentKnown,
    };
  });

  candidates.sort((a, b) =>
    b.score - a.score
    || hashSeed(a.canonicalId, seed) - hashSeed(b.canonicalId, seed)
    || a.canonicalId.localeCompare(b.canonicalId),
  );

  return { candidates, totalEligible: candidates.length };
}

/**
 * Build a playable queue from ranked Second Listen candidates.
 * - Soft constraint: max 2 tracks per album and per artist (relaxed if pool is small).
 * - When `minutes` is provided, fits whole tracks within the cap (always includes at least 1 if available).
 */
export function buildSecondListenQueue(
  candidates: SecondListenCandidate[],
  options: {
    count?: number;
    minutes?: number;
    maxPerAlbumOrArtist?: number;
  } = {},
): SecondListenCandidate[] {
  if (!candidates.length) return [];
  const targetCount = Math.max(1, options.count ?? 5);
  const maxPerGroup = Math.max(1, options.maxPerAlbumOrArtist ?? DEFAULT_SECOND_LISTEN_CONFIG.maxPerAlbumOrArtistInQueue);
  const capSeconds = options.minutes && options.minutes > 0 ? options.minutes * 60 : null;

  const picked: SecondListenCandidate[] = [];
  const pickedIds = new Set<string>();
  const albumCounts = new Map<string, number>();
  const artistCounts = new Map<string, number>();
  let totalSeconds = 0;

  const tryPick = (enforceDiversity: boolean) => {
    for (const c of candidates) {
      if (pickedIds.has(c.canonicalId)) continue;
      if (!capSeconds && picked.length >= targetCount) break;
      const artistKey = (c.artist || '').trim().toLocaleLowerCase();
      const albumKey = c.album ? `${artistKey}\u001f${c.album.trim().toLocaleLowerCase()}` : '';
      if (enforceDiversity) {
        if (artistKey && (artistCounts.get(artistKey) || 0) >= maxPerGroup) continue;
        if (albumKey && (albumCounts.get(albumKey) || 0) >= maxPerGroup) continue;
      }
      if (capSeconds !== null) {
        const dur = c.durationSeconds > 0 ? c.durationSeconds : 240;
        if (picked.length > 0 && totalSeconds + dur > capSeconds) continue;
        totalSeconds += dur;
      }
      picked.push(c);
      pickedIds.add(c.canonicalId);
      if (artistKey) artistCounts.set(artistKey, (artistCounts.get(artistKey) || 0) + 1);
      if (albumKey) albumCounts.set(albumKey, (albumCounts.get(albumKey) || 0) + 1);
    }
  };

  tryPick(true);
  // Relax soft diversity constraint if pool was too small to fill targetCount (when not time-capped)
  if (!capSeconds && picked.length < targetCount) {
    tryPick(false);
  }
  return picked;
}

const MAX_CACHE = 16;
const cache = new Map<string, SecondListenResult>();

export function getCachedSecondListen(key: string, compute: () => SecondListenResult): SecondListenResult {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const value = compute();
  cache.set(key, value);
  if (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return value;
}

export function clearSecondListenCache() {
  cache.clear();
}

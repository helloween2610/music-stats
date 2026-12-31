import type { NativeQueueItem } from './ios-bridge';

import { selectExactFitDuration } from './exact-fit-duration';

export type ShuffleStrategy = 'classic' | 'smart';
export type EnergyArcMode = 'off' | 'arc' | 'buildUp' | 'windDown';

export interface ShufflePreferences {
  strategy: ShuffleStrategy;
  groupByGrouping: boolean;
  energyArc: EnergyArcMode;
}

export interface SmartShuffleCandidate {
  id: string;
  canonicalId: string;
  persistentId?: string;
  storeId?: string;
  title: string;
  artist: string;
  album?: string;
  grouping?: string | null;
  disc?: number | null;
  trackNumber?: number | null;
  durationSeconds?: number | null;
  /** Epoch seconds of last known play; null = unknown; 0 = verified never played. */
  lastPlayedAt?: number | null;
  verifiedNeverPlayed?: boolean;
  /** Reliable 1..5 autoStars rating; null/undefined = unknown / no_rating. */
  autoStars?: number | null;
  noRating?: boolean;
  /** Confirmed intentional starts in last 90 days; null/undefined = missing coverage. */
  intentionalStarts90d?: number | null;
  /** Reliable plays in last 7 days; null/undefined = unknown. */
  plays7d?: number | null;
  /** Active eligible streak days; null/undefined = unknown. */
  activeStreakDays?: number | null;
  /** Preserves original roster/playlist index for deterministic group ordering. */
  rosterIndex?: number;
  /** Optional normalized average RMS energy [0..1] from NASWaveformStore. */
  energy?: number | null;
  /** Original payload passed through to caller. */
  item?: NativeQueueItem;
}

export interface SmartShuffleOptions {
  strategy?: ShuffleStrategy;
  groupByGrouping?: boolean;
  energyArc?: EnergyArcMode;
  /** Optional index in candidates to pin first (e.g. Play From Here). */
  fixedFirstIndex?: number | null;
  /** Optional custom RNG returning U in [0, 1). Defaults to Math.random. */
  rng?: () => number;
  /** Reference timestamp in epoch seconds (defaults to Date.now() / 1000). */
  nowSeconds?: number;
  /** Soft artist spacing lookahead window (default 8). */
  artistSpacingWindow?: number;
  /** Optional cap on maximum tracks (e.g. Sleep 3 or 5). */
  maxTracks?: number;
  /** Optional whole-song minute cap (e.g. Work 45m or Play Options minutes). */
  maxMinutes?: number;
}

export interface SmartShuffleScoreBreakdown {
  recency: number;
  rating: number;
  intent: number;
  freshness: number;
  streak: number;
  score: number;
  weight: number;
}

export interface SmartShuffleUnit {
  unitKey: string;
  groupingKey: string | null;
  artistKey: string;
  members: SmartShuffleCandidate[];
  weight: number;
}

const STORAGE_KEY = 'music_stats_shuffle_preferences_v1';
const DEFAULT_PREFERENCES: ShufflePreferences = {
  strategy: 'classic',
  groupByGrouping: true,
  energyArc: 'off',
};

let cachedPrefs: ShufflePreferences | null = null;
const listeners = new Set<() => void>();

function normalizeEnergyArc(v: unknown): EnergyArcMode {
  return v === 'arc' || v === 'buildUp' || v === 'windDown' ? v : 'off';
}

export function readShufflePreferences(): ShufflePreferences {
  if (cachedPrefs) return cachedPrefs;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        cachedPrefs = {
          strategy: parsed?.strategy === 'smart' ? 'smart' : 'classic',
          groupByGrouping: typeof parsed?.groupByGrouping === 'boolean' ? parsed.groupByGrouping : true,
          energyArc: normalizeEnergyArc(parsed?.energyArc),
        };
        return cachedPrefs;
      }
    }
  } catch {}
  cachedPrefs = { ...DEFAULT_PREFERENCES };
  return cachedPrefs;
}

export function updateShufflePreferences(patch: Partial<ShufflePreferences>): ShufflePreferences {
  const prev = readShufflePreferences();
  const next: ShufflePreferences = {
    strategy: patch.strategy === 'smart' ? 'smart' : patch.strategy === 'classic' ? 'classic' : prev.strategy,
    groupByGrouping: typeof patch.groupByGrouping === 'boolean' ? patch.groupByGrouping : prev.groupByGrouping,
    energyArc: patch.energyArc !== undefined ? normalizeEnergyArc(patch.energyArc) : prev.energyArc,
  };
  cachedPrefs = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {}
  for (const fn of listeners) {
    try { fn(); } catch {}
  }
  return next;
}

export function subscribeShufflePreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Extract trimmed non-empty Apple Music Grouping string from a track/library record. */
export function extractTrackGrouping(track: any): string | null {
  if (!track) return null;
  const direct = typeof track.grouping === 'string' ? track.grouping.trim() : '';
  if (direct) return direct;
  const metaRaw = track.library_metadata ?? track.metadata;
  if (typeof metaRaw === 'string' && metaRaw.includes('grouping')) {
    try {
      const parsed = JSON.parse(metaRaw);
      const val = typeof parsed?.grouping === 'string' ? parsed.grouping.trim() : '';
      if (val) return val;
    } catch {}
  } else if (metaRaw && typeof metaRaw === 'object' && !Array.isArray(metaRaw)) {
    const val = typeof metaRaw.grouping === 'string' ? metaRaw.grouping.trim() : '';
    if (val) return val;
  }
  return null;
}

function normalizeKey(value: string | null | undefined): string {
  return String(value ?? '').normalize('NFC').trim().toLocaleLowerCase();
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Compute F05 Smart Shuffle score & sampling weight [1, 4].
 * Missing/unknown signals default to neutral 0.5; never excludes low-star tracks.
 */
export function scoreSmartShuffleCandidate(
  candidate: SmartShuffleCandidate,
  nowSeconds: number = Date.now() / 1000,
): SmartShuffleScoreBreakdown {
  // 1. Recency gap (0.35): min(daysSinceLastPlay / 45, 1); verified never = 1, unknown = 0.5
  let recency = 0.5;
  if (candidate.verifiedNeverPlayed) {
    recency = 1;
  } else if (typeof candidate.lastPlayedAt === 'number' && Number.isFinite(candidate.lastPlayedAt) && candidate.lastPlayedAt > 0) {
    const days = Math.max(0, (nowSeconds - candidate.lastPlayedAt) / 86400);
    recency = clamp01(days / 45);
  }

  // 2. Rating affinity (0.25): (autoStars - 1) / 4 for reliable 1..5; unknown / noRating = 0.5
  let rating = 0.5;
  if (!candidate.noRating && typeof candidate.autoStars === 'number' && Number.isFinite(candidate.autoStars) && candidate.autoStars >= 1 && candidate.autoStars <= 5) {
    rating = clamp01((candidate.autoStars - 1) / 4);
  }

  // 3. Intent (0.15): min(intentionalStarts90d / 5, 1); missing coverage = 0.5
  let intent = 0.5;
  if (typeof candidate.intentionalStarts90d === 'number' && Number.isFinite(candidate.intentionalStarts90d) && candidate.intentionalStarts90d >= 0) {
    intent = clamp01(candidate.intentionalStarts90d / 5);
  }

  // 4. Freshness (0.20): 1 - min(plays7d / 5, 1); unknown = 0.5
  let freshness = 0.5;
  if (typeof candidate.plays7d === 'number' && Number.isFinite(candidate.plays7d) && candidate.plays7d >= 0) {
    freshness = clamp01(1 - Math.min(candidate.plays7d / 5, 1));
  }

  // 5. Streak (0.05): min(activeStreakDays / 7, 1); unknown = 0.5
  let streak = 0.5;
  if (typeof candidate.activeStreakDays === 'number' && Number.isFinite(candidate.activeStreakDays) && candidate.activeStreakDays >= 0) {
    streak = clamp01(candidate.activeStreakDays / 7);
  }

  const score = clamp01(
    0.35 * recency +
    0.25 * rating +
    0.15 * intent +
    0.20 * freshness +
    0.05 * streak,
  );
  const weight = 1 + 3 * score;
  return { recency, rating, intent, freshness, streak, score, weight };
}

/**
 * Bundle candidates into shuffle units.
 * When groupByGrouping is true, tracks sharing a non-empty Apple Music Grouping tag
 * (within the same album if album is present, or same grouping tag) stay together
 * in their internal disc/trackNumber/roster order.
 */
export function buildShuffleUnits(
  candidates: SmartShuffleCandidate[],
  options: { strategy: ShuffleStrategy; groupByGrouping: boolean; nowSeconds: number },
): SmartShuffleUnit[] {
  const { strategy, groupByGrouping, nowSeconds } = options;

  if (!groupByGrouping) {
    return candidates.map((c, idx) => {
      const weight = strategy === 'smart' ? scoreSmartShuffleCandidate(c, nowSeconds).weight : 1;
      return {
        unitKey: `single:${idx}:${c.id}`,
        groupingKey: null,
        artistKey: normalizeKey(c.artist),
        members: [c],
        weight,
      };
    });
  }

  const groupMap = new Map<string, SmartShuffleCandidate[]>();
  const orderedUnits: Array<{ key: string; groupingKey: string | null; members: SmartShuffleCandidate[] }> = [];

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const g = normalizeKey(c.grouping);
    if (!g) {
      orderedUnits.push({ key: `single:${i}:${c.id}`, groupingKey: null, members: [c] });
      continue;
    }
    // Group by Grouping tag across the playlist (even across different albums, matching Apple Music Mac).
    const groupKey = `grp:${g}`;
    let bucket = groupMap.get(groupKey);
    if (!bucket) {
      bucket = [];
      groupMap.set(groupKey, bucket);
      orderedUnits.push({ key: groupKey, groupingKey: g, members: bucket });
    }
    bucket.push(c);
  }

  return orderedUnits.map(unit => {
    // Preserve internal order for multi-track groups:
    // if all members share the same album, sort by disc -> trackNumber -> rosterIndex;
    // if they span multiple albums, preserve their playlist/roster order.
    const sameAlbum = unit.members.length > 1 && new Set(unit.members.map(m => normalizeKey(m.album))).size === 1;
    const members = unit.members.length > 1
      ? [...unit.members].sort((a, b) => {
          if (sameAlbum) {
            const da = a.disc ?? 1;
            const db = b.disc ?? 1;
            if (da !== db) return da - db;
            const ta = a.trackNumber ?? Number.MAX_SAFE_INTEGER;
            const tb = b.trackNumber ?? Number.MAX_SAFE_INTEGER;
            if (ta !== tb) return ta - tb;
          }
          return (a.rosterIndex ?? 0) - (b.rosterIndex ?? 0);
        })
      : unit.members;
    const weight = strategy === 'smart'
      ? members.reduce((sum, m) => sum + scoreSmartShuffleCandidate(m, nowSeconds).weight, 0) / members.length
      : 1;
    return {
      unitKey: unit.key,
      groupingKey: unit.groupingKey,
      artistKey: normalizeKey(members[0]?.artist),
      members,
      weight,
    };
  });
}

function safeUniform(rng: () => number): number {
  const u = rng();
  if (u <= 0) return 1e-12;
  if (u >= 1) return 1 - 1e-12;
  return u;
}

/**
 * Soft artist spacing via bounded lookahead (O(n * W), W <= 10).
 * Skips automatically when all units belong to a single artist (album / solo band).
 */
function applySoftArtistSpacing(units: SmartShuffleUnit[], windowSize: number, rng: () => number): SmartShuffleUnit[] {
  if (units.length <= 2 || windowSize <= 0) return units;
  const distinctArtists = new Set<string>();
  for (const u of units) {
    if (u.artistKey) distinctArtists.add(u.artistKey);
    if (distinctArtists.size >= 2) break;
  }
  if (distinctArtists.size < 2) return units;

  const pool = [...units];
  const result: SmartShuffleUnit[] = [];
  for (let i = 0; i < pool.length; i++) {
    const prev1 = result.length >= 1 ? result[result.length - 1].artistKey : '';
    const prev2 = result.length >= 2 ? result[result.length - 2].artistKey : '';
    const current = pool[i];

    // If current clashes with last 1-2 artists, look ahead up to windowSize to prefer another artist
    // with probability 0.65 (equivalent to ~0.35x spacing factor, never hard-blocking).
    if (current.artistKey && (current.artistKey === prev1 || current.artistKey === prev2) && rng() < 0.65) {
      const limit = Math.min(pool.length, i + 1 + windowSize);
      let swapIdx = -1;
      for (let j = i + 1; j < limit; j++) {
        const candArtist = pool[j].artistKey;
        if (!candArtist || (candArtist !== prev1 && candArtist !== prev2)) {
          swapIdx = j;
          break;
        }
      }
      if (swapIdx === -1 && prev1) {
        // Fallback: at least avoid repeating immediate previous artist
        for (let j = i + 1; j < limit; j++) {
          if (pool[j].artistKey !== prev1) {
            swapIdx = j;
            break;
          }
        }
      }
      if (swapIdx !== -1) {
        const chosen = pool[swapIdx];
        pool[swapIdx] = current;
        pool[i] = chosen;
      }
    }
    result.push(pool[i]);
  }
  return result;
}

/**
 * Build a Classic or Smart shuffled queue with optional Apple Music Grouping preservation,
 * Efraimidis-Spirakis O(n log n) weighted permutation, soft artist spacing, and post-order caps.
 */
export function buildShuffledQueue(
  candidates: SmartShuffleCandidate[],
  options: SmartShuffleOptions = {},
): SmartShuffleCandidate[] {
  if (candidates.length === 0) return [];
  const strategy: ShuffleStrategy = options.strategy ?? 'smart';
  const groupByGrouping = options.groupByGrouping ?? true;
  const rng = options.rng ?? Math.random;
  const nowSeconds = options.nowSeconds ?? Date.now() / 1000;
  const artistSpacingWindow = options.artistSpacingWindow ?? 8;

  const indexed = candidates.map((c, idx) => ({ ...c, rosterIndex: c.rosterIndex ?? idx }));

  // Pin explicitly selected first track (and its remaining group members if grouped)
  let pinnedHead: SmartShuffleCandidate[] = [];
  let remaining: SmartShuffleCandidate[] = indexed;
  if (
    typeof options.fixedFirstIndex === 'number' &&
    options.fixedFirstIndex >= 0 &&
    options.fixedFirstIndex < indexed.length
  ) {
    const selected = indexed[options.fixedFirstIndex];
    const selectedGroup = groupByGrouping ? normalizeKey(selected.grouping) : '';
    const selectedAlbum = normalizeKey(selected.album);
    if (selectedGroup) {
      const sameGroup: SmartShuffleCandidate[] = [];
      const others: SmartShuffleCandidate[] = [];
      for (const c of indexed) {
        if (normalizeKey(c.grouping) === selectedGroup) {
          sameGroup.push(c);
        } else {
          others.push(c);
        }
      }
      // Keep selected first, followed by any subsequent tracks in the same group
      const sameAlbum = sameGroup.length > 1 && new Set(sameGroup.map(m => normalizeKey(m.album))).size === 1;
      const sortedGroup = sameGroup.sort((a, b) => {
        if (sameAlbum) {
          const da = a.disc ?? 1;
          const db = b.disc ?? 1;
          if (da !== db) return da - db;
          const ta = a.trackNumber ?? Number.MAX_SAFE_INTEGER;
          const tb = b.trackNumber ?? Number.MAX_SAFE_INTEGER;
          if (ta !== tb) return ta - tb;
        }
        return (a.rosterIndex ?? 0) - (b.rosterIndex ?? 0);
      });
      const pos = sortedGroup.findIndex(m => m === selected);
      pinnedHead = pos >= 0 ? sortedGroup.slice(pos) : [selected];
      const pinnedSet = new Set(pinnedHead);
      remaining = [...sortedGroup.filter(m => !pinnedSet.has(m)), ...others];
    } else {
      pinnedHead = [selected];
      remaining = indexed.filter((_, idx) => idx !== options.fixedFirstIndex);
    }
  }

  let units = buildShuffleUnits(remaining, { strategy, groupByGrouping, nowSeconds });

  if (strategy === 'smart') {
    // Efraimidis-Spirakis weighted random permutation without replacement: key = -ln(U) / weight, sort ASC.
    // P(i before j) = w_i / (w_i + w_j).
    const keyed = units.map(unit => ({
      unit,
      key: -Math.log(safeUniform(rng)) / Math.max(1e-6, unit.weight),
    }));
    keyed.sort((a, b) => a.key - b.key);
    units = keyed.map(k => k.unit);
    units = applySoftArtistSpacing(units, artistSpacingWindow, rng);
  } else {
    // Classic Fisher-Yates shuffle over units (uniform over tracks or groups)
    units = [...units];
    for (let i = units.length - 1; i > 0; i--) {
      const j = Math.floor(safeUniform(rng) * (i + 1));
      [units[i], units[j]] = [units[j], units[i]];
    }
  }

  const energyArc = options.energyArc ?? 'off';
  if (energyArc !== 'off' && units.length > 2) {
    const withEnergy: Array<{ unit: SmartShuffleUnit; energy: number }> = [];
    const withoutEnergy: SmartShuffleUnit[] = [];
    for (const unit of units) {
      const known = unit.members.map(m => m.energy).filter((e): e is number => typeof e === 'number' && Number.isFinite(e));
      if (known.length) {
        withEnergy.push({ unit, energy: known.reduce((s, v) => s + v, 0) / known.length });
      } else {
        withoutEnergy.push(unit);
      }
    }
    if (withEnergy.length >= 3) {
      // Soft energy ordering: add bounded random jitter (±17.5% of the playlist's energy span)
      // so the queue follows the overall energy curve without deterministically pinning track #1
      // to the exact same lowest/highest-RMS song on every shuffle.
      let minE = Infinity;
      let maxE = -Infinity;
      for (const item of withEnergy) {
        if (item.energy < minE) minE = item.energy;
        if (item.energy > maxE) maxE = item.energy;
      }
      const jitterSpan = Math.max(0.04, (maxE - minE) * 0.35);
      const jittered = withEnergy.map(item => ({
        unit: item.unit,
        sortEnergy: item.energy + (rng() - 0.5) * jitterSpan,
      }));
      let orderedAnchors: SmartShuffleUnit[];
      if (energyArc === 'windDown') {
        jittered.sort((a, b) => b.sortEnergy - a.sortEnergy);
        orderedAnchors = jittered.map(s => s.unit);
      } else if (energyArc === 'buildUp') {
        jittered.sort((a, b) => a.sortEnergy - b.sortEnergy);
        orderedAnchors = jittered.map(s => s.unit);
      } else {
        // Bell-curve Energy Arc: gentle start -> peak in middle -> calm cool-down
        jittered.sort((a, b) => a.sortEnergy - b.sortEnergy);
        const front: SmartShuffleUnit[] = [];
        const back: SmartShuffleUnit[] = [];
        for (let i = 0; i < jittered.length; i++) {
          if (i % 2 === 0) front.push(jittered[i].unit);
          else back.push(jittered[i].unit);
        }
        orderedAnchors = [...front, ...back.reverse()];
      }
      if (withoutEnergy.length === 0) {
        units = orderedAnchors;
      } else {
        // Interleave tracks without waveforms evenly across the energy anchors (no clumping)
        const total = orderedAnchors.length + withoutEnergy.length;
        const merged: SmartShuffleUnit[] = [];
        let aIdx = 0;
        let bIdx = 0;
        for (let pos = 0; pos < total; pos++) {
          const wantAnchor =
            bIdx >= withoutEnergy.length ||
            (aIdx < orderedAnchors.length && (aIdx + 0.5) / orderedAnchors.length <= (bIdx + 0.5) / withoutEnergy.length);
          if (wantAnchor) merged.push(orderedAnchors[aIdx++]);
          else merged.push(withoutEnergy[bIdx++]);
        }
        units = merged;
      }
    }
  }

  let queue: SmartShuffleCandidate[] = [...pinnedHead];
  for (const u of units) {
    for (const m of u.members) queue.push(m);
  }

  // Apply post-order caps (Sleep track count / Work or custom whole-song minute cap)
  if (typeof options.maxTracks === 'number' && options.maxTracks > 0) {
    queue = queue.slice(0, Math.floor(options.maxTracks));
  }
  if (typeof options.maxMinutes === 'number' && Number.isFinite(options.maxMinutes) && options.maxMinutes > 0) {
    const budgetSeconds = options.maxMinutes * 60;
    const fitted = selectExactFitDuration(
      queue,
      budgetSeconds,
      track => Number(track.durationSeconds) || 0,
      { pinFirst: pinnedHead.length > 0, maxOvershootSeconds: 30 },
    );
    if (fitted.length > 0) queue = fitted;
  }

  return queue;
}

/** Check whether any candidate in the list actually has a non-empty Apple Music Grouping tag. */
export function hasAnyGrouping(candidates: Array<{ grouping?: string | null }>): boolean {
  return candidates.some(c => Boolean(c.grouping && c.grouping.trim()));
}

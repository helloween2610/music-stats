export const CURRENT_AFFINITY_FORMULA_VERSION = 'f56-current-affinity-v1';

export const CANONICAL_PLAYS_START_DATE = '2024-04-01';

export type AffinityComponentKey =
  | 'frequency'
  | 'activeDays'
  | 'intent'
  | 'recency'
  | 'trend'
  | 'repeat';

export interface AffinityRawPlay {
  id: string | number;
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  durationSeconds?: number;
  playDate: string; // YYYY-MM-DD (VN date)
  playedAt?: number | null;
  completedAt?: number | null;
  startReason?: string | null;
  sourcePosition?: number | null;
  source?: string | null;
  rankWeight?: number | null;
}

export interface AffinityComponentScore {
  key: AffinityComponentKey;
  label: string;
  weight: number;
  value: number | null; // [0, 1] or null if unavailable
  available: boolean;
  contribution: number; // scaled contribution out of 100
  detail: string;
}

export interface AffinityTrackItem {
  trackKey: string;
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  playable: boolean;
  score: number; // unrounded [0..100]
  displayScore: number; // rounded to 1 decimal
  isEstimated: boolean;
  usedWeight: number;
  totalWeight: number;
  availableComponents: AffinityComponentKey[];
  topReasons: AffinityComponentKey[];
  topReasonLabels: string[];
  n: number;
  a: number;
  g: number;
  p: number;
  knownIntentCount: number;
  intentionalCount: number;
  intentCoverage: number; // 0..1
  lastPlayDate: string;
  lastPlayTs: number;
  durationSeconds: number;
  rankWeight: number;
  isCompanion: boolean;
  prevScore: number | null;
  scoreDelta: number | null;
  components: AffinityComponentScore[];
}

export interface CurrentAffinityResult {
  formulaVersion: string;
  asOf: string;
  windowStart: string;
  windowEnd: string;
  prevWindowStart: string;
  prevWindowEnd: string;
  hasFullW30: boolean;
  hasFullP30: boolean;
  ranked: AffinityTrackItem[];
  newlyNoted: AffinityTrackItem[];
  totalPlaysW30: number;
  knownIntentPlaysW30: number;
  intentCoverageW30: number;
  companionCount: number;
}

export interface BuildCurrentAffinityOptions {
  earliestDataDate?: string;
  includePrevComparison?: boolean;
  windowDays?: number;
}

const COMPONENT_LABELS: Record<AffinityComponentKey, string> = {
  frequency: 'Tần suất',
  activeDays: 'Số ngày',
  intent: 'Chủ động',
  recency: 'Gần đây',
  trend: 'Xu hướng',
  repeat: 'Nghe lặp',
};

const WEIGHTS: Record<AffinityComponentKey, number> = {
  intent: 30,
  frequency: 20,
  activeDays: 15,
  repeat: 15,
  recency: 10,
  trend: 10,
};

function clip(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

export function shiftYmd(ymd: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86_400_000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function diffDaysYmd(laterYmd: string, earlierYmd: string): number {
  const a = Date.parse(`${laterYmd}T00:00:00Z`);
  const b = Date.parse(`${earlierYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((a - b) / 86_400_000);
}

/**
 * Classifies play intent purely from raw play signals (`startReason`, `sourcePosition`),
 * completely independent of `bonus_events` (so bonus caps or revokes never alter F56).
 */
export function classifyPlayIntent(
  startReason: string | null | undefined,
  sourcePosition: number | null | undefined,
  source?: string | null,
): 'intentional' | 'passive' | 'unknown' {
  const reason = typeof startReason === 'string' ? startReason.trim() : '';
  if (!reason) {
    return source === 'native' ? 'passive' : 'unknown';
  }
  if (
    reason === 'selected_play' ||
    reason === 'era_journey' ||
    (reason === 'selected_play_from_here' && Number(sourcePosition || 0) > 0)
  ) {
    return 'intentional';
  }
  return 'passive';
}

function makeTrackKey(play: AffinityRawPlay): string {
  if (play.trackId) return play.trackId;
  return `u:${play.artist.trim().toLocaleLowerCase()}\u001f${play.title.trim().toLocaleLowerCase()}`;
}

interface TrackAgg {
  trackKey: string;
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  n: number;
  days: Set<string>;
  knownIntentCount: number;
  intentionalCount: number;
  lastPlayDate: string;
  lastPlayTs: number;
  durationSeconds: number;
  rankWeight: number;
}

function computeWindowItems(
  asOf: string,
  plays: AffinityRawPlay[],
  earliestDataDate: string,
  windowDays = 30,
): {
  windowStart: string;
  prevWindowStart: string;
  prevWindowEnd: string;
  hasFullW30: boolean;
  hasFullP30: boolean;
  itemsByKey: Map<string, Omit<AffinityTrackItem, 'prevScore' | 'scoreDelta'>>;
  totalPlaysW30: number;
  knownIntentPlaysW30: number;
} {
  const days = Math.max(2, Math.round(windowDays));
  const freqFloor = Math.max(8, Math.round(days / 2));
  const daysTarget = Math.max(1, Math.round((days * 8) / 15));
  const windowStart = shiftYmd(asOf, -(days - 1));
  const prevWindowEnd = shiftYmd(asOf, -days);
  const prevWindowStart = shiftYmd(asOf, -(days * 2 - 1));
  const hasFullW30 = earliestDataDate <= windowStart;
  const hasFullP30 = earliestDataDate <= prevWindowStart;

  const w30Map = new Map<string, TrackAgg>();
  const p30Counts = new Map<string, number>();
  let totalPlaysW30 = 0;
  let knownIntentPlaysW30 = 0;

  for (const play of plays) {
    const d = play.playDate;
    if (!d || d > asOf || d < prevWindowStart) continue;
    const key = makeTrackKey(play);

    if (d >= windowStart && d <= asOf) {
      totalPlaysW30 += 1;
      const intent = classifyPlayIntent(play.startReason, play.sourcePosition, play.source);
      if (intent !== 'unknown') knownIntentPlaysW30 += 1;

      let agg = w30Map.get(key);
      if (!agg) {
        agg = {
          trackKey: key,
          trackId: play.trackId,
          title: play.title,
          artist: play.artist,
          album: play.album,
          persistentId: play.persistentId,
          n: 0,
          days: new Set<string>(),
          knownIntentCount: 0,
          intentionalCount: 0,
          lastPlayDate: d,
          lastPlayTs: 0,
          durationSeconds: 0,
          rankWeight: play.rankWeight != null && Number.isFinite(Number(play.rankWeight)) ? Number(play.rankWeight) : 1,
        };
        w30Map.set(key, agg);
      }
      agg.n += 1;
      agg.days.add(d);
      if (intent !== 'unknown') {
        agg.knownIntentCount += 1;
        if (intent === 'intentional') agg.intentionalCount += 1;
      }
      if (d > agg.lastPlayDate) agg.lastPlayDate = d;
      const ts = Number(play.completedAt ?? play.playedAt ?? 0) || 0;
      if (ts > agg.lastPlayTs) agg.lastPlayTs = ts;
      if (play.durationSeconds && play.durationSeconds > 0) {
        agg.durationSeconds += play.durationSeconds;
      }
      if (!agg.persistentId && play.persistentId) agg.persistentId = play.persistentId;
      if (!agg.album && play.album) agg.album = play.album;
    } else if (d >= prevWindowStart && d <= prevWindowEnd) {
      p30Counts.set(key, (p30Counts.get(key) || 0) + 1);
    }
  }

  const itemsByKey = new Map<string, Omit<AffinityTrackItem, 'prevScore' | 'scoreDelta'>>();
  let maxPlaysInWindow = 0;
  for (const agg of w30Map.values()) {
    if (agg.n > maxPlaysInWindow) maxPlaysInWindow = agg.n;
  }
  const freqCap = Math.max(freqFloor, maxPlaysInWindow);

  for (const agg of w30Map.values()) {
    const n = agg.n;
    const a = agg.days.size;
    const g = Math.max(0, diffDaysYmd(asOf, agg.lastPlayDate));
    const p = p30Counts.get(agg.trackKey) || 0;
    const intentCoverage = n > 0 ? agg.knownIntentCount / n : 0;

    const freqVal = clip(Math.log1p(n) / Math.log1p(freqCap));
    const daysVal = clip(a / daysTarget);
    const intentAvailable = n > 0 && intentCoverage >= 0.7;
    const intentRate = intentAvailable ? agg.intentionalCount / agg.knownIntentCount : 0;
    const intentVal = intentAvailable ? clip(Math.sqrt(intentRate / 0.5)) : null;
    const recencyVal = Math.pow(2, -g / 5);
    const trendAvailable = hasFullP30;
    const trendVal = trendAvailable ? clip(0.5 + (n - p) / (2 * Math.max(4, n + p))) : null;
    const repeatRate = (n - a) / Math.max(1, n);
    const repeatVal = clip(repeatRate / 0.5);

    const rawComponents: Array<{
      key: AffinityComponentKey;
      value: number | null;
      available: boolean;
      detail: string;
    }> = [
      { key: 'frequency', value: freqVal, available: true, detail: `${n} / ${freqCap} lượt (log)` },
      { key: 'activeDays', value: daysVal, available: true, detail: `${a} ngày / ${daysTarget}` },
      {
        key: 'intent',
        value: intentVal,
        available: intentAvailable,
        detail: intentAvailable
          ? `${agg.intentionalCount}/${agg.knownIntentCount} chủ động (${Math.round(intentCoverage * 100)}% rõ)`
          : `Thiếu tín hiệu (${Math.round(intentCoverage * 100)}% < 70%)`,
      },
      { key: 'recency', value: recencyVal, available: true, detail: g === 0 ? 'Nghe hôm nay' : `Cách đây ${g} ngày` },
      {
        key: 'trend',
        value: trendVal,
        available: trendAvailable,
        detail: trendAvailable ? `W${days}: ${n} vs P${days}: ${p}` : `Chưa đủ dữ liệu P${days}`,
      },
      { key: 'repeat', value: repeatVal, available: true, detail: `${Math.max(0, n - a)} lượt lặp trong ngày` },
    ];

    let usedWeight = 0;
    let weightedSum = 0;
    const availableComponents: AffinityComponentKey[] = [];

    for (const c of rawComponents) {
      if (c.available && c.value != null) {
        const w = WEIGHTS[c.key];
        usedWeight += w;
        weightedSum += c.value * w;
        availableComponents.push(c.key);
      }
    }

    const totalWeight = 100;
    const score = usedWeight > 0 ? (100 * weightedSum) / usedWeight : 0;

    const components: AffinityComponentScore[] = rawComponents.map(c => {
      const w = WEIGHTS[c.key];
      const contribution = c.available && c.value != null && usedWeight > 0
        ? (100 * c.value * w) / usedWeight
        : 0;
      return {
        key: c.key,
        label: COMPONENT_LABELS[c.key],
        weight: w,
        value: c.value,
        available: c.available,
        contribution: round1(contribution),
        detail: c.detail,
      };
    });

    const topReasons = [...components]
      .filter(c => c.available && c.contribution > 0)
      .sort((x, y) => y.contribution - x.contribution || y.weight - x.weight)
      .slice(0, 2)
      .map(c => c.key);

    itemsByKey.set(agg.trackKey, {
      trackKey: agg.trackKey,
      trackId: agg.trackId,
      title: agg.title,
      artist: agg.artist,
      album: agg.album,
      persistentId: agg.persistentId,
      playable: Boolean(agg.persistentId),
      score,
      displayScore: round1(score),
      isEstimated: usedWeight < totalWeight,
      usedWeight,
      totalWeight,
      availableComponents,
      topReasons,
      topReasonLabels: topReasons.map(k => COMPONENT_LABELS[k]),
      n,
      a,
      g,
      p,
      knownIntentCount: agg.knownIntentCount,
      intentionalCount: agg.intentionalCount,
      intentCoverage,
      lastPlayDate: agg.lastPlayDate,
      lastPlayTs: agg.lastPlayTs,
      durationSeconds: agg.durationSeconds,
      rankWeight: agg.rankWeight,
      isCompanion: agg.rankWeight < 1,
      components,
    });
  }

  return {
    windowStart,
    prevWindowStart,
    prevWindowEnd,
    hasFullW30,
    hasFullP30,
    itemsByKey,
    totalPlaysW30,
    knownIntentPlaysW30,
  };
}

function sameComponentSet(a: AffinityComponentKey[], b: AffinityComponentKey[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sortAffinityItems(list: AffinityTrackItem[]): AffinityTrackItem[] {
  return [...list].sort(
    (x, y) =>
      y.score - x.score ||
      y.a - x.a ||
      y.lastPlayDate.localeCompare(x.lastPlayDate) ||
      y.lastPlayTs - x.lastPlayTs ||
      x.trackKey.localeCompare(y.trackKey),
  );
}

export function buildCurrentAffinity(
  asOf: string,
  plays: AffinityRawPlay[],
  options: BuildCurrentAffinityOptions = {},
): CurrentAffinityResult {
  const earliestDataDate = options.earliestDataDate || CANONICAL_PLAYS_START_DATE;
  const windowDays = Math.max(2, Math.round(options.windowDays ?? 30));
  const current = computeWindowItems(asOf, plays, earliestDataDate, windowDays);

  // Optional previous-period comparison at asOf - windowDays; only emit delta if component sets match identically
  const prevAsOf = shiftYmd(asOf, -windowDays);
  const prevWindow =
    options.includePrevComparison !== false && current.hasFullP30
      ? computeWindowItems(prevAsOf, plays, earliestDataDate, windowDays)
      : null;

  const ranked: AffinityTrackItem[] = [];
  const newlyNoted: AffinityTrackItem[] = [];
  let companionCount = 0;

  for (const item of current.itemsByKey.values()) {
    if (item.isCompanion) companionCount += 1;
    let prevScore: number | null = null;
    let scoreDelta: number | null = null;

    if (prevWindow) {
      const prevItem = prevWindow.itemsByKey.get(item.trackKey);
      if (prevItem && prevItem.n >= 2 && prevItem.a >= 2 && sameComponentSet(item.availableComponents, prevItem.availableComponents)) {
        prevScore = prevItem.displayScore;
        scoreDelta = round1(item.score - prevItem.score);
      }
    }

    const fullItem: AffinityTrackItem = {
      ...item,
      prevScore,
      scoreDelta,
    };

    if (fullItem.n >= 2 && fullItem.a >= 2) {
      ranked.push(fullItem);
    } else {
      newlyNoted.push(fullItem);
    }
  }

  return {
    formulaVersion: CURRENT_AFFINITY_FORMULA_VERSION,
    asOf,
    windowStart: current.windowStart,
    windowEnd: asOf,
    prevWindowStart: current.prevWindowStart,
    prevWindowEnd: current.prevWindowEnd,
    hasFullW30: current.hasFullW30,
    hasFullP30: current.hasFullP30,
    ranked: sortAffinityItems(ranked),
    newlyNoted: sortAffinityItems(newlyNoted),
    totalPlaysW30: current.totalPlaysW30,
    knownIntentPlaysW30: current.knownIntentPlaysW30,
    intentCoverageW30: current.totalPlaysW30 > 0 ? current.knownIntentPlaysW30 / current.totalPlaysW30 : 0,
    companionCount,
  };
}

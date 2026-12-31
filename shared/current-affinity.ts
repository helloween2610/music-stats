export const CURRENT_AFFINITY_FORMULA_VERSION = 'f56-current-affinity-v4';

export const CANONICAL_PLAYS_START_DATE = '2024-04-01';

export type AffinityComponentKey =
  | 'frequency'
  | 'consistency'
  | 'streak'
  | 'intent'
  | 'recency'
  | 'trend';

export type AffinityListeningContext = 'normal' | 'work' | 'read' | 'sleep';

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
  listeningContext?: AffinityListeningContext | string | null;
}

export interface AffinityComponentScore {
  key: AffinityComponentKey;
  label: string;
  weight: number; // configured weight out of 100
  value: number | null; // 0..1 normalized sub-score, null if unavailable
  available: boolean;
  contribution: number; // actual points contributed (0..weight, re-normalized if some components missing)
  prevContribution?: number | null;
  contributionDelta?: number | null;
  detail: string;
}

export interface AffinityTrackItem {
  trackKey: string;
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  score: number; // 0..100
  displayScore: number; // rounded to 1 decimal
  usedWeight: number;
  totalWeight: number;
  availableComponents: AffinityComponentKey[];
  topReasons: AffinityComponentKey[];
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
  isEstimated: boolean;
  playable: boolean;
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
  consistency: 'Đều đặn',
  streak: 'Liên tiếp',
  intent: 'Chủ động',
  recency: 'Gần đây',
  trend: 'Xu hướng',
};

const WEIGHTS: Record<AffinityComponentKey, number> = {
  intent: 40,
  frequency: 20,
  consistency: 10,
  streak: 10,
  recency: 10,
  trend: 10,
};

const INTENT_BASELINE_NEUTRAL = 0.35;
const ERA_JOURNEY_INTENT_WEIGHT = 0.3;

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

function normalizeContext(raw: AffinityRawPlay['listeningContext']): AffinityListeningContext {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (v === 'sleep') return 'sleep';
  if (v === 'read') return 'read';
  if (v === 'work') return 'work';
  return 'normal';
}

function contextFrequencyWeight(ctx: AffinityListeningContext): number {
  if (ctx === 'sleep') return 0.2;
  if (ctx === 'read') return 0.5;
  return 1.0;
}

/**
 * Classifies play intent purely from raw play signals (`startReason`, `sourcePosition`),
 * completely independent of `bonus_events` (so bonus caps or revokes never alter F56).
 */
export function classifyPlayIntent(
  startReason: string | null | undefined,
  sourcePosition: number | null | undefined,
  source?: string | null,
): 'intentional' | 'era_journey' | 'passive' | 'unknown' {
  const reason = typeof startReason === 'string' ? startReason.trim() : '';
  if (!reason) {
    return source === 'native' ? 'passive' : 'unknown';
  }
  if (reason === 'era_journey') return 'era_journey';
  if (
    reason === 'selected_play' ||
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
  nonSleepPlays: number;
  weightedPlays: number;
  weightedMinutes: number;
  w5WeightedPlays: number;
  p5WeightedPlays: number;
  days: Set<string>;
  nonSleepDays: Set<string>;
  knownIntentCount: number;
  intentionalCount: number;
  weightedIntent: number;
  intentionalDays: Set<string>;
  lastIntentDate: string | null;
  lastPlayDate: string;
  lastNonSleepPlayDate: string | null;
  lastPlayTs: number;
  durationSeconds: number;
  rankWeight: number;
}

function trendRatio(current: number, previous: number): number {
  return clip(0.5 + (current - previous) / (2 * Math.max(6, current + previous)));
}

function computeWindowItems(
  asOf: string,
  plays: AffinityRawPlay[],
  earliestDataDate: string,
  windowDays = 15,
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
  const daysTarget = Math.max(1, Math.round((days * 8) / 15));
  const windowStart = shiftYmd(asOf, -(days - 1));
  const prevWindowEnd = shiftYmd(asOf, -days);
  const prevWindowStart = shiftYmd(asOf, -(days * 2 - 1));
  const w5Start = shiftYmd(asOf, -4);
  const p5End = shiftYmd(asOf, -5);
  const p5Start = shiftYmd(asOf, -9);
  const hasFullW30 = earliestDataDate <= windowStart;
  const hasFullP30 = earliestDataDate <= prevWindowStart;

  const w30Map = new Map<string, TrackAgg>();
  const p30WeightedCounts = new Map<string, number>();
  const p30RawCounts = new Map<string, number>();
  const allNonSleepDaysByKey = new Map<string, Set<string>>();
  let totalPlaysW30 = 0;
  let knownIntentPlaysW30 = 0;

  for (const play of plays) {
    const d = play.playDate;
    if (!d || d > asOf) continue;
    const key = makeTrackKey(play);
    const ctx = normalizeContext(play.listeningContext);
    const ctxWeight = contextFrequencyWeight(ctx);
    const isSleep = ctx === 'sleep';
    const isRead = ctx === 'read';

    if (!isSleep) {
      let daySet = allNonSleepDaysByKey.get(key);
      if (!daySet) {
        daySet = new Set<string>();
        allNonSleepDaysByKey.set(key, daySet);
      }
      daySet.add(d);
    }
    if (d < prevWindowStart) continue;

    if (d >= windowStart && d <= asOf) {
      totalPlaysW30 += 1;
      const rawIntent = classifyPlayIntent(play.startReason, play.sourcePosition, play.source);
      const effectiveIntent = (isSleep || isRead) ? 'passive' : rawIntent;
      if (effectiveIntent !== 'unknown') knownIntentPlaysW30 += 1;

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
          nonSleepPlays: 0,
          weightedPlays: 0,
          weightedMinutes: 0,
          w5WeightedPlays: 0,
          p5WeightedPlays: 0,
          days: new Set<string>(),
          nonSleepDays: new Set<string>(),
          knownIntentCount: 0,
          intentionalCount: 0,
          weightedIntent: 0,
          intentionalDays: new Set<string>(),
          lastIntentDate: null,
          lastPlayDate: d,
          lastNonSleepPlayDate: null,
          lastPlayTs: 0,
          durationSeconds: 0,
          rankWeight: play.rankWeight != null && Number.isFinite(Number(play.rankWeight)) ? Number(play.rankWeight) : 1,
        };
        w30Map.set(key, agg);
      }

      const ageDays = Math.max(0, diffDaysYmd(asOf, d));
      const playWeight14 = ctxWeight * Math.pow(2, -ageDays / 14);
      const durSec = play.durationSeconds && play.durationSeconds > 0 ? play.durationSeconds : 0;

      agg.n += 1;
      if (!isSleep) {
        agg.nonSleepPlays += 1;
        agg.nonSleepDays.add(d);
        if (!agg.lastNonSleepPlayDate || d > agg.lastNonSleepPlayDate) agg.lastNonSleepPlayDate = d;
      }
      agg.weightedPlays += playWeight14;
      agg.weightedMinutes += playWeight14 * (durSec / 60);
      if (d >= w5Start && d <= asOf) agg.w5WeightedPlays += ctxWeight;
      else if (d >= p5Start && d <= p5End) agg.p5WeightedPlays += ctxWeight;
      agg.days.add(d);

      if (effectiveIntent !== 'unknown') {
        agg.knownIntentCount += 1;
        if (effectiveIntent === 'intentional') {
          agg.intentionalCount += 1;
          agg.weightedIntent += 1;
          agg.intentionalDays.add(d);
          if (!agg.lastIntentDate || d > agg.lastIntentDate) agg.lastIntentDate = d;
        } else if (effectiveIntent === 'era_journey') {
          agg.weightedIntent += ERA_JOURNEY_INTENT_WEIGHT;
          if (!agg.lastIntentDate || d > agg.lastIntentDate) agg.lastIntentDate = d;
        }
      }
      if (d > agg.lastPlayDate) agg.lastPlayDate = d;
      const ts = Number(play.completedAt ?? play.playedAt ?? 0) || 0;
      if (ts > agg.lastPlayTs) agg.lastPlayTs = ts;
      if (durSec > 0) agg.durationSeconds += durSec;
      if (!agg.persistentId && play.persistentId) agg.persistentId = play.persistentId;
      if (!agg.album && play.album) agg.album = play.album;
    } else if (d >= prevWindowStart && d <= prevWindowEnd) {
      p30WeightedCounts.set(key, (p30WeightedCounts.get(key) || 0) + ctxWeight);
      p30RawCounts.set(key, (p30RawCounts.get(key) || 0) + 1);
    }
  }

  const itemsByKey = new Map<string, Omit<AffinityTrackItem, 'prevScore' | 'scoreDelta'>>();
  type StreakCandidate = { length: number; gap: number };
  const bestStreakByKey = new Map<string, StreakCandidate>();

  for (const agg of w30Map.values()) {
    const trackNonSleepDays = allNonSleepDaysByKey.get(agg.trackKey) || agg.nonSleepDays;
    const sortedDays = Array.from(trackNonSleepDays).sort();

    // Find all consecutive non-sleep day runs; keep runs with length >= 2 ending inside W15.
    let bestRun: StreakCandidate | null = null;
    let bestDecayed = -1;
    let runStartIdx = 0;
    for (let i = 0; i < sortedDays.length; i++) {
      const isLast = i === sortedDays.length - 1;
      const nextIsConsecutive = !isLast && diffDaysYmd(sortedDays[i + 1], sortedDays[i]) === 1;
      if (!nextIsConsecutive) {
        const length = i - runStartIdx + 1;
        const endDate = sortedDays[i];
        if (length >= 2 && endDate >= windowStart && endDate <= asOf) {
          const gap = Math.max(0, diffDaysYmd(asOf, endDate));
          const cappedLen = Math.min(7, length);
          const decayed = ((cappedLen - 1) / 6) * Math.pow(2, -gap / 7);
          if (decayed > bestDecayed) {
            bestDecayed = decayed;
            bestRun = { length, gap };
          }
        }
        runStartIdx = i + 1;
      }
    }
    if (bestRun) bestStreakByKey.set(agg.trackKey, bestRun);
  }

  for (const agg of w30Map.values()) {
    const n = agg.nonSleepPlays;
    const a = agg.nonSleepDays.size;
    const effectiveLastDate = agg.lastNonSleepPlayDate || agg.lastPlayDate;
    const g = Math.max(0, diffDaysYmd(asOf, effectiveLastDate));
    const p = p30RawCounts.get(agg.trackKey) || 0;
    const pWeighted = p30WeightedCounts.get(agg.trackKey) || 0;
    const intentCoverage = agg.n > 0 ? agg.knownIntentCount / agg.n : 0;

    // 1. Frequency (25pt): Fixed saturation + 14d per-play decay + 25% duration intensity
    const playFreqVal = clip(Math.log1p(agg.weightedPlays) / Math.log1p(12));
    const durFreqVal = clip(Math.log1p(agg.weightedMinutes) / Math.log1p(90));
    const freqVal = 0.75 * playFreqVal + 0.25 * durFreqVal;

    // 2. Consistency (15pt): Distinct non-sleep active days in W15
    const consistencyVal = clip(a / daysTarget);

    // 3. Streak (10pt): Fixed cap at 7 days + 7d half-life decay
    const bestRun = bestStreakByKey.get(agg.trackKey) || null;
    const streakVal = bestRun
      ? clip((Math.min(7, bestRun.length) - 1) / 6) * Math.pow(2, -bestRun.gap / 7)
      : 0;

    // 4. Intentional Listening (30pt): Volume (40%) + Ratio (30%) + Active Return Days (30%) + 7d decay + Confidence Adjustment
    const intentVolume = clip(Math.log1p(agg.weightedIntent) / Math.log1p(6));
    const intentRatio = clip((agg.weightedIntent / Math.max(1, agg.knownIntentCount)) / 0.6);
    const activeReturn = clip(agg.intentionalDays.size / 4);
    const gIntent = agg.lastIntentDate ? Math.max(0, diffDaysYmd(asOf, agg.lastIntentDate)) : g;
    const intentDecay = agg.weightedIntent > 0 ? Math.pow(2, -gIntent / 7) : 1;
    const observedIntent = (0.4 * intentVolume + 0.3 * intentRatio + 0.3 * activeReturn) * intentDecay;
    const intentVal = clip(intentCoverage * observedIntent + (1 - intentCoverage) * INTENT_BASELINE_NEUTRAL);

    // 5. Recency (10pt): 5d half-life since last non-sleep play
    const recencyVal = agg.lastNonSleepPlayDate ? Math.pow(2, -g / 5) : 0;

    // 6. Momentum Trend (10pt): 60% W15 vs P15 + 40% W5 vs P5 + 7d decay
    const decay7 = Math.pow(2, -g / 7);
    const trendAvailable = hasFullP30;
    const rawTrend = trendAvailable
      ? 0.6 * trendRatio(agg.weightedPlays, pWeighted) + 0.4 * trendRatio(agg.w5WeightedPlays, agg.p5WeightedPlays)
      : null;
    const trendVal = rawTrend != null ? clip(rawTrend * decay7) : null;

    const rawComponents: Array<{
      key: AffinityComponentKey;
      value: number | null;
      available: boolean;
      detail: string;
    }> = [
      {
        key: 'frequency',
        value: freqVal,
        available: true,
        detail: `${round1(agg.weightedPlays)}/12 lượt quy đổi · ${Math.round(agg.weightedMinutes)}p`,
      },
      {
        key: 'consistency',
        value: consistencyVal,
        available: true,
        detail: `${a} / ${daysTarget} ngày nghe đều`,
      },
      {
        key: 'streak',
        value: streakVal,
        available: true,
        detail: bestRun
          ? bestRun.gap === 0
            ? `${bestRun.length} ngày liên tiếp (tối đa 7d · hôm nay)`
            : `${bestRun.length} ngày liên tiếp (kết thúc ${bestRun.gap} ngày trước)`
          : 'Chưa có chuỗi ≥2 ngày',
      },
      {
        key: 'intent',
        value: intentVal,
        available: true,
        detail:
          agg.weightedIntent > 0
            ? `${round1(agg.weightedIntent)}/${agg.knownIntentCount} chủ động · ${agg.intentionalDays.size} ngày · ${gIntent === 0 ? 'hôm nay' : `${gIntent}d trước`}`
            : intentCoverage < 0.7
              ? `Thiếu tín hiệu (${Math.round(intentCoverage * 100)}% rõ · trộn nền trung tính)`
              : `0/${agg.knownIntentCount} chủ động`,
      },
      {
        key: 'recency',
        value: recencyVal,
        available: true,
        detail: !agg.lastNonSleepPlayDate ? 'Chỉ nghe chế độ Sleep' : g === 0 ? 'Nghe hôm nay' : `Cách đây ${g} ngày`,
      },
      {
        key: 'trend',
        value: trendVal,
        available: trendAvailable,
        detail: trendAvailable
          ? `W15: ${round1(agg.weightedPlays)} vs P15: ${round1(pWeighted)} · W5: ${round1(agg.w5WeightedPlays)} vs P5: ${round1(agg.p5WeightedPlays)}`
          : `Chưa đủ dữ liệu P${days}`,
      },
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

    const isCompanion = intentCoverage >= 0.7 && agg.weightedIntent <= 0 && n >= 2;

    itemsByKey.set(agg.trackKey, {
      trackKey: agg.trackKey,
      trackId: agg.trackId,
      title: agg.title,
      artist: agg.artist,
      album: agg.album,
      persistentId: agg.persistentId,
      score,
      displayScore: round1(score),
      usedWeight,
      totalWeight,
      availableComponents,
      topReasons,
      n,
      a,
      g,
      p,
      knownIntentCount: agg.knownIntentCount,
      intentionalCount: agg.intentionalCount,
      intentCoverage,
      lastPlayDate: effectiveLastDate,
      lastPlayTs: agg.lastPlayTs,
      durationSeconds: agg.durationSeconds,
      rankWeight: agg.rankWeight,
      isCompanion,
      isEstimated: usedWeight < totalWeight || intentCoverage < 0.7,
      playable: Boolean(agg.persistentId),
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
  const setA = new Set(a);
  return b.every(k => setA.has(k));
}

function sortAffinityItems(items: AffinityTrackItem[]): AffinityTrackItem[] {
  return [...items].sort((x, y) => {
    if (y.score !== x.score) return y.score - x.score;
    if (x.g !== y.g) return x.g - y.g;
    if (y.n !== x.n) return y.n - x.n;
    if (y.lastPlayTs !== x.lastPlayTs) return y.lastPlayTs - x.lastPlayTs;
    return x.title.localeCompare(y.title, 'vi');
  });
}

export function buildCurrentAffinity(
  asOf: string,
  plays: AffinityRawPlay[],
  options: BuildCurrentAffinityOptions = {},
): CurrentAffinityResult {
  const earliestDataDate = options.earliestDataDate || CANONICAL_PLAYS_START_DATE;
  const includePrev = options.includePrevComparison !== false;
  const windowDays = options.windowDays ?? 15;

  const current = computeWindowItems(asOf, plays, earliestDataDate, windowDays);
  const prevAsOf = shiftYmd(asOf, -1);
  const prevWindow = includePrev ? computeWindowItems(prevAsOf, plays, earliestDataDate, windowDays) : null;

  const ranked: AffinityTrackItem[] = [];
  const newlyNoted: AffinityTrackItem[] = [];
  let companionCount = 0;

  for (const item of current.itemsByKey.values()) {
    if (item.isCompanion) companionCount += 1;
    let prevScore: number | null = null;
    let scoreDelta: number | null = null;
    let components = item.components;

    if (prevWindow) {
      const prevItem = prevWindow.itemsByKey.get(item.trackKey);
      if (prevItem && prevItem.n >= 2 && prevItem.a >= 2 && sameComponentSet(item.availableComponents, prevItem.availableComponents)) {
        prevScore = prevItem.displayScore;
        scoreDelta = round1(item.score - prevItem.score);
        const prevByKey = new Map(prevItem.components.map(c => [c.key, c]));
        components = item.components.map(c => {
          const pc = prevByKey.get(c.key);
          const prevContribution = c.available && pc?.available ? round1(pc.contribution) : null;
          const contributionDelta =
            c.available && pc?.available ? round1(c.contribution - pc.contribution) : null;
          return { ...c, prevContribution, contributionDelta };
        });
      }
    }

    const fullItem: AffinityTrackItem = {
      ...item,
      components,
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

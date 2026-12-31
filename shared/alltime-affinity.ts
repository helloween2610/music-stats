export interface AllTimeEraWindow {
  id: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  top10TrackIds: string[];
  signatureTrackId: string | null;
}

export interface AllTimeAffinityInput {
  trackId: string;
  title: string;
  artist: string;
  album?: string | null;
  persistentId?: string | null;
  durationSeconds: number;
  baselinePlays: number;
  /** Context-weighted raw plays (normal/work = 1.0, read = 0.5, sleep = 0.2; NO bonus/inactivity) */
  effectivePlays: number;
  /** Context-weighted raw hours (baseline + logged since LASTFM_FROM) */
  effectiveHours: number;
  /** Distinct non-sleep active months */
  activeMonths: number;
  /** Distinct calendar years with any non-sleep play */
  activeYears: number;
  /** Calendar years with ≥3 distinct non-sleep active months */
  qualifiedYears?: number;
  /** Span in months between first and last active month (inclusive of gap) */
  spanMonths?: number;
  /** Highest single month weighted plays */
  maxMonthPlays: number;
  /** Top 3 highest monthly weighted plays [m1, m2, m3] */
  top3MonthPlays?: [number, number, number];
  /** Returns after ≥90d (≥3 months) inactivity gap */
  gapReturns: number;
  /** Longest run of consecutive active months */
  maxConsecutiveMonths?: number;
  /** Legacy 30d plays (kept for backward compatibility) */
  plays30d: number;
  /** Context-weighted plays in last 90 days */
  plays90d?: number;
  daysSinceLastPlay: number;
  lastPlayDate: string | null;
  rankWeight: number;
  /** Intentional Attachment (excluding Era Journey, Shuffle, Queue Tail, Sleep, Read) */
  intentPlays?: number;
  intentDays?: number;
  intentMonths?: number;
  knownIntentPlays?: number;
  /** Era Persistence (confirmed auto-detected eras only) */
  activeEraCount?: number;
  top10EraCount?: number;
  hasSignatureSong?: boolean;
}

export interface AllTimeAffinityComponent {
  key: 'accumulation' | 'longevity' | 'peak' | 'revisit' | 'intent' | 'era' | 'pulse';
  label: string;
  weight: number;
  value: number; // 0..1
  contribution: number; // 0..weight
  contributionDelta?: number | null;
  detail: string;
}

export interface AllTimeAffinityItem {
  trackId: string;
  title: string;
  artist: string;
  album?: string | null;
  persistentId?: string | null;
  durationSeconds: number;
  baselinePlays: number;
  effectivePlays: number;
  effectiveHours: number;
  activeMonths: number;
  activeYears: number;
  qualifiedYears: number;
  spanMonths: number;
  maxMonthPlays: number;
  top3MonthPlays: [number, number, number];
  gapReturns: number;
  maxConsecutiveMonths: number;
  plays30d: number;
  plays90d: number;
  daysSinceLastPlay: number;
  lastPlayDate: string | null;
  rankWeight: number;
  isCompanion: boolean;
  intentPlays: number;
  intentDays: number;
  intentMonths: number;
  intentCoverage: number;
  activeEraCount: number;
  top10EraCount: number;
  hasSignatureSong: boolean;
  displayScore: number;
  scoreDelta?: number | null;
  prevRank?: number | null;
  components: AllTimeAffinityComponent[];
}

export const ALLTIME_AFFINITY_WEIGHTS = {
  accumulation: 30,
  longevity: 25,
  peak: 10,
  revisit: 10,
  intent: 10,
  era: 10,
  pulse: 5,
} as const;

const round1 = (v: number) => Math.round(v * 10) / 10;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

const LONGEVITY_ANCHORS: ReadonlyArray<[number, number]> = [
  [0, 0],
  [1, 1],
  [3, 3],
  [6, 6],
  [12, 12],
  [18, 16],
  [24, 19],
  [36, 22],
  [48, 24],
  [60, 25],
];

const SPAN_ANCHORS: ReadonlyArray<[number, number]> = [
  [0, 0],
  [3, 0.5],
  [6, 1],
  [12, 2],
  [24, 3],
  [36, 4],
  [48, 5],
];

function piecewiseLinear(x: number, anchors: ReadonlyArray<[number, number]>): number {
  if (x <= anchors[0][0]) return anchors[0][1];
  for (let i = 1; i < anchors.length; i++) {
    const [x0, y0] = anchors[i - 1];
    const [x1, y1] = anchors[i];
    if (x <= x1) {
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return anchors[anchors.length - 1][1];
}

export function progressiveLongevityPoints(months: number): number {
  return piecewiseLinear(Math.max(0, months), LONGEVITY_ANCHORS);
}

export function listeningSpanPoints(spanMonths: number): number {
  return piecewiseLinear(Math.max(0, spanMonths), SPAN_ANCHORS);
}

export function activeYearsPoints(qualifiedYears: number): number {
  if (qualifiedYears <= 1) return 0;
  if (qualifiedYears === 2) return 1;
  if (qualifiedYears === 3) return 2;
  return 3;
}

export function allTimeAffinityWeight(rankWeight: number): number {
  const rw = Number.isFinite(rankWeight) && rankWeight > 0 ? rankWeight : 1;
  return rw < 1 ? 0.6 + 0.4 * rw : 1;
}

export function computeAllTimeAffinity(inputs: AllTimeAffinityInput[]): AllTimeAffinityItem[] {
  const eligible = inputs.filter(it => it.effectivePlays >= 5);
  if (!eligible.length) return [];

  const logPlayCap = Math.log1p(150);
  const logMinCap = Math.log1p(900);
  const logPeakCap = Math.log1p(60);
  const logIntentPlayCap = Math.log1p(30);

  // Compute observed intent scores and empirical reference score from high-coverage tracks (coverage >= 0.5)
  const observedIntents = new Map<string, { obs: number; coverage: number }>();
  let refSum = 0;
  let refCount = 0;
  for (const it of eligible) {
    const iPlays = Math.max(0, it.intentPlays ?? 0);
    const iDays = Math.max(0, it.intentDays ?? 0);
    const iMonths = Math.max(0, it.intentMonths ?? 0);
    const knownPlays = Math.max(0, it.knownIntentPlays ?? 0);
    const coverage = it.effectivePlays > 0 ? clamp01(knownPlays / it.effectivePlays) : 0;
    const obs =
      3 * clamp01(Math.log1p(iPlays) / logIntentPlayCap) +
      3 * clamp01(iDays / 20) +
      4 * clamp01(iMonths / 12);
    observedIntents.set(it.trackId, { obs, coverage });
    if (coverage >= 0.5) {
      refSum += obs;
      refCount += 1;
    }
  }
  const referenceIntentScore = refCount >= 5 ? refSum / refCount : 3.5;

  const out: AllTimeAffinityItem[] = [];

  for (const it of eligible) {
    const rw = Number.isFinite(it.rankWeight) && it.rankWeight > 0 ? it.rankWeight : 1;
    const isCompanion = rw < 1;
    const affinityMul = allTimeAffinityWeight(rw);

    // 1. Tích lũy (30đ): Fixed benchmarks (150 plays / 900 min), 0.7*max + 0.3*min, raw context-weighted
    const playScore = clamp01(Math.log1p(it.effectivePlays) / logPlayCap);
    const effectiveMinutes = it.effectiveHours * 60;
    const timeScore = clamp01(Math.log1p(effectiveMinutes) / logMinCap);
    const accVal = clamp01(0.7 * Math.max(playScore, timeScore) + 0.3 * Math.min(playScore, timeScore));
    const accContrib = round1(accVal * ALLTIME_AFFINITY_WEIGHTS.accumulation);

    // 2. Độ bền (25đ): Progressive curve up to 60 months + conservative pre-2025 baseline credit
    const baselineMonthCredit = it.baselinePlays > 0 ? Math.min(12, Math.floor(it.baselinePlays / 15)) : 0;
    const effectiveMonths = it.activeMonths + baselineMonthCredit;
    const lonPts = progressiveLongevityPoints(effectiveMonths);
    const lonVal = clamp01(lonPts / ALLTIME_AFFINITY_WEIGHTS.longevity);
    const lonContrib = round1(lonPts);

    // 3. Độ đỉnh (10đ): Sustained Peak across top 3 months (0.5*m1 + 0.3*m2 + 0.2*m3), conservative baseline cap
    const top3: [number, number, number] = it.top3MonthPlays ?? [it.maxMonthPlays, 0, 0];
    const weightedPeak = 0.5 * top3[0] + 0.3 * top3[1] + 0.2 * top3[2];
    const estBaselinePeak = it.baselinePlays > 0 ? Math.min(25, Math.round(it.baselinePlays / 12)) : 0;
    const usedBaselinePeak = estBaselinePeak > weightedPeak;
    const peakBase = Math.max(weightedPeak, estBaselinePeak);
    const peakVal = clamp01(Math.log1p(peakBase) / logPeakCap);
    const peakContrib = round1(peakVal * ALLTIME_AFFINITY_WEIGHTS.peak);

    // 4. Gắn bó (10đ): Cross-Year Loyalty = Listening Span (5) + Active Years ≥3m (3) + Rediscovery/12m streak (2)
    const rawSpanMonths = it.spanMonths ?? Math.max(0, it.activeMonths - 1);
    const effectiveSpanMonths = rawSpanMonths + baselineMonthCredit;
    const spanPts = listeningSpanPoints(effectiveSpanMonths);
    const qualifiedYears = (it.qualifiedYears ?? it.activeYears) + (it.baselinePlays >= 15 ? 1 : 0);
    const yearsPts = activeYearsPoints(qualifiedYears);
    const maxConsec = it.maxConsecutiveMonths ?? 0;
    const rediscoveryPts = maxConsec >= 12 ? 2 : Math.min(2, it.gapReturns);
    const loyaltyPts = Math.min(10, spanPts + yearsPts + rediscoveryPts);
    const loyaltyVal = clamp01(loyaltyPts / ALLTIME_AFFINITY_WEIGHTS.revisit);
    const loyaltyContrib = round1(loyaltyPts);

    // 5. Chủ động (10đ): Intentional Attachment with Confidence Adjustment
    const iPlays = Math.max(0, it.intentPlays ?? 0);
    const iDays = Math.max(0, it.intentDays ?? 0);
    const iMonths = Math.max(0, it.intentMonths ?? 0);
    const intentInfo = observedIntents.get(it.trackId) ?? { obs: 0, coverage: 0 };
    const adjustedIntent =
      intentInfo.coverage * intentInfo.obs + (1 - intentInfo.coverage) * referenceIntentScore;
    const intentVal = clamp01(adjustedIntent / ALLTIME_AFFINITY_WEIGHTS.intent);
    const intentContrib = round1(adjustedIntent);

    // 6. Xuyên kỷ nguyên (10đ): Era Persistence across confirmed auto-detected Musical Eras
    const activeEraCount = Math.max(0, it.activeEraCount ?? 0);
    const top10EraCount = Math.max(0, it.top10EraCount ?? 0);
    const hasSignatureSong = !!it.hasSignatureSong;
    const eraPts =
      7 * clamp01(activeEraCount / 8) +
      2 * clamp01(top10EraCount / 3) +
      (hasSignatureSong ? 1 : 0);
    const eraVal = clamp01(eraPts / ALLTIME_AFFINITY_WEIGHTS.era);
    const eraContrib = round1(eraPts);

    // 7. Nhịp hiện tại (5đ): 90-day window (cap 12x), exp(-days/90) gated by plays90d/3
    const plays90d = it.plays90d ?? it.plays30d;
    const activityVolume = clamp01(plays90d / 12);
    const engagementGate = clamp01(plays90d / 3);
    const recency = it.daysSinceLastPlay >= 0 ? Math.exp(-it.daysSinceLastPlay / 90) : 0;
    const pulseVal = clamp01(0.6 * activityVolume + 0.4 * recency * engagementGate);
    const pulseContrib = round1(pulseVal * ALLTIME_AFFINITY_WEIGHTS.pulse);

    const rawScore =
      accContrib +
      lonContrib +
      peakContrib +
      loyaltyContrib +
      intentContrib +
      eraContrib +
      pulseContrib;
    const displayScore = round1(Math.max(0, Math.min(100, rawScore * affinityMul)));

    const coveragePct = Math.round(intentInfo.coverage * 100);
    const components: AllTimeAffinityComponent[] = [
      {
        key: 'accumulation',
        label: 'Tích lũy',
        weight: ALLTIME_AFFINITY_WEIGHTS.accumulation,
        value: accVal,
        contribution: accContrib,
        detail: `${round1(it.effectivePlays)} lượt thực · ${round1(it.effectiveHours)}h nghe (mốc 150x / 15h)`,
      },
      {
        key: 'longevity',
        label: 'Độ bền',
        weight: ALLTIME_AFFINITY_WEIGHTS.longevity,
        value: lonVal,
        contribution: lonContrib,
        detail: baselineMonthCredit > 0
          ? `${it.activeMonths} tháng ghi nhận + ${baselineMonthCredit} tháng nền (${it.baselinePlays}x) · trần 60 tháng`
          : `${it.activeMonths} tháng khác nhau có nghe (đạt tối đa ở 60 tháng)`,
      },
      {
        key: 'peak',
        label: 'Độ đỉnh',
        weight: ALLTIME_AFFINITY_WEIGHTS.peak,
        value: peakVal,
        contribution: peakContrib,
        detail: !usedBaselinePeak && top3[0] > 0
          ? `Top 3 tháng: ${round1(top3[0])} / ${round1(top3[1])} / ${round1(top3[2])} → ${round1(weightedPeak)}x`
          : `Ước tính từ mốc nền (giới hạn): ~${estBaselinePeak} lượt/tháng`,
      },
      {
        key: 'revisit',
        label: 'Gắn bó',
        weight: ALLTIME_AFFINITY_WEIGHTS.revisit,
        value: loyaltyVal,
        contribution: loyaltyContrib,
        detail: `Khoảng ${effectiveSpanMonths} tháng · ${qualifiedYears} năm đủ chuẩn (≥3t/năm) · ${
          maxConsec >= 12 ? `chuỗi ${maxConsec}t liên tiếp` : `${it.gapReturns} lần quay lại (≥90d)`
        }`,
      },
      {
        key: 'intent',
        label: 'Chủ động',
        weight: ALLTIME_AFFINITY_WEIGHTS.intent,
        value: intentVal,
        contribution: intentContrib,
        detail: coveragePct >= 5
          ? `${iPlays} lượt · ${iDays} ngày · ${iMonths} tháng chủ động (độ phủ ${coveragePct}%)`
          : `Chưa có dữ liệu nguồn phát → dùng mốc trung tính (${round1(referenceIntentScore)}/10)`,
      },
      {
        key: 'era',
        label: 'Xuyên kỷ nguyên',
        weight: ALLTIME_AFFINITY_WEIGHTS.era,
        value: eraVal,
        contribution: eraContrib,
        detail: activeEraCount > 0
          ? `${activeEraCount} kỷ nguyên (≥3x/≥2d)${top10EraCount > 0 ? ` · Top 10: ${top10EraCount}` : ''}${hasSignatureSong ? ' · Bài tiêu biểu' : ''}`
          : 'Chưa đủ điều kiện (≥3 lượt trên ≥2 ngày trong kỷ nguyên đã xác nhận)',
      },
      {
        key: 'pulse',
        label: 'Nhịp hiện tại',
        weight: ALLTIME_AFFINITY_WEIGHTS.pulse,
        value: pulseVal,
        contribution: pulseContrib,
        detail: it.daysSinceLastPlay === 0
          ? `Nghe hôm nay · 90 ngày: ${round1(plays90d)}x`
          : it.daysSinceLastPlay < 9999
            ? `Cách ${it.daysSinceLastPlay} ngày · 90 ngày: ${round1(plays90d)}x`
            : 'Chỉ có lượt nền trước khi theo dõi',
      },
    ];

    out.push({
      ...it,
      qualifiedYears,
      spanMonths: effectiveSpanMonths,
      top3MonthPlays: top3,
      maxConsecutiveMonths: maxConsec,
      plays90d,
      intentPlays: iPlays,
      intentDays: iDays,
      intentMonths: iMonths,
      intentCoverage: intentInfo.coverage,
      activeEraCount,
      top10EraCount,
      hasSignatureSong,
      isCompanion,
      displayScore,
      components,
    });
  }

  out.sort(
    (a, b) =>
      b.displayScore - a.displayScore ||
      b.effectivePlays - a.effectivePlays ||
      b.effectiveHours - a.effectiveHours ||
      a.trackId.localeCompare(b.trackId),
  );

  return out;
}

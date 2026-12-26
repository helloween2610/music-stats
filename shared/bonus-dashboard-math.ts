/**
 * Pure aggregation & fair-comparison math for Bonus & Penalty Dashboard.
 * Uses integer milli-plays and integer milliseconds; guards R = 0 (D02).
 */

export type DurationBucketKey = 'lt90' | '90_179' | '180_359' | '360_599' | 'gte600' | 'missing';

export const DURATION_BUCKETS: { key: DurationBucketKey; label: string }[] = [
  { key: 'lt90', label: '< 90 giây' },
  { key: '90_179', label: '90–179 giây' },
  { key: '180_359', label: '180–359 giây' },
  { key: '360_599', label: '360–599 giây' },
  { key: 'gte600', label: '≥ 600 giây' },
  { key: 'missing', label: 'Thiếu thời lượng' },
];

export function durationBucketOf(durationSeconds: number | null | undefined): DurationBucketKey {
  const s = Number(durationSeconds);
  if (!Number.isFinite(s) || s <= 0) return 'missing';
  if (s < 90) return 'lt90';
  if (s < 180) return '90_179';
  if (s < 360) return '180_359';
  if (s < 600) return '360_599';
  return 'gte600';
}

export function safePct(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(denominator) || denominator <= 0) return null;
  if (!Number.isFinite(numerator)) return null;
  return Math.round((numerator * 10000) / denominator) / 100;
}

export type DashboardKpiInput = {
  rawMilli: number;
  rawDurationMs: number;
  bonusMilli: number;
  bonusDurationMs: number;
  sleepMilli: number;
  sleepDurationMs: number;
  readMilli: number;
  readDurationMs: number;
  workMilli?: number;
  workDurationMs?: number;
  inactivityMilli: number;
  inactivityDurationMs: number;
};

export function computeDashboardKpi(input: DashboardKpiInput) {
  const workMilli = input.workMilli ?? 0;
  const workDurationMs = input.workDurationMs ?? 0;
  const coeffReductionMilli = input.sleepMilli + input.readMilli + workMilli;
  const coeffReductionDurationMs = input.sleepDurationMs + input.readDurationMs + workDurationMs;
  const penaltyMilli = input.inactivityMilli;
  const penaltyDurationMs = input.inactivityDurationMs;
  const netMilli = input.bonusMilli - penaltyMilli;
  const netDurationMs = input.bonusDurationMs - penaltyDurationMs;
  const effectivePreWeightMilli = input.rawMilli + input.bonusMilli - coeffReductionMilli;
  const effectivePreWeightDurationMs = input.rawDurationMs + input.bonusDurationMs - coeffReductionDurationMs;
  return {
    ...input,
    workMilli,
    workDurationMs,
    coeffReductionMilli,
    coeffReductionDurationMs,
    penaltyMilli,
    penaltyDurationMs,
    netMilli,
    netDurationMs,
    effectivePreWeightMilli,
    effectivePreWeightDurationMs,
    effectiveNetMilli: effectivePreWeightMilli - penaltyMilli,
    effectiveNetDurationMs: effectivePreWeightDurationMs - penaltyDurationMs,
    bonusInflationPlaysPct: safePct(input.bonusMilli, input.rawMilli),
    coeffReductionPlaysPct: safePct(coeffReductionMilli, input.rawMilli),
    penaltyRatioPlaysPct: safePct(penaltyMilli, input.rawMilli),
    netAdjustmentPlaysPct: safePct(netMilli, input.rawMilli),
    bonusInflationDurPct: safePct(input.bonusDurationMs, input.rawDurationMs),
    coeffReductionDurPct: safePct(coeffReductionDurationMs, input.rawDurationMs),
    penaltyRatioDurPct: safePct(penaltyDurationMs, input.rawDurationMs),
    netAdjustmentDurPct: safePct(netDurationMs, input.rawDurationMs),
  };
}

export type RankCandidate = {
  id: string;
  title: string;
  subtitle?: string;
  rawScore: number;
  effectiveScore: number;
};

export type RankMover = {
  id: string;
  title: string;
  subtitle?: string;
  rawRank: number;
  effectiveRank: number;
  deltaRank: number; // positive = moved UP
  topChange: 'entered' | 'left' | null;
  rawScore: number;
  effectiveScore: number;
};

/**
 * Fair rank comparison on the exact same candidate set & tie-breaker (id ASC).
 * Returns movers sorted by largest absolute rank delta, plus counts of top-K entries/exits.
 */
export function computeRankImpact(candidates: readonly RankCandidate[], topK: number): {
  movers: RankMover[];
  enteredTopCount: number;
  leftTopCount: number;
  totalChanged: number;
} {
  const active = candidates.filter(c => c.rawScore > 0 || c.effectiveScore > 0);
  const rawOrder = [...active].sort((a, b) => b.rawScore - a.rawScore || a.id.localeCompare(b.id));
  const effOrder = [...active].sort((a, b) => b.effectiveScore - a.effectiveScore || a.id.localeCompare(b.id));

  const rawRankMap = new Map<string, number>();
  rawOrder.forEach((c, i) => rawRankMap.set(c.id, i + 1));
  const effRankMap = new Map<string, number>();
  effOrder.forEach((c, i) => effRankMap.set(c.id, i + 1));

  const movers: RankMover[] = [];
  let enteredTopCount = 0;
  let leftTopCount = 0;
  let totalChanged = 0;

  for (const c of active) {
    const rawRank = rawRankMap.get(c.id)!;
    const effectiveRank = effRankMap.get(c.id)!;
    const deltaRank = rawRank - effectiveRank;
    const entered = rawRank > topK && effectiveRank <= topK;
    const left = rawRank <= topK && effectiveRank > topK;
    if (entered) enteredTopCount++;
    if (left) leftTopCount++;
    if (deltaRank !== 0) {
      totalChanged++;
      if (rawRank <= topK || effectiveRank <= topK) {
        movers.push({
          id: c.id,
          title: c.title,
          subtitle: c.subtitle,
          rawRank,
          effectiveRank,
          deltaRank,
          topChange: entered ? 'entered' : left ? 'left' : null,
          rawScore: c.rawScore,
          effectiveScore: c.effectiveScore,
        });
      }
    }
  }

  movers.sort((a, b) => Math.abs(b.deltaRank) - Math.abs(a.deltaRank) || a.effectiveRank - b.effectiveRank);
  return { movers: movers.slice(0, 30), enteredTopCount, leftTopCount, totalChanged };
}

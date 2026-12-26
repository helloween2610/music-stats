import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDashboardKpi,
  computeRankImpact,
  durationBucketOf,
  safePct,
} from '../../../shared/bonus-dashboard-math.ts';

test('D01 & KPI math: Sleep/Read separated as coefficient reduction (R=1000, B=120, S=35, L=15, I=20 => coeff=50, P=20, N=+100, E=1050)', () => {
  const kpi = computeDashboardKpi({
    rawMilli: 1_000_000,
    rawDurationMs: 300_000_000,
    bonusMilli: 120_000,
    bonusDurationMs: 36_000_000,
    sleepMilli: 35_000,
    sleepDurationMs: 10_500_000,
    readMilli: 15_000,
    readDurationMs: 4_500_000,
    inactivityMilli: 20_000,
    inactivityDurationMs: 6_000_000,
  });
  assert.equal(kpi.coeffReductionMilli, 50_000);
  assert.equal(kpi.penaltyMilli, 20_000);
  assert.equal(kpi.netMilli, 100_000);
  assert.equal(kpi.effectiveNetMilli, 1_050_000);
  assert.equal(kpi.bonusInflationPlaysPct, 12);
  assert.equal(kpi.coeffReductionPlaysPct, 5);
  assert.equal(kpi.penaltyRatioPlaysPct, 2);
  assert.equal(kpi.netAdjustmentPlaysPct, 10);
});

test('D02: R=0 with Inactivity in period => negative net, null ratios, no divide-by-zero', () => {
  const kpi = computeDashboardKpi({
    rawMilli: 0,
    rawDurationMs: 0,
    bonusMilli: 0,
    bonusDurationMs: 0,
    sleepMilli: 0,
    sleepDurationMs: 0,
    readMilli: 0,
    readDurationMs: 0,
    inactivityMilli: 400,
    inactivityDurationMs: 120_000,
  });
  assert.equal(kpi.penaltyMilli, 400);
  assert.equal(kpi.netMilli, -400);
  assert.equal(kpi.bonusInflationPlaysPct, null);
  assert.equal(kpi.penaltyRatioPlaysPct, null);
  assert.equal(kpi.netAdjustmentPlaysPct, null);
  assert.equal(safePct(100, 0), null);
});

test('Duration bucketing covers all 6 buckets including missing', () => {
  assert.equal(durationBucketOf(0), 'missing');
  assert.equal(durationBucketOf(null), 'missing');
  assert.equal(durationBucketOf(89), 'lt90');
  assert.equal(durationBucketOf(90), '90_179');
  assert.equal(durationBucketOf(179), '90_179');
  assert.equal(durationBucketOf(180), '180_359');
  assert.equal(durationBucketOf(359), '180_359');
  assert.equal(durationBucketOf(360), '360_599');
  assert.equal(durationBucketOf(599), '360_599');
  assert.equal(durationBucketOf(600), 'gte600');
});

test('D03: Fair rank impact detects entered/left Top K and deltaRank accurately', () => {
  const impact = computeRankImpact([
    { id: 't1', title: 'Track 1', rawScore: 100, effectiveScore: 95 },
    { id: 't2', title: 'Track 2', rawScore: 98, effectiveScore: 105 },
    { id: 't3', title: 'Track 3', rawScore: 90, effectiveScore: 110 },
  ], 2);
  // Raw order: t1 (#1), t2 (#2), t3 (#3)
  // Eff order: t3 (#1), t2 (#2), t1 (#3)
  assert.equal(impact.enteredTopCount, 1); // t3 entered Top 2
  assert.equal(impact.leftTopCount, 1); // t1 left Top 2
  assert.equal(impact.totalChanged, 2);
  const t3 = impact.movers.find(m => m.id === 't3');
  const t1 = impact.movers.find(m => m.id === 't1');
  assert.equal(t3?.deltaRank, 2);
  assert.equal(t3?.topChange, 'entered');
  assert.equal(t1?.deltaRank, -2);
  assert.equal(t1?.topChange, 'left');
});

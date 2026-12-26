import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';

const { code } = await transform(readFileSync('src/lib/rank-attribution.ts', 'utf8'), { loader: 'ts', format: 'esm' });
const {
  computeRankAttribution,
  getCachedRankAttribution,
  clearRankAttributionCache,
  CURRENT_PERIOD_KEY,
} = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

test('#18 -> #12 produces +6 (up), and #12 -> #18 produces -6 (down)', () => {
  const up = computeRankAttribution({
    entityType: 'song',
    entityId: 'S1',
    title: 'Song A',
    metric: 'points',
    preset: '1m',
    currentRank: 12,
    entityHistory: [{ period: 'T11/26', rank: 18 }],
    todayYm: '2026-12',
  });
  assert.equal(up.startRank, 18);
  assert.equal(up.endRank, 12);
  assert.equal(up.rankDelta, 6);
  assert.equal(up.statusKind, 'up');

  const down = computeRankAttribution({
    entityType: 'song',
    entityId: 'S1',
    title: 'Song A',
    metric: 'points',
    preset: '1m',
    currentRank: 18,
    entityHistory: [{ period: 'T11/26', rank: 12 }],
    todayYm: '2026-12',
  });
  assert.equal(down.rankDelta, -6);
  assert.equal(down.statusKind, 'down');
});

test('outside Top K -> #86 does NOT fabricate a fake #301 delta', () => {
  const res = computeRankAttribution({
    entityType: 'song',
    entityId: 'S2',
    title: 'New Entrant',
    metric: 'points',
    preset: '1m',
    currentRank: 86,
    entityHistory: [],
    peers: [{ id: 'P1', title: 'Peer', currentRank: 1, history: [{ period: 'T11/26', rank: 1 }] }],
    rankScopeLimit: 100,
    todayYm: '2026-12',
  });
  assert.equal(res.startRank, null);
  assert.equal(res.endRank, 86);
  assert.equal(res.rankDelta, null);
  assert.equal(res.statusKind, 'entered');
  assert.match(res.summaryNote, /Top 100/);
});

test('same snapshot or single snapshot returns insufficient / sameSnapshot state', () => {
  const single = computeRankAttribution({
    entityType: 'song',
    entityId: 'S3',
    title: 'Only Current',
    metric: 'points',
    preset: '1m',
    currentRank: 5,
    entityHistory: [],
    todayYm: '2026-12',
  });
  assert.equal(single.insufficientSnapshots, true);
  assert.equal(single.rankDelta, null);

  const same = computeRankAttribution({
    entityType: 'song',
    entityId: 'S3',
    title: 'Same Period',
    metric: 'points',
    preset: 'custom',
    customStartPeriod: 'T11/26',
    customEndPeriod: 'T11/26',
    currentRank: 5,
    entityHistory: [{ period: 'T10/26', rank: 8 }, { period: 'T11/26', rank: 6 }],
    todayYm: '2026-12',
  });
  assert.equal(same.sameSnapshot, true);
  assert.equal(same.rankDelta, null);
});

test('revoked bonuses and undated baseline events never inflate active totals', () => {
  const res = computeRankAttribution({
    entityType: 'song',
    entityId: 'S4',
    title: 'Bonus Song',
    metric: 'points',
    preset: '1m',
    currentRank: 10,
    entityHistory: [{ period: 'T11/26', rank: 14 }],
    monthlyListening: [
      { month: '2026-11', plays: 10, minutes: 40 }, // before start cutoff (excluded)
      { month: '2026-12', plays: 6, minutes: 24 },  // inside (2026-11, 2026-12]
    ],
    bonusEvents: [
      { id: 'e1', rule: 'intentional_start', localDate: '2026-12-05', bonusMilliPlays: 500, bonusDurationMs: 120000 },
      { id: 'e2', rule: 'intentional_start', localDate: '2026-12-06', bonusMilliPlays: 500, bonusDurationMs: 120000, revokedAt: '2026-12-07T00:00:00Z' },
      { id: 'e3', rule: 'daily_loyalty', localDate: '2026-11-30', bonusMilliPlays: 100, bonusDurationMs: 30000 }, // on start boundary (excluded)
      { id: 'e4', rule: 'daily_loyalty', bonusMilliPlays: 1000, bonusDurationMs: 60000 }, // undated baseline (excluded)
    ],
    todayYm: '2026-12',
  });
  assert.equal(res.listeningInRange.plays, 6);
  assert.equal(res.listeningInRange.minutes, 24);
  assert.equal(res.bonusSummary.activeCount, 1);
  assert.equal(res.bonusSummary.revokedCount, 1);
  assert.equal(res.bonusSummary.activeTotalPlays, 0.5);
  assert.equal(res.bonusSummary.categories.length, 1);
  assert.equal(res.bonusSummary.categories[0].revokedPlays, 0.5);
});

test('entity with positive listening that still drops rank explains peer competition, not low plays', () => {
  const res = computeRankAttribution({
    entityType: 'song',
    entityId: 'ME',
    title: 'My Song',
    metric: 'points',
    preset: '1m',
    currentRank: 15,
    entityHistory: [{ period: 'T11/26', rank: 12 }],
    monthlyListening: [{ month: '2026-12', plays: 5, minutes: 20 }],
    peers: [
      { id: 'P1', title: 'Surging Peer 1', currentRank: 10, history: [{ period: 'T11/26', rank: 20 }] },
      { id: 'P2', title: 'Surging Peer 2', currentRank: 14, history: [{ period: 'T11/26', rank: 19 }] },
      { id: 'P3', title: 'Dropped Peer', currentRank: 18, history: [{ period: 'T11/26', rank: 11 }] },
    ],
    todayYm: '2026-12',
  });
  assert.equal(res.rankDelta, -3);
  assert.equal(res.crossovers.passedByTotal, 2);
  assert.equal(res.crossovers.passedTotal, 1);
  assert.match(res.summaryNote, /đối thủ/i);
  assert.doesNotMatch(res.summaryNote, /Không có lượt nghe/i);
});

test('pure hours/plays metric flags bonusAppliesToMetric=false and adds limitation note', () => {
  const res = computeRankAttribution({
    entityType: 'artist',
    entityId: 'Aephanemer',
    title: 'Aephanemer',
    metric: 'hours',
    preset: '1m',
    currentRank: 3,
    entityHistory: [{ period: 'T11/26', rank: 4 }],
    todayYm: '2026-12',
  });
  assert.equal(res.bonusAppliesToMetric, false);
  assert.ok(res.evidenceLimitations.some(line => line.includes('Giờ nghe')));
});

test('LRU cache returns hit for identical key and recomputes on revision change', () => {
  clearRankAttributionCache();
  let calls = 0;
  const compute = () => {
    calls++;
    return computeRankAttribution({
      entityType: 'song',
      entityId: 'S1',
      title: 'Song A',
      metric: 'points',
      preset: '1m',
      currentRank: 10,
      entityHistory: [{ period: 'T11/26', rank: 12 }],
      todayYm: '2026-12',
    });
  };
  const a = getCachedRankAttribution(`song|S1|T11/26|${CURRENT_PERIOD_KEY}|v1`, compute);
  const b = getCachedRankAttribution(`song|S1|T11/26|${CURRENT_PERIOD_KEY}|v1`, compute);
  assert.equal(a, b);
  assert.equal(calls, 1);
  getCachedRankAttribution(`song|S1|T11/26|${CURRENT_PERIOD_KEY}|v2`, compute);
  assert.equal(calls, 2);
});

test('holdersAtEndRank lists current and past items that held endRank with period ranges', () => {
  const res = computeRankAttribution({
    entityType: 'song',
    entityId: 'ME',
    title: 'A Bolt of Blazing Gold',
    metric: 'points',
    preset: '1m',
    currentRank: 25,
    entityHistory: [{ period: 'T11/25', rank: 25 }, { period: 'T11/26', rank: 25 }],
    peers: [
      { id: 'ME', title: 'A Bolt of Blazing Gold', currentRank: 25, history: [{ period: 'T11/25', rank: 25 }, { period: 'T11/26', rank: 25 }] },
      { id: 'P1', title: 'Pure as Snow', currentRank: 27, history: [{ period: 'T09/26', rank: 25 }, { period: 'T10/26', rank: 25 }] },
      { id: 'P2', title: 'Par-delà', currentRank: 23, history: [{ period: 'T08/26', rank: 25 }] },
      { id: 'P3', title: 'Never 25', currentRank: 10, history: [{ period: 'T11/26', rank: 10 }] },
    ],
    todayYm: '2026-12',
  });
  assert.equal(res.holdersAtEndRank.rank, 25);
  assert.equal(res.holdersAtEndRank.total, 3);
  assert.deepEqual(res.holdersAtEndRank.items.map(h => [h.id, h.periodRange]), [
    ['ME', 'T11/25 → Hiện tại'],
    ['P1', 'T09/26 → T10/26'],
    ['P2', 'T08/26'],
  ]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCurrentAffinity,
  shiftYmd,
} from '../../../shared/current-affinity.ts';

function makePlaysForTrack({
  trackId,
  asOf,
  w30Total,
  w30Days,
  p30Total,
  lastOffsetDays = 0,
  startReason = 'selected_play',
  rankWeight = 1,
}) {
  const rows = [];
  let seq = 1;
  // Distribute w30Total across w30Days ending at (asOf - lastOffsetDays)
  for (let i = 0; i < w30Total; i++) {
    const dayIdx = i < w30Days ? i : 0;
    const playDate = shiftYmd(asOf, -(lastOffsetDays + dayIdx));
    rows.push({
      id: `${trackId}:w:${seq++}`,
      trackId,
      title: `Track ${trackId}`,
      artist: 'Aephanemer',
      persistentId: `pid-${trackId}`,
      durationSeconds: 300,
      playDate,
      playedAt: Date.parse(`${playDate}T12:00:00Z`) / 1000 + i,
      completedAt: Date.parse(`${playDate}T12:05:00Z`) / 1000 + i,
      startReason,
      rankWeight,
    });
  }
  for (let i = 0; i < p30Total; i++) {
    const playDate = shiftYmd(asOf, -(30 + (i % 25)));
    rows.push({
      id: `${trackId}:p:${seq++}`,
      trackId,
      title: `Track ${trackId}`,
      artist: 'Aephanemer',
      persistentId: `pid-${trackId}`,
      durationSeconds: 300,
      playDate,
      playedAt: Date.parse(`${playDate}T12:00:00Z`) / 1000 + i,
      completedAt: Date.parse(`${playDate}T12:05:00Z`) / 1000 + i,
      startReason,
      rankWeight,
    });
  }
  return rows;
}

test('F56 acceptance: n=15, a=10, g=0, p=15, 100% intentional -> 91.7; missing intent -> 89.6', () => {
  const asOf = '2026-12-25';
  const fullIntentPlays = makePlaysForTrack({
    trackId: 't1',
    asOf,
    w30Total: 15,
    w30Days: 10,
    p30Total: 15,
    lastOffsetDays: 0,
    startReason: 'selected_play',
  });
  const resFull = buildCurrentAffinity(asOf, fullIntentPlays);
  assert.equal(resFull.ranked.length, 1);
  assert.equal(resFull.ranked[0].displayScore, 91.7);
  assert.equal(resFull.ranked[0].isEstimated, false);
  assert.equal(resFull.ranked[0].usedWeight, 100);

  const noIntentPlays = makePlaysForTrack({
    trackId: 't1',
    asOf,
    w30Total: 15,
    w30Days: 10,
    p30Total: 15,
    lastOffsetDays: 0,
    startReason: null,
  });
  const resNoIntent = buildCurrentAffinity(asOf, noIntentPlays);
  assert.equal(resNoIntent.ranked.length, 1);
  assert.equal(resNoIntent.ranked[0].displayScore, 89.6);
  assert.equal(resNoIntent.ranked[0].isEstimated, true);
  assert.equal(resNoIntent.ranked[0].usedWeight, 80);
});

test('F56 T05 & day shift: future D+1 plays do not alter D; advancing D increases g and lowers score', () => {
  const asOf = '2026-12-20';
  const basePlays = makePlaysForTrack({
    trackId: 't2',
    asOf,
    w30Total: 6,
    w30Days: 4,
    p30Total: 2,
    lastOffsetDays: 0,
    startReason: 'selected_play',
  });
  const before = buildCurrentAffinity(asOf, basePlays).ranked[0];

  const withFuture = [
    ...basePlays,
    {
      id: 'future-1',
      trackId: 't2',
      title: 'Track t2',
      artist: 'Aephanemer',
      playDate: '2026-12-21',
      startReason: 'selected_play',
    },
  ];
  const afterFuture = buildCurrentAffinity(asOf, withFuture).ranked[0];
  assert.equal(afterFuture.score, before.score);
  assert.equal(afterFuture.n, before.n);

  const nextDay = buildCurrentAffinity('2026-12-21', basePlays).ranked[0];
  assert.equal(nextDay.g, 1);
  assert.ok(nextDay.score < before.score);
});

test('F56 eligibility, companion retention & newly-noted separation', () => {
  const asOf = '2026-12-25';
  const plays = [
    ...makePlaysForTrack({
      trackId: 'one-day',
      asOf,
      w30Total: 4,
      w30Days: 1,
      p30Total: 0,
      lastOffsetDays: 0,
    }),
    ...makePlaysForTrack({
      trackId: 'companion',
      asOf,
      w30Total: 5,
      w30Days: 3,
      p30Total: 1,
      lastOffsetDays: 0,
      rankWeight: 0.5,
    }),
  ];
  const res = buildCurrentAffinity(asOf, plays);
  assert.equal(res.ranked.length, 1);
  assert.equal(res.ranked[0].trackId, 'companion');
  assert.equal(res.ranked[0].isCompanion, true);
  assert.equal(res.companionCount, 1);
  assert.equal(res.newlyNoted.length, 1);
  assert.equal(res.newlyNoted[0].trackId, 'one-day');
});

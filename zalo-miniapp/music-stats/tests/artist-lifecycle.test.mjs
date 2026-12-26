import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArtistLifecycleTimeline,
  evaluateArtistLifecycleAt,
} from '../../../shared/artist-lifecycle.ts';

test('F61 acceptance: 4 tracks on same day create only 1 active day', () => {
  const points = [
    { date: '2026-06-10', trackKey: 't1', plays: 1 },
    { date: '2026-06-10', trackKey: 't2', plays: 1 },
    { date: '2026-06-10', trackKey: 't3', plays: 1 },
    { date: '2026-06-10', trackKey: 't4', plays: 1 },
  ];
  const snap = evaluateArtistLifecycleAt(points, '2026-06-10');
  assert.equal(snap?.a, 1);
  assert.equal(snap?.n, 4);
  assert.equal(snap?.distinctTracksW30, 4);
});

test('F61 acceptance: 5/10 plays (50% share) does NOT trigger Dominance when global W30 < 30', () => {
  const points = [
    { date: '2026-06-01', trackKey: 't1', plays: 1 },
    { date: '2026-06-03', trackKey: 't1', plays: 1 },
    { date: '2026-06-05', trackKey: 't2', plays: 1 },
    { date: '2026-06-07', trackKey: 't2', plays: 1 },
    { date: '2026-06-09', trackKey: 't3', plays: 1 },
  ];
  const globalDailyPlays = [
    { date: '2026-06-01', plays: 2 },
    { date: '2026-06-03', plays: 2 },
    { date: '2026-06-05', plays: 2 },
    { date: '2026-06-07', plays: 2 },
    { date: '2026-06-09', plays: 2 },
  ]; // globalW30 = 10 < 30
  const snap = evaluateArtistLifecycleAt(points, '2026-06-10', { globalDailyPlays });
  assert.notEqual(snap?.state, 'dominance');
  assert.equal(snap?.globalW30, 10);
});

test('F61 acceptance: 2 peak periods separated by Dormancy count as 2 separate peak runs', () => {
  const points = [
    // Peak 1 in Jan 2026 (18 plays across 6 days, 3 tracks)
    { date: '2026-01-01', trackKey: 't1', plays: 3 },
    { date: '2026-01-03', trackKey: 't2', plays: 3 },
    { date: '2026-01-05', trackKey: 't3', plays: 3 },
    { date: '2026-01-07', trackKey: 't1', plays: 3 },
    { date: '2026-01-09', trackKey: 't2', plays: 3 },
    { date: '2026-01-11', trackKey: 't3', plays: 3 },
    // > 90 days dormancy, then Peak 2 in Jun 2026 (21 plays across 7 days, 3 tracks)
    { date: '2026-06-01', trackKey: 't1', plays: 3 },
    { date: '2026-06-03', trackKey: 't2', plays: 3 },
    { date: '2026-06-05', trackKey: 't3', plays: 3 },
    { date: '2026-06-07', trackKey: 't1', plays: 3 },
    { date: '2026-06-09', trackKey: 't2', plays: 3 },
    { date: '2026-06-11', trackKey: 't3', plays: 3 },
    { date: '2026-06-13', trackKey: 't1', plays: 3 },
  ];
  const tl = buildArtistLifecycleTimeline(points, '2026-06-20');
  assert.equal(tl.peakPeriodCount, 2);
  assert.ok(tl.intervals.some(i => i.state === 'dormant'));
});

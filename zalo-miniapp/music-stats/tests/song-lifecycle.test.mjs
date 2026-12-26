import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSongLifecycleTimeline,
  evaluateSongLifecycleAt,
} from '../../../shared/song-lifecycle.ts';
import { shiftYmd } from '../../../shared/current-affinity.ts';

test('F49 acceptance: g=89 (Cooling) vs g=90 (Dormant) produce distinct states', () => {
  const plays = [
    { date: '2026-01-01', plays: 2 },
    { date: '2026-01-10', plays: 2 },
  ];
  const day89 = shiftYmd('2026-01-10', 89);
  const day90 = shiftYmd('2026-01-10', 90);

  const s89 = evaluateSongLifecycleAt(plays, day89);
  const s90 = evaluateSongLifecycleAt(plays, day90);

  assert.equal(s89?.g, 89);
  assert.equal(s89?.state, 'cooling');
  assert.equal(s90?.g, 90);
  assert.equal(s90?.state, 'dormant');
});

test('F49 acceptance: 1 play after 100-day gap with >=3 prior plays enters Revival', () => {
  const plays = [
    { date: '2025-10-01', plays: 2 },
    { date: '2025-10-05', plays: 1 },
    { date: '2026-01-13', plays: 1 }, // 100 days after 2025-10-05
  ];
  const snap = evaluateSongLifecycleAt(plays, '2026-01-15');
  assert.equal(snap?.state, 'revival');
  assert.equal(snap?.anchorDate, '2026-01-13');

  const tl = buildSongLifecycleTimeline(plays, '2026-01-15');
  assert.equal(tl.current?.state, 'revival');
  assert.ok(tl.intervals.some(i => i.state === 'dormant'));
  assert.equal(tl.intervals[tl.intervals.length - 1].state, 'revival');
});

test('F49 acceptance: 5 new plays after asOf D must not change past Peak at D', () => {
  const asOf = '2026-06-15';
  const basePlays = [
    { date: '2026-04-01', plays: 1 },
    { date: '2026-05-20', plays: 2 },
    { date: '2026-05-25', plays: 2 },
    { date: '2026-06-02', plays: 2 },
    { date: '2026-06-10', plays: 2 },
  ]; // W30=8, a=4, P30=0 -> Peak
  const before = evaluateSongLifecycleAt(basePlays, asOf);
  assert.equal(before?.state, 'peak');

  const withFuture = [
    ...basePlays,
    { date: '2026-06-16', plays: 5 },
    { date: '2026-06-17', plays: 5 },
  ];
  const after = evaluateSongLifecycleAt(withFuture, asOf);
  assert.equal(after?.state, 'peak');
  assert.equal(after?.n, before?.n);
  assert.equal(after?.maxW30UpToDate, before?.maxW30UpToDate);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';

const { code } = await transform(readFileSync('src/lib/day-replay.ts', 'utf8'), { loader: 'ts', format: 'esm' });
const {
  buildDayReplay,
  buildReplayQueueSlice,
  DEFAULT_DAY_REPLAY_FILTERS,
  shiftDateMonths,
} = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const BASE_TS = Math.floor(Date.parse('2026-12-21T08:00:00+07:00') / 1000);

test('A -> B -> A -> C preserves all 4 occurrences in exact order without deduplicating repeats', () => {
  const res = buildDayReplay('2026-12-21', [
    { id: 4, trackId: 'C', title: 'Song C', artist: 'Art', persistentId: 'PC', durationSeconds: 200, playedAt: BASE_TS + 900, playDate: '2026-12-21' },
    { id: 1, trackId: 'A', title: 'Song A', artist: 'Art', persistentId: 'PA', durationSeconds: 240, playedAt: BASE_TS, playDate: '2026-12-21' },
    { id: 3, trackId: 'A', title: 'Song A', artist: 'Art', persistentId: 'PA', durationSeconds: 240, playedAt: BASE_TS + 600, playDate: '2026-12-21' },
    { id: 2, trackId: 'B', title: 'Song B', artist: 'Art', persistentId: 'PB', durationSeconds: 210, playedAt: BASE_TS + 300, playDate: '2026-12-21' },
  ]);

  assert.deepEqual(res.ordered.map(x => x.trackId), ['A', 'B', 'A', 'C']);
  assert.equal(res.summary.totalPlays, 4);
  assert.equal(res.summary.distinctTracks, 3);
  assert.equal(res.summary.repeatCount, 1);

  // Play from index 1 => B -> A -> C (full) and B -> A -> C (dedupe)
  const slice = buildReplayQueueSlice(res.ordered, 1);
  assert.deepEqual(slice.playable.map(x => x.trackId), ['B', 'A', 'C']);

  // Play from index 0 with dedupe=true => A -> B -> C (skips repeated A)
  const deduped = buildReplayQueueSlice(res.ordered, 0, { dedupe: true });
  assert.deepEqual(deduped.playable.map(x => x.trackId), ['A', 'B', 'C']);
});

test('timestamp ties are flagged and undated/count-only rows go to unordered section', () => {
  const res = buildDayReplay('2026-12-21', [
    { id: 1, trackId: 'A', title: 'Tie 1', artist: 'Art', persistentId: 'PA', playedAt: BASE_TS, playDate: '2026-12-21' },
    { id: 2, trackId: 'B', title: 'Tie 2', artist: 'Art', persistentId: 'PB', playedAt: BASE_TS, playDate: '2026-12-21' },
    { id: 3, trackId: 'C', title: 'Count Only', artist: 'Art', persistentId: 'PC', playedAt: null, completedAt: null, playDate: '2026-12-21' },
  ]);

  assert.equal(res.ordered.length, 2);
  assert.equal(res.ordered[0].timestampTie, true);
  assert.equal(res.ordered[1].timestampTie, true);
  assert.equal(res.summary.hasTimestampTies, true);
  assert.equal(res.unordered.length, 1);
  assert.equal(res.unordered[0].trackId, 'C');
  assert.equal(res.unordered[0].localTimeLabel, '—');
});

test('Sleep/Read default OFF excludes them while Unknown stays ON with unknown context label', () => {
  const raw = [
    { id: 1, trackId: 'N', title: 'Normal', artist: 'Art', persistentId: 'PN', playedAt: BASE_TS, context: 'normal' },
    { id: 2, trackId: 'S', title: 'Sleep Song', artist: 'Art', persistentId: 'PS', playedAt: BASE_TS + 100, context: 'sleep' },
    { id: 3, trackId: 'R', title: 'Read Song', artist: 'Art', persistentId: 'PR', playedAt: BASE_TS + 200, context: 'read' },
    { id: 4, trackId: 'U', title: 'Unknown', artist: 'Art', persistentId: 'PU', playedAt: BASE_TS + 300, context: null },
  ];
  const def = buildDayReplay('2026-12-21', raw, DEFAULT_DAY_REPLAY_FILTERS);
  assert.deepEqual(def.ordered.map(x => x.trackId), ['N', 'U']);
  assert.equal(def.ordered[1].context, 'unknown');

  const withAll = buildDayReplay('2026-12-21', raw, { includeSleep: true, includeRead: true, includeUnknown: true });
  assert.deepEqual(withAll.ordered.map(x => x.trackId), ['N', 'S', 'R', 'U']);
});

test('visual time-gap grouping splits sessions at >= 30 minutes and shiftDateMonths clamps correctly', () => {
  const res = buildDayReplay('2026-12-21', [
    { id: 1, trackId: 'A', title: 'Morning 1', artist: 'Art', persistentId: 'PA', playedAt: BASE_TS },
    { id: 2, trackId: 'B', title: 'Morning 2', artist: 'Art', persistentId: 'PB', playedAt: BASE_TS + 300 },
    { id: 3, trackId: 'C', title: 'Afternoon', artist: 'Art', persistentId: 'PC', playedAt: BASE_TS + 3600 },
  ]);
  assert.equal(res.sessions.length, 2);
  assert.equal(res.sessions[0].isTimeInferred, true);
  assert.equal(res.sessions[0].items.length, 2);
  assert.equal(res.sessions[1].items.length, 1);

  assert.equal(shiftDateMonths('2026-12-21', -12), '2025-12-21');
  assert.equal(shiftDateMonths('2026-03-31', -1), '2026-02-28');
});

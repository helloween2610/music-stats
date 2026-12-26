import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOnThisDay, onThisDayTargetDates } from '../../../shared/on-this-day.ts';

test('F82: computes exact previous-year ISO dates, leap-day 29/02 only on leap years, respects detailed history start', () => {
  assert.deepEqual(onThisDayTargetDates('2026-12-25'), ['2025-12-25', '2024-12-25']);
  assert.deepEqual(onThisDayTargetDates('2026-01-01'), ['2025-01-01']);
  // 29/02 only checks leap years; never substitutes 28/02
  assert.deepEqual(onThisDayTargetDates('2028-02-29', '2020-01-01'), ['2024-02-29', '2020-02-29']);
  assert.deepEqual(onThisDayTargetDates('2028-02-29', '2024-04-01'), []);
});

test('F82: builds yearly cards sorted newest first, preserves true repeats, tie-breaks by duration then ID, marks first-listen vs first-recorded', () => {
  const plays = [
    // 2025-12-25: Track A played twice (true repeat), Track B played once (longer)
    { id: 1, trackId: 'TR01', title: 'Song A', artist: 'Xandria', persistentId: 'P1', durationSeconds: 200, playedAt: 1766640000, playDate: '2025-12-25', firstPlayDate: '2025-12-25', baselinePlays: 0 },
    { id: 2, trackId: 'TR01', title: 'Song A', artist: 'Xandria', persistentId: 'P1', durationSeconds: 200, playedAt: 1766640300, playDate: '2025-12-25', firstPlayDate: '2025-12-25', baselinePlays: 0 },
    { id: 3, trackId: 'TR02', title: 'Song B', artist: 'Epica', persistentId: null, durationSeconds: 500, playedAt: null, playDate: '2025-12-25', firstPlayDate: '2025-12-25', baselinePlays: 12 },
    // 2024-12-25: 1 play
    { id: 4, trackId: 'TR03', title: 'Song C', artist: 'Wintersun', persistentId: 'P3', durationSeconds: 300, playedAt: 1735100000, playDate: '2024-12-25', firstPlayDate: '2024-05-01', baselinePlays: 0 },
    // Unrelated date should be ignored
    { id: 5, trackId: 'TR09', title: 'Wrong Day', artist: 'Other', persistentId: 'P9', durationSeconds: 180, playedAt: 1766550000, playDate: '2025-12-24', firstPlayDate: '2025-12-24', baselinePlays: 0 },
  ];

  const res = buildOnThisDay('2026-12-25', plays);
  assert.equal(res.years.length, 2);
  assert.equal(res.years[0].year, 2025);
  assert.equal(res.years[1].year, 2024);

  const y2025 = res.years[0];
  assert.equal(y2025.playCount, 3);
  assert.equal(y2025.distinctTracks, 2);
  assert.equal(y2025.orderedPlays.length, 3); // keeps both occurrences of Song A
  assert.equal(y2025.playableCount, 2);
  assert.equal(y2025.unplayableCount, 1);
  assert.equal(y2025.missingTimeCount, 1);
  assert.equal(y2025.topArtist?.name, 'Xandria');
  assert.equal(y2025.topTracks[0].trackId, 'TR01');
  assert.equal(y2025.topTracks[0].firstTag, 'first-listen');
  assert.equal(y2025.topTracks[1].trackId, 'TR02');
  assert.equal(y2025.topTracks[1].firstTag, 'first-recorded');
});

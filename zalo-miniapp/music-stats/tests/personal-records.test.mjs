import test from 'node:test';
import assert from 'node:assert/strict';
import { computePersonalRecords } from '../../../shared/personal-records.ts';

test('F71 acceptance: #95 -> off -> off -> #80 yields 1 comeback after 2 months; missing middle month breaks streak', () => {
  const snapshots = [
    { period: '2026-01', rank: 95, trackId: 't1', label: 'Ghost Love Score', artist: 'Nightwish', album: 'Once', durationSeconds: 602, releaseYear: 2004, dateAdded: '2024-01-01' },
    { period: '2026-04', rank: 80, trackId: 't1', label: 'Ghost Love Score', artist: 'Nightwish', album: 'Once', durationSeconds: 602, releaseYear: 2004, dateAdded: '2024-01-01' },
  ];

  // All 4 months complete -> 2026-02 and 2026-03 are verified off-chart (>100)
  const complete = computePersonalRecords({
    snapshots,
    presentPeriods: ['2026-01', '2026-02', '2026-03', '2026-04'],
  });
  assert.equal(complete.byKey.longestComebackMonths.value, 2);
  assert.equal(complete.byKey.mostReEntries.value, 1);

  // Missing 2026-02 breaks the comeback chain
  const broken = computePersonalRecords({
    snapshots,
    presentPeriods: ['2026-01', '2026-03', '2026-04'],
  });
  assert.equal(broken.byKey.longestComebackMonths.value, null);
  assert.equal(broken.byKey.mostReEntries.value, null);
});

test('F71: preserves ties, ignores missing release year, computes wait-to-#1, artist count, album rate & biggest jump', () => {
  const snapshots = [
    { period: '2026-05', rank: 1, trackId: 'a', label: 'Old Classic', artist: 'Epica', album: 'Design', durationSeconds: 600, releaseYear: 1995, dateAdded: '2025-05-31' },
    { period: '2026-05', rank: 5, trackId: 'b', label: 'Long Epic B', artist: 'Epica', album: 'Design', durationSeconds: 600, releaseYear: null, dateAdded: '2025-01-01' },
    { period: '2026-05', rank: 40, trackId: 'c', label: 'Climber', artist: 'Epica', album: 'Design', durationSeconds: 250, releaseYear: 2020, dateAdded: '2025-01-01' },
    { period: '2026-06', rank: 1, trackId: 'd', label: 'No Year No1', artist: 'Xandria', album: 'Sacrificium', durationSeconds: 300, releaseYear: null, dateAdded: '2026-01-01' },
    { period: '2026-06', rank: 12, trackId: 'c', label: 'Climber', artist: 'Epica', album: 'Design', durationSeconds: 250, releaseYear: 2020, dateAdded: '2025-01-01' },
  ];

  const res = computePersonalRecords({
    snapshots,
    presentPeriods: ['2026-05', '2026-06'],
    albumTrackCounts: { 'epica\u001fdesign': 4 },
  });

  // Both 'a' and 'b' tied at 600s in Top 10
  assert.equal(res.byKey.longestTop10Track.value, 600);
  assert.equal(res.byKey.longestTop10Track.holders.length, 2);

  // Oldest #1 is 1995 (ignores null year on 'd')
  assert.equal(res.byKey.oldestNo1Track.value, 1995);

  // Wait to #1: 2025-05-31 -> 2026-05-31 = 365 days
  assert.equal(res.byKey.longestWaitToNo1.value, 365);

  // Epica had 3 tracks in Top 100 in 2026-05
  assert.equal(res.byKey.mostTop100ByArtistInPeriod.value, 3);

  // Album Design: 3/4 = 75%
  assert.equal(res.byKey.highestAlbumTop100Rate.value, 75);

  // Biggest jump: #40 -> #12 = +28
  assert.equal(res.byKey.biggestMonthlyJump.value, 28);
});

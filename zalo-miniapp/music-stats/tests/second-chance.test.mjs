import test from 'node:test';
import assert from 'node:assert/strict';
import { addDaysYmd, buildSecondChance } from '../../../shared/second-chance.ts';

test('F78: filters playable non-disliked 1-play >=30d tracks and excludes baseline > 0', () => {
  const asOf = '2026-12-25';
  const res = buildSecondChance(asOf, [
    {
      trackId: 'ok-1',
      title: 'Eligible',
      artist: 'Xandria',
      persistentId: 'pid-1',
      canonicalPlayCount: 1,
      baselinePlays: 0,
      onlyPlayDate: '2026-11-20', // 35d ago
      albumFiveStarOthersCount: 2,
      firstPlayContext: 'work',
    },
    {
      trackId: 'too-recent',
      title: 'Too Recent',
      artist: 'Xandria',
      persistentId: 'pid-2',
      canonicalPlayCount: 1,
      onlyPlayDate: '2026-12-01', // 24d ago
    },
    {
      trackId: 'has-baseline',
      title: 'Has Baseline',
      artist: 'Epica',
      persistentId: 'pid-3',
      canonicalPlayCount: 1,
      baselinePlays: 4,
      onlyPlayDate: '2026-08-01',
    },
    {
      trackId: 'two-plays',
      title: 'Two Plays',
      artist: 'Epica',
      persistentId: 'pid-4',
      canonicalPlayCount: 2,
      onlyPlayDate: '2026-08-01',
    },
    {
      trackId: 'disliked',
      title: 'Disliked',
      artist: 'Epica',
      persistentId: 'pid-5',
      disliked: true,
      canonicalPlayCount: 1,
      onlyPlayDate: '2026-08-01',
    },
  ]);

  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].trackId, 'ok-1');
  assert.equal(res.items[0].priority, 50); // 30 + 20
  assert.equal(res.items[0].reasons.length, 2);
});

test('F78 acceptance: dedupes retries, respects max 2 per artist, hidden stays hidden & snooze 30d works', () => {
  const asOf = '2026-12-25';
  const base = [
    { trackId: 'a1', title: 'A1', artist: 'Aephanemer', persistentId: 'p1', canonicalPlayCount: 1, onlyPlayDate: '2026-05-01', artistInTop20_90d: true },
    { trackId: 'a1', title: 'A1 retry', artist: 'Aephanemer', persistentId: 'p1', canonicalPlayCount: 1, onlyPlayDate: '2026-05-01', artistInTop20_90d: true },
    { trackId: 'a2', title: 'A2', artist: 'Aephanemer', persistentId: 'p2', canonicalPlayCount: 1, onlyPlayDate: '2026-06-01', artistInTop20_90d: true },
    { trackId: 'a3', title: 'A3', artist: 'Aephanemer', persistentId: 'p3', canonicalPlayCount: 1, onlyPlayDate: '2026-07-01', artistInTop20_90d: true },
    { trackId: 'b1', title: 'B1', artist: 'Wintersun', persistentId: 'p4', canonicalPlayCount: 1, onlyPlayDate: '2026-06-01' },
    { trackId: 'c1', title: 'C1', artist: 'MONO', persistentId: 'p5', canonicalPlayCount: 1, onlyPlayDate: '2026-06-01' },
  ];

  const res = buildSecondChance(asOf, base, {
    hiddenTrackIds: ['b1'],
    snoozedUntilByTrackId: { c1: addDaysYmd(asOf, 30) },
  });

  // a1 deduped, a3 capped by max 2 per artist, b1 hidden, c1 snoozed
  assert.deepEqual(
    res.items.map(i => i.trackId),
    ['a1', 'a2'],
  );
  assert.equal(res.hiddenItems.length, 1);
  assert.equal(res.hiddenItems[0].trackId, 'b1');
  assert.equal(res.snoozedCount, 1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';

const { code } = await transform(readFileSync('src/lib/second-listen.ts', 'utf8'), { loader: 'ts', format: 'esm' });
const {
  computeSecondListenCandidates,
  buildSecondListenQueue,
  getCachedSecondListen,
  clearSecondListenCache,
} = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const DAY = 86400000;
const HOUR = 3600000;
const NOW = Date.parse('2026-12-21T12:00:00Z');

function makeTrack(overrides = {}) {
  return {
    id: 'T1',
    title: 'Long Epic Song',
    artist: 'Band A',
    album: 'Album 1',
    persistentId: 'PID1',
    durationSeconds: 540, // 9 minutes — must NOT be penalized
    dateAddedMs: NOW - 10 * DAY,
    lastPlayedMs: NOW - 3 * DAY,
    inLibrary: true,
    disliked: false,
    archived: false,
    noRating: false,
    stopRating: false,
    baselinePlays: 0,
    loggedCanonicalPlays: 1,
    nonSleepCompletedPlays: 1,
    sleepOrReadPlays: 0,
    intentionalStartCount: 1,
    albumFavorite: false,
    ...overrides,
  };
}

test('eligible track (count=1, age=10d, lastPlayed=3d, normal complete) passes; count=4, disliked, noRating, <48h excluded', () => {
  const res = computeSecondListenCandidates([
    makeTrack({ id: 'OK', title: 'Eligible' }),
    makeTrack({ id: 'STOP', title: 'Stop Rating Still Eligible', stopRating: true }),
    makeTrack({ id: 'TOO_MANY', loggedCanonicalPlays: 4, nonSleepCompletedPlays: 4 }),
    makeTrack({ id: 'DISLIKED', disliked: true }),
    makeTrack({ id: 'NO_RATING', noRating: true }),
    makeTrack({ id: 'TOO_RECENT', lastPlayedMs: NOW - 12 * HOUR }),
    makeTrack({ id: 'TOO_OLD', dateAddedMs: NOW - 200 * DAY }),
  ], { nowMs: NOW });

  assert.deepEqual(res.candidates.map(c => c.id).sort(), ['OK', 'STOP']);
});

test('track with 100 baseline plays + 1 new play is NOT treated as played once', () => {
  const res = computeSecondListenCandidates([
    makeTrack({ id: 'HIGH_BASE', baselinePlays: 100, loggedCanonicalPlays: 1, totalCanonicalPlays: 1 }),
    makeTrack({ id: 'MISSING_BASE', baselinePlays: undefined, loggedCanonicalPlays: 1 }),
  ], { nowMs: NOW });
  assert.equal(res.candidates.length, 0);
});

test('sleep-only, read-only, unproven completion, and confirmed 2+ intentional starts are excluded; aliases deduped', () => {
  const res = computeSecondListenCandidates([
    makeTrack({ id: 'SLEEP_ONLY', nonSleepCompletedPlays: 0, sleepOrReadPlays: 1 }),
    makeTrack({ id: 'UNKNOWN_COMPLETE', nonSleepCompletedPlays: null, sleepOrReadPlays: 0 }),
    makeTrack({ id: 'REPLAYED_INTENTIONAL', loggedCanonicalPlays: 2, nonSleepCompletedPlays: 2, intentionalStartCount: 2 }),
    makeTrack({ id: 'ALIAS_1', canonicalId: 'CANON_X', title: 'Orig' }),
    makeTrack({ id: 'ALIAS_2', canonicalId: 'CANON_X', title: 'Remaster' }),
  ], { nowMs: NOW });
  assert.deepEqual(res.candidates.map(c => c.id), ['ALIAS_1']);
});

test('queue enforces soft max 2 per album/artist and fits whole songs inside 20-minute cap', () => {
  const tracks = [
    makeTrack({ id: 'A1', artist: 'Band A', album: 'Alb 1', durationSeconds: 480, albumFavorite: true }),
    makeTrack({ id: 'A2', artist: 'Band A', album: 'Alb 1', durationSeconds: 420, albumFavorite: true }),
    makeTrack({ id: 'A3', artist: 'Band A', album: 'Alb 1', durationSeconds: 360, albumFavorite: true }),
    makeTrack({ id: 'B1', artist: 'Band B', album: 'Alb 2', durationSeconds: 300 }),
    makeTrack({ id: 'C1', artist: 'Band C', album: 'Alb 3', durationSeconds: 300 }),
    makeTrack({ id: 'D1', artist: 'Band D', album: 'Alb 4', durationSeconds: 300 }),
  ];
  const { candidates } = computeSecondListenCandidates(tracks, { nowMs: NOW });
  const q5 = buildSecondListenQueue(candidates, { count: 5 });
  assert.equal(q5.length, 5);
  assert.equal(q5.filter(t => t.artist === 'Band A').length, 2);

  // 20 minutes = 1200s -> A1 (480) + A2 (420) + B1 (300) = 1200s exact whole songs
  const q20 = buildSecondListenQueue(candidates, { minutes: 20 });
  const totalSec = q20.reduce((sum, t) => sum + t.durationSeconds, 0);
  assert.ok(totalSec <= 1200);
  assert.ok(q20.length >= 2);
});

test('adding 4th canonical play removes candidate after recompute, and cache invalidates on key change', () => {
  clearSecondListenCache();
  let calls = 0;
  const first = getCachedSecondListen('rev1', () => {
    calls++;
    return computeSecondListenCandidates([makeTrack({ id: 'X', loggedCanonicalPlays: 3, nonSleepCompletedPlays: 3 })], { nowMs: NOW });
  });
  assert.equal(first.candidates.length, 1);

  const hit = getCachedSecondListen('rev1', () => {
    calls++;
    return computeSecondListenCandidates([], { nowMs: NOW });
  });
  assert.equal(hit, first);
  assert.equal(calls, 1);

  const afterPlay4 = getCachedSecondListen('rev2', () => {
    calls++;
    return computeSecondListenCandidates([makeTrack({ id: 'X', loggedCanonicalPlays: 4, nonSleepCompletedPlays: 4 })], { nowMs: NOW });
  });
  assert.equal(afterPlay4.candidates.length, 0);
  assert.equal(calls, 2);
});

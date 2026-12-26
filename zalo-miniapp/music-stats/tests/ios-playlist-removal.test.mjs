import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';

const { code } = await transform(readFileSync('src/lib/ios-playlist-removal.ts', 'utf8'), { loader: 'ts', format: 'esm' });
const { createIosPlaylistRemovalTracker } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

function makeSnapshot(count, omitIds = new Set()) {
  const playlists = [];
  for (let i = 1; i <= count; i++) {
    const id = `PL${i}`;
    if (omitIds.has(id)) continue;
    playlists.push({ id, name: `Playlist ${i}`, folder: '01_CREATIVE', path: '01_CREATIVE', items: [] });
  }
  return { source: 'iOS Media Library', folders: ['01_CREATIVE'], playlists, tracks: {} };
}

test('requires 2 consecutive healthy scans separated by minConfirmGapMs before removing a deleted playlist', () => {
  const tracker = createIosPlaylistRemovalTracker({ minConfirmGapMs: 2500 });
  const current = makeSnapshot(100);
  const nativeMissing1 = makeSnapshot(100, new Set(['PL42']));

  // Scan #1: marks pending (1 strike), does NOT remove yet
  const scan1 = tracker.reconcile(nativeMissing1, current, 10_000);
  assert.equal(scan1.healthyScan, true);
  assert.equal(scan1.confirmedRemovedIds.size, 0);
  assert.equal(scan1.pendingCount, 1);
  assert.equal(scan1.prunedCurrent.playlists.length, 100);

  // Duplicate burst 500ms later (< minConfirmGapMs): still NOT removed
  const burst = tracker.reconcile(nativeMissing1, current, 10_500);
  assert.equal(burst.confirmedRemovedIds.size, 0);
  assert.equal(burst.pendingCount, 1);

  // Scan #2 after 4000ms (>= minConfirmGapMs): confirms removal of PL42
  const scan2 = tracker.reconcile(nativeMissing1, current, 14_000);
  assert.equal(scan2.healthyScan, true);
  assert.deepEqual([...scan2.confirmedRemovedIds], ['PL42']);
  assert.equal(scan2.pendingCount, 0);
  assert.equal(scan2.prunedCurrent.playlists.length, 99);
  assert.ok(!scan2.prunedCurrent.playlists.some(p => p.id === 'PL42'));
});

test('clears pending strike immediately if the playlist reappears on scan #2', () => {
  const tracker = createIosPlaylistRemovalTracker({ minConfirmGapMs: 2500 });
  const current = makeSnapshot(100);
  const nativeMissing1 = makeSnapshot(100, new Set(['PL7']));

  const scan1 = tracker.reconcile(nativeMissing1, current, 10_000);
  assert.equal(scan1.pendingCount, 1);

  // Playlist reappears on scan #2 -> strike cleared, 0 removed
  const scan2 = tracker.reconcile(current, current, 14_000);
  assert.equal(scan2.healthyScan, true);
  assert.equal(scan2.confirmedRemovedIds.size, 0);
  assert.equal(scan2.pendingCount, 0);

  // If it goes missing again later, it must start fresh at strike #1
  const scan3 = tracker.reconcile(nativeMissing1, current, 20_000);
  assert.equal(scan3.confirmedRemovedIds.size, 0);
  assert.equal(scan3.pendingCount, 1);
});

test('rejects laggy/truncated MPMediaQuery captures (e.g. 68 of 386) and resets pending strikes', () => {
  const tracker = createIosPlaylistRemovalTracker({ minConfirmGapMs: 2500 });
  const current = makeSnapshot(386);
  const nativeMissing1 = makeSnapshot(386, new Set(['PL10']));

  // First record a valid pending strike on PL10
  const scan1 = tracker.reconcile(nativeMissing1, current, 10_000);
  assert.equal(scan1.pendingCount, 1);

  // Laggy partial scan returns only 68 playlists -> rejected, strikes cleared, nothing removed
  const truncated = makeSnapshot(68);
  const scan2 = tracker.reconcile(truncated, current, 15_000);
  assert.equal(scan2.healthyScan, false);
  assert.equal(scan2.confirmedRemovedIds.size, 0);
  assert.equal(scan2.pendingCount, 0);
  assert.equal(scan2.prunedCurrent.playlists.length, 386);

  // Next healthy scan missing PL10 must start over at strike #1 (not immediately delete!)
  const scan3 = tracker.reconcile(nativeMissing1, current, 20_000);
  assert.equal(scan3.confirmedRemovedIds.size, 0);
  assert.equal(scan3.pendingCount, 1);
});

test('matches decimal/hex persistent IDs and normalized names safely', () => {
  const tracker = createIosPlaylistRemovalTracker({ minConfirmGapMs: 2500 });
  const current = {
    source: 'iOS Media Library',
    folders: ['01_CREATIVE'],
    playlists: [
      { id: '255', name: 'Test One', folder: '01_CREATIVE', path: '01_CREATIVE', items: [] },
      { id: 'PL2', name: 'Test Two', folder: '01_CREATIVE', path: '01_CREATIVE', items: [] },
    ],
    tracks: {},
  };
  // Native reports 'ff' (hex for 255) -> must be treated as PRESENT, not missing!
  const native = {
    source: 'iOS Media Library',
    folders: ['01_CREATIVE'],
    playlists: [
      { id: 'ff', name: 'Test One Renamed', folder: '01_CREATIVE', path: '01_CREATIVE', items: [] },
      { id: 'PL2', name: 'Test Two', folder: '01_CREATIVE', path: '01_CREATIVE', items: [] },
    ],
    tracks: {},
  };
  const res = tracker.reconcile(native, current, 10_000);
  assert.equal(res.healthyScan, true);
  assert.equal(res.pendingCount, 0);
  assert.equal(res.confirmedRemovedIds.size, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';

const { code } = await transform(readFileSync('src/lib/playlist-overlap.ts', 'utf8'), { loader: 'ts', format: 'esm' });
const { computePlaylistOverlap, getCachedPlaylistOverlap, clearPlaylistOverlapCache } = await import(
  'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
);

function makeTrack(id, title, artist = 'Artist', persistentId = id) {
  return { title, artist, persistentId };
}

function makeSnapshot(playlists, tracks) {
  return { source: 'test', folders: [...new Set(playlists.map(p => p.folder))], playlists, tracks };
}

test('spec fixture: A=50, B=70, common=40 => Jaccard 50%, containment 80%, onlyA=10, onlyB=30', () => {
  const tracks = {};
  const aItems = [];
  const bItems = [];
  for (let i = 1; i <= 80; i++) {
    tracks[`T${i}`] = makeTrack(`T${i}`, `Song ${i}`);
    if (i <= 50) aItems.push(`T${i}`);
    if (i > 10 && i <= 80) bItems.push(`T${i}`);
  }
  const pA = { id: 'A', name: 'Playlist A', folder: '01', path: '01', items: aItems };
  const pB = { id: 'B', name: 'Playlist B', folder: '01', path: '01', items: bItems };
  const res = computePlaylistOverlap(pA, makeSnapshot([pA, pB], tracks));
  assert.equal(res.distinctTrackCount, 50);
  assert.equal(res.sharedTrackCount, 40);
  assert.equal(res.uniqueTracks.length, 10);
  assert.equal(res.topMatches.length, 1);
  assert.equal(res.topMatches[0].commonCount, 40);
  assert.equal(res.topMatches[0].unionCount, 80);
  assert.equal(res.topMatches[0].jaccardPct, 50);
  assert.equal(res.topMatches[0].containmentPct, 80);
  const pair = res.getPairDetail('B');
  assert.equal(pair.common.length, 40);
  assert.equal(pair.onlyHere.length, 10);
  assert.equal(pair.onlyThere.length, 30);
});

test('identical=100%, disjoint=excluded(0%), empty=N/A, and duplicate rows do not inflate cardinality', () => {
  const tracks = {
    T1: makeTrack('T1', 'One'),
    T2: makeTrack('T2', 'Two'),
    T3: makeTrack('T3', 'Three'),
  };
  const pA = { id: 'A', name: 'A', folder: 'F1', path: 'F1', items: ['T1', 'T1', 'T2'] };
  const pSame = { id: 'B', name: 'Same', folder: 'F1', path: 'F1', items: ['T1', 'T2', 'T2'] };
  const pDisjoint = { id: 'C', name: 'Disjoint', folder: 'F1', path: 'F1', items: ['T3'] };
  const res = computePlaylistOverlap(pA, makeSnapshot([pA, pSame, pDisjoint], tracks));
  assert.equal(res.distinctTrackCount, 2);
  assert.equal(res.topMatches.length, 1);
  assert.equal(res.topMatches[0].playlist.id, 'B');
  assert.equal(res.topMatches[0].jaccardPct, 100);
  assert.equal(res.uniqueTracks.length, 0);

  const pEmpty = { id: 'E', name: 'Empty', folder: 'F1', path: 'F1', items: [] };
  const emptyRes = computePlaylistOverlap(pEmpty, makeSnapshot([pEmpty, pA], tracks));
  assert.equal(emptyRes.distinctTrackCount, 0);
  assert.equal(emptyRes.topMatches.length, 0);
  assert.equal(emptyRes.uniqueTracks.length, 0);
});

test('canonical alias resolution unifies remaster IDs without merging unrelated same-title tracks', () => {
  const tracks = {
    ORIG: makeTrack('ORIG', 'Song X', 'Band A', 'PID1'),
    REMASTER: makeTrack('REMASTER', 'Song X (Remaster)', 'Band A', 'PID2'),
    OTHER: makeTrack('OTHER', 'Song X', 'Band B', 'PID3'),
  };
  const pA = { id: 'A', name: 'A', folder: 'F1', path: 'F1', items: ['ORIG'] };
  const pB = { id: 'B', name: 'B', folder: 'F1', path: 'F1', items: ['REMASTER'] };
  const pC = { id: 'C', name: 'C', folder: 'F1', path: 'F1', items: ['OTHER'] };
  const aliasMap = { ORIG: 'TR100', REMASTER: 'TR100', OTHER: 'TR200' };
  const res = computePlaylistOverlap(pA, makeSnapshot([pA, pB, pC], tracks), {
    resolveIdentity: (_track, itemId) => ({ key: `tr:${aliasMap[itemId]}`, trackId: aliasMap[itemId], verified: true }),
  });
  assert.equal(res.topMatches.length, 1);
  assert.equal(res.topMatches[0].playlist.id, 'B');
  assert.equal(res.topMatches[0].jaccardPct, 100);
});

test('100% containment with low Jaccard when B is much larger, and scope=folder updates unique count', () => {
  const tracks = {};
  for (let i = 1; i <= 20; i++) tracks[`T${i}`] = makeTrack(`T${i}`, `S${i}`);
  const pSmall = { id: 'S', name: 'Small', folder: 'F1', path: 'F1', items: ['T1', 'T2'] };
  const pBigOtherFolder = { id: 'BIG', name: 'Big', folder: 'F2', path: 'F2', items: Object.keys(tracks) };
  const snap = makeSnapshot([pSmall, pBigOtherFolder], tracks);

  const allRes = computePlaylistOverlap(pSmall, snap, { scope: 'all' });
  assert.equal(allRes.topMatches[0].containmentPct, 100);
  assert.equal(allRes.topMatches[0].jaccardPct, 10); // 2 / 20 = 10%
  assert.equal(allRes.uniqueTracks.length, 0);

  const folderRes = computePlaylistOverlap(pSmall, snap, { scope: 'folder' });
  assert.equal(folderRes.eligiblePlaylistCount, 0);
  assert.equal(folderRes.topMatches.length, 0);
  assert.equal(folderRes.uniqueTracks.length, 2);
});

test('cache returns hit on same key and recomputes when roster revision key changes', () => {
  clearPlaylistOverlapCache();
  let calls = 0;
  const tracks = { T1: makeTrack('T1', 'One') };
  const pA = { id: 'A', name: 'A', folder: 'F1', path: 'F1', items: ['T1'] };
  const first = getCachedPlaylistOverlap('A|all|rev1', () => {
    calls++;
    return computePlaylistOverlap(pA, makeSnapshot([pA], tracks));
  });
  const second = getCachedPlaylistOverlap('A|all|rev1', () => {
    calls++;
    return computePlaylistOverlap(pA, makeSnapshot([pA], tracks));
  });
  assert.equal(first, second);
  assert.equal(calls, 1);

  const third = getCachedPlaylistOverlap('A|all|rev2', () => {
    calls++;
    return computePlaylistOverlap(pA, makeSnapshot([pA], tracks));
  });
  assert.notEqual(third, first);
  assert.equal(calls, 2);
});

test('sorts by commonCount DESC first, then jaccardPct DESC', () => {
  const tracks = {};
  for (let i = 1; i <= 25; i++) tracks[`T${i}`] = makeTrack(`T${i}`, `S${i}`);
  const pCur = { id: 'CUR', name: 'Cur', folder: 'F1', path: 'F1', items: ['T1', 'T2', 'T3', 'T4', 'T5'] };
  const pSmall1Common = { id: 'SMALL', name: 'Small', folder: 'F1', path: 'F1', items: ['T1', 'T6'] }; // 1 common, 16.7%
  const pLarge2Common = { id: 'LARGE', name: 'Large', folder: 'F1', path: 'F1', items: ['T1', 'T2', ...Array.from({ length: 18 }, (_, i) => `T${i + 6}`)] }; // 2 common, 8.7%
  const res = computePlaylistOverlap(pCur, makeSnapshot([pCur, pSmall1Common, pLarge2Common], tracks));
  assert.deepEqual(res.topMatches.map(m => m.playlist.id), ['LARGE', 'SMALL']);
});

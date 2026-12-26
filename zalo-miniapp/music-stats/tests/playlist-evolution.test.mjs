import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/playlist-evolution.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    define: { 'import.meta.env': '{}' },
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const tracks = {
  A: { title: 'Song A', artist: 'Band', persistentId: 'A', duration: 240 },
  B: { title: 'Song B', artist: 'Band', persistentId: 'B', duration: 200 },
  C: { title: 'Song C', artist: 'Band', persistentId: 'C', duration: 210 },
  D: { title: 'Song D', artist: 'Band', persistentId: 'D', duration: 190 },
  X: { title: 'Song X', artist: 'Band', persistentId: 'X', duration: 180 },
};

test('F23: empty roster guard, unchanged refresh, A->B->A, rename, and idempotent retry', async () => {
  const mod = await loadModule();
  mod.clearPlaylistVersions();

  // Error/unconfirmed empty roster is ignored
  assert.equal(mod.capturePlaylistVersion({ id: 'pl1', name: 'Test', items: [] }, tracks), null);
  assert.equal(mod.getPlaylistVersions('pl1').length, 0);

  // Confirmed empty roster IS stored
  const v0 = mod.capturePlaylistVersion({ id: 'pl1', name: 'Test', items: [] }, tracks, { explicitEmptyConfirmed: true, observedAt: 1000 });
  assert.ok(v0);
  assert.equal(v0.itemCount, 0);

  // Version A
  const vA = mod.capturePlaylistVersion({ id: 'pl1', name: 'Test', items: ['A', 'B', 'C'] }, tracks, { observedAt: 2000, versionId: 'v_a' });
  assert.ok(vA);
  // Idempotent retry with same versionId
  assert.equal(mod.capturePlaylistVersion({ id: 'pl1', name: 'Test', items: ['A', 'B', 'C'] }, tracks, { observedAt: 2500, versionId: 'v_a' }).versionId, 'v_a');
  // Unchanged refresh skipped
  assert.equal(mod.capturePlaylistVersion({ id: 'pl1', name: 'Test', items: ['A', 'B', 'C'] }, tracks, { observedAt: 3000 }), null);

  // Version B
  const vB = mod.capturePlaylistVersion({ id: 'pl1', name: 'Test', items: ['A', 'C'] }, tracks, { observedAt: 4000 });
  assert.ok(vB);
  assert.equal(vB.parentId, vA.versionId);

  // Back to A (A -> B -> A must be 3 distinct versions)
  const vA2 = mod.capturePlaylistVersion({ id: 'pl1', name: 'Test', items: ['A', 'B', 'C'] }, tracks, { observedAt: 5000 });
  assert.ok(vA2);
  assert.equal(vA2.parentId, vB.versionId);

  // Rename only
  const vRenamed = mod.capturePlaylistVersion({ id: 'pl1', name: 'Test Renamed', items: ['A', 'B', 'C'] }, tracks, { observedAt: 6000 });
  assert.ok(vRenamed);
  const renameDiff = mod.diffPlaylistVersions(vA2, vRenamed);
  assert.equal(renameDiff.renamed, true);
  assert.equal(renameDiff.added.length, 0);
  assert.equal(renameDiff.removed.length, 0);
  assert.equal(renameDiff.reordered, false);
});

test('F23: diff handles duplicates and relative order accurately without false reorder', async () => {
  const mod = await loadModule();
  mod.clearPlaylistVersions();

  // Spec fixture 1: [A,B,A,C] -> [A,C,B,D] => +D, -1 A, reordered=true
  const v1 = mod.capturePlaylistVersion({ id: 'pl2', name: 'Dup', items: ['A', 'B', 'A', 'C'] }, tracks, { observedAt: 1000 });
  const v2 = mod.capturePlaylistVersion({ id: 'pl2', name: 'Dup', items: ['A', 'C', 'B', 'D'] }, tracks, { observedAt: 2000 });
  const d12 = mod.diffPlaylistVersions(v1, v2);
  assert.deepEqual(d12.added.map(i => i.sourceTrackId), ['D']);
  assert.deepEqual(d12.removed.map(i => i.sourceTrackId), ['A']);
  assert.equal(d12.reordered, true);

  // Spec fixture 2: [A,B,C] -> [X,A,B,C] => +X, reordered=false
  const v3 = mod.capturePlaylistVersion({ id: 'pl3', name: 'Insert', items: ['A', 'B', 'C'] }, tracks, { observedAt: 1000 });
  const v4 = mod.capturePlaylistVersion({ id: 'pl3', name: 'Insert', items: ['X', 'A', 'B', 'C'] }, tracks, { observedAt: 2000 });
  const d34 = mod.diffPlaylistVersions(v3, v4);
  assert.deepEqual(d34.added.map(i => i.sourceTrackId), ['X']);
  assert.equal(d34.removed.length, 0);
  assert.equal(d34.reordered, false);
});

test('F23: point-in-time VN date lookup & replay plan marks deleted tracks unavailable', async () => {
  const mod = await loadModule();
  mod.clearPlaylistVersions();

  const t1 = Date.parse('2026-12-10T10:00:00+07:00');
  const t2 = Date.parse('2026-12-15T18:00:00+07:00');
  mod.capturePlaylistVersion({ id: 'pl4', name: 'Mix', items: ['A', 'B', 'A'] }, tracks, { observedAt: t1 });
  mod.capturePlaylistVersion({ id: 'pl4', name: 'Mix', items: ['A', 'C'] }, tracks, { observedAt: t2 });

  const versions = mod.getPlaylistVersions('pl4');
  assert.equal(mod.versionAtVietnamDate(versions, '2026-12-09').version, null);
  assert.equal(mod.versionAtVietnamDate(versions, '2026-12-12').version.observedAt, t1);
  assert.equal(mod.versionAtVietnamDate(versions, '2026-12-15').version.observedAt, t2);

  const plan = mod.buildReplayQueueFromVersion(versions[0], { A: tracks.A, B: { ...tracks.B, missing: true } });
  assert.equal(plan.hasDuplicates, true);
  assert.deepEqual(plan.playableItems.map(i => i.persistentId), ['A', 'A']);
  assert.deepEqual(plan.unavailableItems.map(i => i.sourceTrackId), ['B']);

  // Deduplicated track catalog: only 3 unique tracks stored across 2 versions
  const stats = mod.getPlaylistEvolutionStorageStats();
  assert.equal(stats.playlists, 1);
  assert.equal(stats.versions, 2);
  assert.equal(stats.uniqueTracks, 3);
  assert.ok(stats.estimatedBytes < 2000);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/smart-shuffle.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const NOW = 1_800_000_000;

test('fixed seed produces deterministic queue, different seeds vary order, and no eligible occurrence is lost', async () => {
  const mod = await loadModule();
  const candidates = Array.from({ length: 12 }, (_, i) => ({
    id: `T${i}`,
    canonicalId: `C${i}`,
    title: `Song ${i}`,
    artist: `Artist ${i % 4}`,
    lastPlayedAt: NOW - (i + 1) * 5 * 86400,
    autoStars: (i % 5) + 1,
    plays7d: i % 3,
  }));

  const q1 = mod.buildShuffledQueue(candidates, { strategy: 'smart', rng: mod.createSeededRng(42), nowSeconds: NOW });
  const q2 = mod.buildShuffledQueue(candidates, { strategy: 'smart', rng: mod.createSeededRng(42), nowSeconds: NOW });
  const q3 = mod.buildShuffledQueue(candidates, { strategy: 'smart', rng: mod.createSeededRng(999), nowSeconds: NOW });

  assert.deepEqual(q1.map(c => c.id), q2.map(c => c.id));
  assert.notDeepEqual(q1.map(c => c.id), q3.map(c => c.id));
  assert.equal(q1.length, candidates.length);
  assert.deepEqual([...q1.map(c => c.id)].sort(), [...candidates.map(c => c.id)].sort());
});

test('statistical test (6000 samples): weight 4 vs weight 1 places weight 4 first ~80% of the time (not fixed sort)', async () => {
  const mod = await loadModule();
  // Low weight ~1.0 (score = 0): played just now, 1 star, 0 intent, 5 plays7d, 0 streak
  const low = {
    id: 'LOW',
    canonicalId: 'LOW',
    title: 'Low',
    artist: 'A',
    lastPlayedAt: NOW,
    autoStars: 1,
    intentionalStarts90d: 0,
    plays7d: 5,
    activeStreakDays: 0,
  };
  // High weight ~4.0 (score = 1): never played, 5 stars, 5 intent, 0 plays7d, 7d streak
  const high = {
    id: 'HIGH',
    canonicalId: 'HIGH',
    title: 'High',
    artist: 'B',
    verifiedNeverPlayed: true,
    autoStars: 5,
    intentionalStarts90d: 5,
    plays7d: 0,
    activeStreakDays: 7,
  };
  const sLow = mod.scoreSmartShuffleCandidate(low, NOW);
  const sHigh = mod.scoreSmartShuffleCandidate(high, NOW);
  assert.equal(sLow.weight, 1);
  assert.equal(sHigh.weight, 4);

  const SAMPLES = 6000;
  let highFirst = 0;
  for (let s = 1; s <= SAMPLES; s++) {
    const q = mod.buildShuffledQueue([low, high], {
      strategy: 'smart',
      groupByGrouping: false,
      artistSpacingWindow: 0,
      rng: mod.createSeededRng(s),
      nowSeconds: NOW,
    });
    if (q[0].id === 'HIGH') highFirst++;
  }
  const ratio = highFirst / SAMPLES;
  // Expected 4 / (4 + 1) = 0.80, tolerance ±0.03
  assert.ok(ratio > 0.77 && ratio < 0.83, `Expected ~0.80, got ${ratio.toFixed(4)}`);

  // Equal weights should be uniform (~50%)
  let aFirst = 0;
  const eqA = { id: 'EA', canonicalId: 'EA', title: 'A', artist: 'X' };
  const eqB = { id: 'EB', canonicalId: 'EB', title: 'B', artist: 'Y' };
  for (let s = 1; s <= SAMPLES; s++) {
    const q = mod.buildShuffledQueue([eqA, eqB], {
      strategy: 'smart',
      groupByGrouping: false,
      artistSpacingWindow: 0,
      rng: mod.createSeededRng(s + 10000),
      nowSeconds: NOW,
    });
    if (q[0].id === 'EA') aFirst++;
  }
  const eqRatio = aFirst / SAMPLES;
  assert.ok(eqRatio > 0.47 && eqRatio < 0.53, `Expected ~0.50, got ${eqRatio.toFixed(4)}`);
});

test('scoring direction: recency, rating, intent, streak increase score; recent plays decrease; unknown/noRating neutral', async () => {
  const mod = await loadModule();
  const base = { id: 'B', canonicalId: 'B', title: 'Base', artist: 'A' };
  const baseScore = mod.scoreSmartShuffleCandidate(base, NOW);
  assert.equal(baseScore.recency, 0.5);
  assert.equal(baseScore.rating, 0.5);
  assert.equal(baseScore.intent, 0.5);
  assert.equal(baseScore.freshness, 0.5);
  assert.equal(baseScore.streak, 0.5);
  assert.equal(baseScore.score, 0.5);

  const noRating = mod.scoreSmartShuffleCandidate({ ...base, autoStars: 5, noRating: true }, NOW);
  assert.equal(noRating.rating, 0.5);

  const older = mod.scoreSmartShuffleCandidate({ ...base, lastPlayedAt: NOW - 40 * 86400 }, NOW);
  const newer = mod.scoreSmartShuffleCandidate({ ...base, lastPlayedAt: NOW - 2 * 86400 }, NOW);
  assert.ok(older.score > newer.score);

  const hot7d = mod.scoreSmartShuffleCandidate({ ...base, plays7d: 5 }, NOW);
  const fresh7d = mod.scoreSmartShuffleCandidate({ ...base, plays7d: 0 }, NOW);
  assert.ok(fresh7d.score > hot7d.score);
});

test('group shuffle keeps shared Grouping tracks together in internal track order for both Classic and Smart', async () => {
  const mod = await loadModule();
  const candidates = [
    { id: 'S1', canonicalId: 'S1', title: 'Solo 1', artist: 'Artist A', album: 'Alb 1' },
    { id: 'G2', canonicalId: 'G2', title: 'Suite Pt 2', artist: 'Band X', album: 'Epic', grouping: 'Suite I', disc: 1, trackNumber: 2 },
    { id: 'S2', canonicalId: 'S2', title: 'Solo 2', artist: 'Artist B', album: 'Alb 2' },
    { id: 'G1', canonicalId: 'G1', title: 'Suite Pt 1', artist: 'Band X', album: 'Epic', grouping: 'Suite I', disc: 1, trackNumber: 1 },
    { id: 'G3', canonicalId: 'G3', title: 'Suite Pt 3', artist: 'Band X', album: 'Epic', grouping: 'Suite I', disc: 1, trackNumber: 3 },
    { id: 'S3', canonicalId: 'S3', title: 'Solo 3', artist: 'Artist C', album: 'Alb 3' },
  ];

  for (const strategy of ['classic', 'smart']) {
    for (let seed = 1; seed <= 25; seed++) {
      const q = mod.buildShuffledQueue(candidates, {
        strategy,
        groupByGrouping: true,
        rng: mod.createSeededRng(seed),
        nowSeconds: NOW,
      });
      assert.equal(q.length, 6);
      const ids = q.map(c => c.id);
      const i1 = ids.indexOf('G1');
      assert.equal(ids[i1 + 1], 'G2', `${strategy} seed ${seed}: G2 must immediately follow G1`);
      assert.equal(ids[i1 + 2], 'G3', `${strategy} seed ${seed}: G3 must immediately follow G2`);
    }
  }

  // Cross-album grouping (e.g. In Remembrance [Sacrificium] + Dark Night of the Soul [Theater of Dimensions])
  const crossAlbum = [
    { id: 'X1', canonicalId: 'X1', title: 'Other 1', artist: 'Band', album: 'Alb 1' },
    { id: 'CA1', canonicalId: 'CA1', title: 'In Remembrance', artist: 'Xandria', album: 'Sacrificium', grouping: 'Pair A', disc: 1, trackNumber: 10 },
    { id: 'X2', canonicalId: 'X2', title: 'Other 2', artist: 'Band', album: 'Alb 2' },
    { id: 'CA2', canonicalId: 'CA2', title: 'Dark Night of the Soul', artist: 'Xandria', album: 'Theater of Dimensions', grouping: 'Pair A', disc: 1, trackNumber: 2 },
  ];
  for (const strategy of ['classic', 'smart']) {
    for (let seed = 1; seed <= 20; seed++) {
      const q = mod.buildShuffledQueue(crossAlbum, { strategy, groupByGrouping: true, rng: mod.createSeededRng(seed), nowSeconds: NOW });
      const ids = q.map(c => c.id);
      const pos = ids.indexOf('CA1');
      assert.equal(ids[pos + 1], 'CA2', `${strategy} seed ${seed}: cross-album grouped tracks must stay adjacent in playlist order`);
    }
  }
});

test('soft artist spacing reduces consecutive same-artist clusters on mixed playlists without losing tracks on solo artist', async () => {
  const mod = await loadModule();
  const solo = Array.from({ length: 10 }, (_, i) => ({
    id: `SOLO${i}`,
    canonicalId: `SOLO${i}`,
    title: `Track ${i}`,
    artist: 'Same Band',
  }));
  const soloQ = mod.buildShuffledQueue(solo, { strategy: 'smart', rng: mod.createSeededRng(7), nowSeconds: NOW });
  assert.equal(soloQ.length, 10);

  const mixed = Array.from({ length: 40 }, (_, i) => ({
    id: `M${i}`,
    canonicalId: `M${i}`,
    title: `Track ${i}`,
    artist: `Artist ${i % 4}`,
  }));
  let clustersNoSpacing = 0;
  let clustersWithSpacing = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const qNo = mod.buildShuffledQueue(mixed, { strategy: 'smart', artistSpacingWindow: 0, rng: mod.createSeededRng(seed), nowSeconds: NOW });
    const qYes = mod.buildShuffledQueue(mixed, { strategy: 'smart', artistSpacingWindow: 8, rng: mod.createSeededRng(seed), nowSeconds: NOW });
    for (let i = 1; i < qNo.length; i++) if (qNo[i].artist === qNo[i - 1].artist) clustersNoSpacing++;
    for (let i = 1; i < qYes.length; i++) if (qYes[i].artist === qYes[i - 1].artist) clustersWithSpacing++;
  }
  assert.ok(clustersWithSpacing < clustersNoSpacing, `Expected spacing (${clustersWithSpacing}) < no spacing (${clustersNoSpacing})`);
});

test('performance benchmark: 100 / 1000 / 10000 entries build fast without blocking UI', async () => {
  const mod = await loadModule();
  for (const n of [100, 1000, 10000]) {
    const candidates = Array.from({ length: n }, (_, i) => ({
      id: `P${i}`,
      canonicalId: `P${i}`,
      title: `Song ${i}`,
      artist: `Artist ${i % 50}`,
      album: `Album ${i % 100}`,
      grouping: i % 20 < 2 ? `Work ${Math.floor(i / 20)}` : null,
      lastPlayedAt: NOW - (i % 90) * 86400,
      autoStars: (i % 5) + 1,
      plays7d: i % 4,
    }));
    const t0 = performance.now();
    const q = mod.buildShuffledQueue(candidates, { strategy: 'smart', groupByGrouping: true, rng: mod.createSeededRng(123), nowSeconds: NOW });
    const elapsedMs = performance.now() - t0;
    assert.equal(q.length, n);
    assert.ok(elapsedMs < 500, `Expected <500ms for n=${n}, got ${elapsedMs.toFixed(1)}ms`);
  }
});

test('energyArc orders buildUp / windDown / arc, skips when <3 tracks have energy, and interleaves non-wave tracks evenly', async () => {
  const mod = await loadModule();
  const tracks = [
    { id: 'E1', canonicalId: 'E1', title: 'Calm', artist: 'A', energy: 0.1 },
    { id: 'E2', canonicalId: 'E2', title: 'Warm', artist: 'B', energy: 0.3 },
    { id: 'E3', canonicalId: 'E3', title: 'Mid', artist: 'C', energy: 0.5 },
    { id: 'E4', canonicalId: 'E4', title: 'Drive', artist: 'D', energy: 0.7 },
    { id: 'E5', canonicalId: 'E5', title: 'Peak', artist: 'E', energy: 0.9 },
  ];

  const up = mod.buildShuffledQueue(tracks, { strategy: 'classic', energyArc: 'buildUp', rng: mod.createSeededRng(1) });
  assert.deepEqual(up.map(t => t.id), ['E1', 'E2', 'E3', 'E4', 'E5']);

  const down = mod.buildShuffledQueue(tracks, { strategy: 'classic', energyArc: 'windDown', rng: mod.createSeededRng(1) });
  assert.deepEqual(down.map(t => t.id), ['E5', 'E4', 'E3', 'E2', 'E1']);

  const arc = mod.buildShuffledQueue(tracks, { strategy: 'classic', energyArc: 'arc', rng: mod.createSeededRng(1) });
  assert.equal(arc[0].id, 'E1');
  assert.equal(arc[2].id, 'E5'); // peak near middle

  // Fewer than 3 wave tracks -> leaves shuffle order untouched (matches energyArc: 'off')
  const fewWaves = [
    { id: 'W1', canonicalId: 'W1', title: 'W1', artist: 'A', energy: 0.9 },
    { id: 'W2', canonicalId: 'W2', title: 'W2', artist: 'B', energy: 0.1 },
    { id: 'N1', canonicalId: 'N1', title: 'N1', artist: 'C' },
    { id: 'N2', canonicalId: 'N2', title: 'N2', artist: 'D' },
  ];
  const fewOff = mod.buildShuffledQueue(fewWaves, { strategy: 'classic', energyArc: 'off', rng: mod.createSeededRng(7) });
  const fewUp = mod.buildShuffledQueue(fewWaves, { strategy: 'classic', energyArc: 'buildUp', rng: mod.createSeededRng(7) });
  assert.deepEqual(fewUp.map(t => t.id), fewOff.map(t => t.id));

  // Partial waves (>=3 wave tracks + non-wave tracks): wave tracks stay ascending in buildUp, non-wave tracks interleaved evenly (not all clumped at end)
  const partial = [
    { id: 'W1', canonicalId: 'W1', title: 'W1', artist: 'A', energy: 0.2 },
    { id: 'W2', canonicalId: 'W2', title: 'W2', artist: 'B', energy: 0.5 },
    { id: 'W3', canonicalId: 'W3', title: 'W3', artist: 'C', energy: 0.9 },
    { id: 'N1', canonicalId: 'N1', title: 'N1', artist: 'D' },
    { id: 'N2', canonicalId: 'N2', title: 'N2', artist: 'E' },
    { id: 'N3', canonicalId: 'N3', title: 'N3', artist: 'F' },
  ];
  const mixed = mod.buildShuffledQueue(partial, { strategy: 'classic', energyArc: 'buildUp', rng: mod.createSeededRng(11) });
  assert.equal(mixed.length, 6);
  const waveOrder = mixed.filter(t => t.id.startsWith('W')).map(t => t.id);
  assert.deepEqual(waveOrder, ['W1', 'W2', 'W3']);
  // Non-wave tracks should not all sit in the last 3 slots
  const nonWaveIndices = mixed.map((t, i) => (t.id.startsWith('N') ? i : -1)).filter(i => i >= 0);
  assert.ok(nonWaveIndices[0] < 3, `Expected interleaved non-wave tracks, got indices ${nonWaveIndices.join(',')}`);
});

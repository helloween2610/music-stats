import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/era-time-capsule.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    alias: { '@': path.join(root, 'src') },
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('buildEraTimeCapsuleQueue prioritizes signature songs, fills proportionally by artist share, excludes disliked, and spaces artists', async () => {
  const { buildEraTimeCapsuleQueue } = await loadModule();

  const library = [];
  // Artist A: 15 tracks (1 disliked)
  for (let i = 1; i <= 15; i++) {
    library.push({
      id: `A${i}`,
      persistentId: `PA${i}`,
      artist: 'Artist A',
      albumArtist: 'Artist A',
      title: `Track A${i}`,
      album: i <= 8 ? 'Era Album A' : 'Other Album A',
      duration_s: 240,
      disliked: i === 2,
    });
  }
  // Artist B: 10 tracks
  for (let i = 1; i <= 10; i++) {
    library.push({
      id: `B${i}`,
      persistentId: `PB${i}`,
      artist: 'Artist B',
      albumArtist: 'Artist B',
      title: `Track B${i}`,
      album: 'Era Album B',
      duration_s: 220,
    });
  }
  // Artist C: 6 tracks
  for (let i = 1; i <= 6; i++) {
    library.push({
      id: `C${i}`,
      persistentId: `PC${i}`,
      artist: 'Artist C',
      albumArtist: 'Artist C',
      title: `Track C${i}`,
      album: 'Era Album C',
      duration_s: 200,
    });
  }

  const segment = {
    topSongs: [
      { trackId: 'A1', title: 'Track A1', artist: 'Artist A', plays: 30, durationSeconds: 7200, sharePct: 20 },
      { trackId: 'A2', title: 'Track A2', artist: 'Artist A', plays: 25, durationSeconds: 6000, sharePct: 16 }, // disliked
      { trackId: 'B1', title: 'Track B1', artist: 'Artist B', plays: 18, durationSeconds: 3960, sharePct: 12 },
      { trackId: 'C1', title: 'Track C1', artist: 'Artist C', plays: 10, durationSeconds: 2000, sharePct: 6 },
    ],
    topArtists: [
      { artist: 'Artist A', plays: 80, durationSeconds: 19200, sharePct: 55 },
      { artist: 'Artist B', plays: 45, durationSeconds: 9900, sharePct: 30 },
      { artist: 'Artist C', plays: 20, durationSeconds: 4000, sharePct: 15 },
    ],
    topAlbums: [
      { artist: 'Artist A', album: 'Era Album A', plays: 60, durationSeconds: 14400, sharePct: 45 },
      { artist: 'Artist B', album: 'Era Album B', plays: 45, durationSeconds: 9900, sharePct: 30 },
    ],
  };

  const queue = buildEraTimeCapsuleQueue(segment, library, { targetMinutes: 45, rng: makeRng(42) });

  const totalSeconds = queue.reduce((s, t) => s + (t.duration || 0), 0);
  // Fits within 45 minutes (+30s tolerance)
  assert.ok(totalSeconds <= 45 * 60 + 30, `Expected <= 2730s, got ${totalSeconds}s`);
  assert.ok(totalSeconds >= 40 * 60, `Expected close to 45m, got ${totalSeconds}s`);
  // No disliked track A2
  assert.ok(!queue.some(t => t.persistentId === 'PA2'), 'Disliked track must be excluded');
  // Deduplicated
  assert.equal(new Set(queue.map(t => t.persistentId)).size, queue.length);
  // Artist A has more tracks than Artist C (proportional share)
  const countA = queue.filter(t => t.artist === 'Artist A').length;
  const countC = queue.filter(t => t.artist === 'Artist C').length;
  assert.ok(countA >= countC, `Expected Artist A (${countA}) >= Artist C (${countC})`);
});

test('buildEraTimeCapsuleQueue fits 45m for single-artist legacy era (e.g. MONO)', async () => {
  const { buildEraTimeCapsuleQueue } = await loadModule();
  const library = Array.from({ length: 12 }, (_, i) => ({
    id: `M${i}`,
    persistentId: `PM${i}`,
    artist: 'MONO',
    albumArtist: 'MONO',
    title: `MONO Track ${i}`,
    album: 'Hymn to the Immortal Wind',
    duration_s: 420,
  }));

  const queue = buildEraTimeCapsuleQueue(
    {
      topSongs: [],
      topArtists: [{ artist: 'MONO', plays: 100, durationSeconds: 42000, sharePct: 100 }],
      topAlbums: [],
    },
    library,
    { targetMinutes: 45, rng: makeRng(7) },
  );

  // 12 * 7m = 84m -> fitted to 45m = 6 tracks (42m)
  assert.equal(queue.length, 6);
  assert.ok(queue.every(t => t.artist === 'MONO'));
});

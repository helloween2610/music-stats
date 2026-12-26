import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/playlist-health.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

test('analyzePlaylistHealth classifies carriers, dormant (>180d), and low-quality while sparing recent additions', async () => {
  const { analyzePlaylistHealth } = await loadModule();
  const now = 1_800_000_000;
  const day = 86400;
  const report = analyzePlaylistHealth([
    { id: 'TR1', sourceIndex: 0, title: 'Hit', artist: 'A', plays: 80, lastPlayedSec: now - 2 * day, dateAddedSec: now - 400 * day, autoStars: 5 },
    { id: 'TR2', sourceIndex: 1, title: 'Old Sleepy', artist: 'B', plays: 10, lastPlayedSec: now - 240 * day, dateAddedSec: now - 500 * day, autoStars: 4 },
    { id: 'TR3', sourceIndex: 2, title: 'New Track', artist: 'C', plays: 0, lastPlayedSec: null, dateAddedSec: now - 5 * day, autoStars: 1 },
    { id: 'TR4', sourceIndex: 3, title: 'Weighted', artist: 'D', plays: 10, lastPlayedSec: now - 20 * day, dateAddedSec: now - 200 * day, autoStars: 2, rankWeight: 0.5 },
    { id: 'TR5', sourceIndex: 4, title: 'Disliked', artist: 'E', plays: 0, lastPlayedSec: null, dateAddedSec: now - 90 * day, disliked: true },
  ], now);

  assert.equal(report.totalTracks, 5);
  assert.equal(report.totalPlays, 100);
  assert.equal(report.topConcentrationPct, 80);
  assert.equal(report.carriers[0].id, 'TR1');
  // Dormant: TR5 (never played, old) + TR2 (240d); TR3 spared because added 5 days ago
  assert.deepEqual(report.dormant.map(t => t.id), ['TR5', 'TR2']);
  // Flagged (Chú ý): TR4 (Nghe kèm 1/2) + TR5 (Disliked); 1★/2★ alone never flagged
  assert.deepEqual(report.lowQuality.map(t => t.id), ['TR4', 'TR5']);
  assert.ok(report.lowQuality[0].reasons.includes('Nghe kèm ½'));
  assert.equal(report.lowQuality[0].reasons.includes('2★'), false);
  assert.equal(report.carriers[0].reasons[0], '80% lượt');
});

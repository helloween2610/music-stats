import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/exact-fit-duration.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

test('exact-fit improves over greedy to match 35 minutes (2100s) within ±30s', async () => {
  const { selectExactFitDuration } = await loadModule();
  // Greedy picks 500 + 500 + 500 + 400 = 1900s (short by 200s = 3m20s!)
  // Exact-fit picks combinations summing to 2100s (e.g. 500 + 500 + 400 + 350 + 350 = 2100s)
  const tracks = [
    { id: 'a', dur: 500 },
    { id: 'b', dur: 500 },
    { id: 'c', dur: 500 },
    { id: 'd', dur: 400 },
    { id: 'e', dur: 350 },
    { id: 'f', dur: 350 },
    { id: 'g', dur: 290 },
  ];
  const chosen = selectExactFitDuration(tracks, 2100, t => t.dur);
  const total = chosen.reduce((s, t) => s + t.dur, 0);
  assert.ok(Math.abs(total - 2100) <= 30, `expected within ±30s of 2100s, got ${total}s`);
  assert.equal(total, 2100);
});

test('exact-fit pins first track when pinFirst=true and preserves relative order', async () => {
  const { selectExactFitDuration } = await loadModule();
  const tracks = [
    { id: 'first', dur: 320 },
    { id: 't1', dur: 420 },
    { id: 't2', dur: 380 },
    { id: 't3', dur: 290 },
    { id: 't4', dur: 310 },
    { id: 't5', dur: 270 },
  ];
  const chosen = selectExactFitDuration(tracks, 1200, t => t.dur, { pinFirst: true });
  assert.equal(chosen[0].id, 'first');
  const total = chosen.reduce((s, t) => s + t.dur, 0);
  assert.ok(Math.abs(total - 1200) <= 30, `expected within ±30s of 1200s, got ${total}s`);
  // Relative order preserved
  const indices = chosen.map(c => tracks.findIndex(t => t.id === c.id));
  for (let i = 1; i < indices.length; i++) assert.ok(indices[i] > indices[i - 1]);
});

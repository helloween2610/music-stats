import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadJourney() {
  const res = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/era-journey.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    alias: { '@': path.join(root, 'src') },
  });
  return import(`data:text/javascript;base64,${Buffer.from(res.outputFiles[0].text).toString('base64')}`);
}

function makeCand(key, isManual = false) {
  return {
    canonicalKey: key,
    trackId: key,
    title: `Song ${key}`,
    artist: 'Band',
    sourceLabel: isManual ? 'Chọn tay (F44)' : 'Bài đại diện (F35)',
    isManual,
    playable: true,
    queueItem: { persistentId: `p_${key}`, artist: 'Band', title: `Song ${key}`, duration: 240 },
    durationSeconds: 240,
  };
}

test('F47: [A,B,C] / [A] / [D,E] with 2 songs/Era => Era 2 gets A, final ordered queue B,C | A | D,E', async () => {
  const { allocateJourneyTracks } = await loadJourney();
  const allocated = allocateJourneyTracks(
    [
      { eraId: 'e1', candidates: [makeCand('A'), makeCand('B'), makeCand('C')] },
      { eraId: 'e2', candidates: [makeCand('A')] },
      { eraId: 'e3', candidates: [makeCand('D'), makeCand('E')] },
    ],
    2,
  );

  assert.deepEqual(allocated.get('e1').map(c => c.canonicalKey), ['B', 'C']);
  assert.deepEqual(allocated.get('e2').map(c => c.canonicalKey), ['A']);
  assert.deepEqual(allocated.get('e3').map(c => c.canonicalKey), ['D', 'E']);
});

test('F47: manual selection beats fewer-candidates Era in tie-breaking', async () => {
  const { allocateJourneyTracks } = await loadJourney();
  const allocated = allocateJourneyTracks(
    [
      { eraId: 'e1', candidates: [makeCand('A', true), makeCand('B'), makeCand('C')] },
      { eraId: 'e2', candidates: [makeCand('A', false)] },
    ],
    2,
  );

  assert.deepEqual(allocated.get('e1').map(c => c.canonicalKey), ['A', 'B']);
  assert.deepEqual(allocated.get('e2').map(c => c.canonicalKey), []);
});

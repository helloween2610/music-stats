import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({
  entryPoints: ['src/lib/multiswipe-tracker.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});
const { MultiswipeTracker } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('multiswipe accumulates small iPhone touch deltas when direction changes', () => {
  const tracker = new MultiswipeTracker(0, 60);
  assert.deepEqual(tracker.move(32, 60), ['east']);
  for (let y = 58; y >= 32; y -= 2) assert.equal(tracker.move(32, y), null);
  assert.deepEqual(tracker.move(32, 28), ['east', 'north']);
});

test('multiswipe supports a third segment without treating continued movement as a turn', () => {
  const tracker = new MultiswipeTracker(40, 80);
  assert.deepEqual(tracker.move(40, 45), ['north']);
  assert.equal(tracker.move(40, 20), null);
  assert.deepEqual(tracker.move(72, 20), ['north', 'east']);
  assert.deepEqual(tracker.move(72, -12), ['north', 'east', 'north']);
});

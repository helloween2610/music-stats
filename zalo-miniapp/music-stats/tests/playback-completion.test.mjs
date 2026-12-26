import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../src/lib/playback-completion.ts', import.meta.url), 'utf8');
const compiled = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports });
const { trackPlaybackCompletion } = module.exports;

const sample = (identity, elapsed, duration = 240, playing = true) => ({
  identity, persistentId: identity, title: identity, duration, elapsed, playing,
});

test('records LP only when a playing song reaches its natural end', () => {
  const first = trackPlaybackCompletion(null, sample('A', 237.8), 1_000);
  const changed = trackPlaybackCompletion(first.tracker, sample('B', 0), 2_500);
  assert.equal(changed.completed?.identity, 'A');
});

test('does not record LP when the user skips before the end', () => {
  const first = trackPlaybackCompletion(null, sample('A', 120), 1_000);
  const changed = trackPlaybackCompletion(first.tracker, sample('B', 0), 2_500);
  assert.equal(changed.completed, undefined);
});

test('does not record LP when a paused song is replaced', () => {
  const first = trackPlaybackCompletion(null, sample('A', 239.5, 240, false), 1_000);
  const changed = trackPlaybackCompletion(first.tracker, sample('B', 0), 2_500);
  assert.equal(changed.completed, undefined);
});

test('records repeat-one when the same identity wraps from the end to the beginning', () => {
  const first = trackPlaybackCompletion(null, sample('A', 239), 1_000);
  const repeated = trackPlaybackCompletion(first.tracker, sample('A', .3), 2_500);
  assert.equal(repeated.completed?.identity, 'A');
  assert.equal(repeated.tracker?.identity, 'A');
});

test('records a final song when playback stops at its natural end', () => {
  const first = trackPlaybackCompletion(null, sample('A', 238), 1_000);
  const stopped = trackPlaybackCompletion(first.tracker, sample('A', 240, 240, false), 3_500);
  assert.equal(stopped.completed?.identity, 'A');
});

test('records a final song when the last snapshot disappears at the natural end', () => {
  const first = trackPlaybackCompletion(null, sample('A', 238), 1_000);
  const gone = trackPlaybackCompletion(first.tracker, null, 3_500);
  assert.equal(gone.completed?.identity, 'A');
  assert.equal(gone.tracker, null);
});

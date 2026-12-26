import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({
  entryPoints: ['src/nativeLibrarySync.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});
const { planNativeLibraryDelta } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

const track = (n, fields = {}) => ({
  id: `TR${String(n).padStart(5, '0')}`,
  title: `Song ${n}`,
  artist: 'Artist',
  album: 'Album',
  album_artist: 'Artist',
  apple_pid: `PID${n}`,
  apple_plays: 1,
  in_library: 1,
  library_metadata: '{}',
  logged: 0,
  ...fields,
});

test('native delta plans only changed and removed tracks from a large library', () => {
  const existing = Array.from({length: 3062}, (_, index) => track(index + 1));
  const changed = {...track(10), apple_plays: 2};
  const result = planNativeLibraryDelta([changed], [existing[9], existing[19]], ['PID20']);
  assert.equal(result.requiresFull, false);
  assert.equal(result.plan.upserts.length, 2);
  assert.deepEqual(result.plan.upserts[0], {id: 'TR00010', apple_plays: 2});
  assert.deepEqual(result.plan.upserts[1], {id: 'TR00020', in_library: 0});
  assert.equal(result.plan.changed, 1);
  assert.equal(result.plan.missing, 1);
});

test('native delta requests a safe full refresh for a new or unidentified track', () => {
  assert.equal(planNativeLibraryDelta([{...track(1), apple_pid: null}], [], []).requiresFull, true);
  assert.equal(planNativeLibraryDelta([track(99)], [], []).requiresFull, true);
});

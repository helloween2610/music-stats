import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/saved-queues.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('empty queue is not saved; each confirmation overwrites the previously saved queue', async () => {
  const mod = await loadModule();
  mod.clearSavedQueues();

  assert.equal(mod.saveQueueFromPlayerState({ queue: [] }), null);
  assert.equal(mod.savedQueuesSnapshot().length, 0);

  const state = {
    queueTitle: 'Pain of Salvation Plt',
    currentIndex: 1,
    queue: [
      { id: 'P0', title: 'Done Track', artist: 'PoS', album: 'A', duration: 240, current: false, upcoming: false },
      { id: 'P1', title: 'Current Track', artist: 'PoS', album: 'A', duration: 300, current: true, upcoming: false },
      { id: 'P2', title: 'Next Track', artist: 'PoS', album: 'B', duration: 280, current: false, upcoming: true },
    ],
  };

  const saved = mod.saveQueueFromPlayerState(state, 1000);
  assert.ok(saved);
  assert.equal(saved.title, 'Pain of Salvation Plt');
  assert.deepEqual(saved.items.map(i => i.persistentId), ['P1', 'P2']);
  assert.equal(mod.savedQueuesSnapshot().length, 1);

  // Subsequent save overwrites the previous saved queue instead of appending
  const single = mod.saveQueueFromPlayerState({
    queueTitle: 'Single',
    currentIndex: 0,
    queue: [{ id: 'S1', title: 'Only Song', artist: 'Xandria', album: 'Alb', duration: 200, current: true }],
  }, 3000);
  assert.ok(single);
  assert.equal(single.items.length, 1);
  assert.equal(mod.savedQueuesSnapshot().length, 1);
  assert.equal(mod.savedQueuesSnapshot()[0].title, 'Single');
  assert.deepEqual(mod.savedQueuesSnapshot()[0].items.map(i => i.persistentId), ['S1']);

  mod.deleteSavedQueue(single.id);
  assert.equal(mod.savedQueuesSnapshot().length, 0);
});

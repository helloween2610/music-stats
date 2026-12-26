import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const built = await build({entryPoints:['src/lib/ios-meter-reading.ts'], bundle:true, write:false, format:'esm'});
const {resolveIOSMeterReading:read} = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
const item = {persistentID:'P', title:'Song', subtitle:'Artist', album:'Album', elapsed:180, playing:true};
const state = tags => ({nowPlaying:{...item, ...tags}, queue:[]});
const initial = {state:state({}), key:'opened'};

test('late track ID and incomplete tags preserve the open meter, its source and live clock', () => {
  const enriched = read(initial, state({trackID:'TR1', elapsed:185}), 'new tags');
  const partial = read(enriched, state({persistentID:'', trackID:'TR1', album:'', elapsed:420}), 'partial tags');
  assert.equal(enriched.key, initial.key);
  assert.equal(partial.key, initial.key);
  assert.deepEqual(partial.state.nowPlaying, {...item, trackID:'TR1', elapsed:420});
});

test('a transient empty sample followed by the same song retains the meter key', () => {
  for (const blank of [null, state({title:'Nothing playing', persistentID:''})]) {
    const held = read(initial, blank, 'empty');
    assert.equal(held, initial);
    assert.equal(read(held, state({elapsed:430}), 'full').key, initial.key);
  }
});

test('a real new PID, conflicting track IDs or different fallback metadata starts a new meter reading', () => {
  assert.equal(read(initial, state({persistentID:'P2'}), 'new').key, 'new');
  const fallback = {state:state({persistentID:'',trackID:'TR1'}),key:'initial'};
  assert.equal(read(fallback, state({persistentID:'',trackID:'TR2'}), 'new').key, 'new');
  assert.equal(read(fallback, state({persistentID:'',album:'Live'}), 'new').key, 'new');
  assert.equal(read(fallback, state({persistentID:'P', trackID:'TR1'}), 'new').key, 'initial');
});

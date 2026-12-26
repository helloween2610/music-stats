import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const compiled = await build({ entryPoints: ['src/lastfmMetadata.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { lastfmMetadata } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const track = { id: 'TR1', artist: 'Band', title: 'Song 2.1' };
const payload = (extra = {}) => ({ track: { name: 'Song', artist: { name: 'Band' }, listeners: '42', playcount: '123456', ...extra } });
function store() {
  const values = new Map(), ttls = new Map();
  return { values, ttls, async get(k) { return values.get(k); }, async put(k,v,ttl) { values.set(k,v); ttls.set(k,ttl); }, async acquire() { return true; } };
}
test('global counters use exact artist/title and cache for 24 hours without retaining API key', async () => {
  const cache = store(); let calls = 0;
  const fetcher = async url => {
    calls++;
    const q = new URL(url).searchParams;
    assert.equal(q.get('track'), 'Song'); assert.equal(q.get('artist'), 'Band');
    assert.equal(q.get('autocorrect'), '0'); assert.equal(q.has('username'), false);
    return Response.json(payload());
  };
  const value = await lastfmMetadata(track, 'secret-test-key', cache, fetcher);
  assert.equal(value.listeners, 42); assert.equal(value.scrobbles, 123456);
  assert.deepEqual(await lastfmMetadata(track, 'secret-test-key', cache, fetcher), value);
  assert.equal(calls, 1); assert.deepEqual([...cache.ttls.values()], [86400]);
  assert.equal(JSON.stringify([...cache.values]).includes('secret-test-key'), false);
});
test('zero counts are valid; missing, negative and malformed counts are never converted to zero', async () => {
  const value = await lastfmMetadata(track, 'key', store(), async () => Response.json(payload({listeners:'0',playcount:'0'})));
  assert.equal(value.listeners, 0); assert.equal(value.scrobbles, 0);
  for (const listeners of [null, undefined, '', '-1', '2x', '1.5', 1.5, true]) {
    const cache = store();
    await assert.rejects(lastfmMetadata(track, 'key', cache, async () => Response.json(payload({listeners}))));
    assert.equal(cache.values.size, 0);
  }
});
test('not found and mismatched artists or editions do not fabricate counters', async () => {
  for (const body of [{error:6}, payload({artist:{name:'Other band'}}), payload({name:'Song (Live)'})]) {
    const cache = store();
    const result = await lastfmMetadata(track, 'key', cache, async () => Response.json(body));
    assert.equal(result.status, 'not_found'); assert.equal(result.listeners, undefined);
    assert.deepEqual([...cache.ttls.values()], [3600]);
  }
});
test('API errors are retryable and rate limits set a cooldown without caching false metadata', async () => {
  for (const response of [Response.json({error:29}), Response.json({}, {status:429})]) {
    const cache = store();
    await assert.rejects(lastfmMetadata(track, 'key', cache, async () => response));
    assert.equal(cache.values.get('cooldown:lastfm'), true);
    await assert.rejects(lastfmMetadata(track, 'key', cache, async () => { assert.fail('cooldown must prevent request'); }));
  }
  const cache = store();
  await assert.rejects(lastfmMetadata(track, 'key', cache, async () => Response.json({error:11})));
  assert.equal(cache.values.size, 0);
});

test('album art and milliseconds are normalized without accepting arbitrary image hosts',async()=>{
  const result=await lastfmMetadata(track,'key',store(),async()=>Response.json(payload({duration:'241000',album:{title:'Record',image:[{size:'extralarge','#text':'https://evil.test/pixel'},{size:'large','#text':'http://lastfm.freetls.fastly.net/i/u/cover.jpg'}]}})));
  assert.equal(result.duration_s,241); assert.equal(result.album,'Record');
  assert.equal(result.image,'https://lastfm.freetls.fastly.net/i/u/cover.jpg');
});

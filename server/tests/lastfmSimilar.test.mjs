import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const compiled = await build({ entryPoints: ['src/lastfmSimilar.ts'], bundle:true, write:false, format:'esm', platform:'node' });
const { lastfmSimilar, similarLibraryTrack } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const track = {id:'TR1',artist:'Band',title:'Song 2.1'};
const row = (name, match = '0.5', extra = {}) => ({ name, artist:{name:'Band'}, match, url:'https://www.last.fm/music/Band/_/'+encodeURIComponent(name), ...extra });
function store() {
  const values = new Map(), ttls = new Map();
  return {values,ttls,async get(k){return values.get(k);},async put(k,v,ttl){values.set(k,v);ttls.set(k,ttl);},async acquire(){return true;}};
}
test('requests similar tracks with clean library title; removes seed/duplicates and unsafe links, sorts matches', async () => {
  const cache=store(); let calls=0;
  const fetcher=async url=>{
    calls++;
    const q=new URL(url).searchParams;
    if (q.get('method') === 'track.getInfo') return Response.json({track:{name:q.get('track'),artist:{name:q.get('artist')},listeners:'42',playcount:'9000',duration:'210000',album:{title:'Record',image:[{size:'large','#text':'https://lastfm.freetls.fastly.net/i/u/300x300/cover.jpg'}]}}});
    assert.equal(q.get('method'),'track.getSimilar'); assert.equal(q.get('track'),'Song'); assert.equal(q.get('limit'),'10');
    return Response.json({similartracks:{track:[row('Song'),row('Low','0.1'),row('High','1'),row('High'),row('Bad',1,{url:'https://evil.test/'}),row('Bad number','oops')]}});
  };
  const result=await lastfmSimilar(track,'key',cache,fetcher);
  assert.deepEqual(result.tracks.map(r=>r.title),['High','Low']);
  assert.deepEqual(await lastfmSimilar(track,'key',cache,fetcher),result);
  assert.equal(calls,3); assert.ok([...cache.ttls.values()].every(ttl=>ttl===86400));
  assert.equal(result.tracks[0].scrobbles,9000); assert.equal(result.tracks[0].listeners,42);
  assert.equal(result.tracks[0].duration_s,210); assert.equal(result.tracks[0].album,'Record');
  assert.match(result.tracks[0].image,/cover.jpg$/);
});
test('empty and missing results cache briefly; source failures never become an empty success',async()=>{
  for (const body of [{similartracks:{track:[]}},{error:6}]) {
    const cache=store();
    assert.deepEqual((await lastfmSimilar(track,'key',cache,async()=>Response.json(body))).tracks,[]);
    assert.deepEqual([...cache.ttls.values()],[3600]);
  }
  for (const body of [{error:11},{similartracks:{}},{}]) {
    const cache=store();
    await assert.rejects(lastfmSimilar(track,'key',cache,async()=>Response.json(body)));
    assert.equal(cache.values.size,0);
  }
});
test('rate limits share a cooldown with metadata requests',async()=>{
  for (const response of [Response.json({error:29}),new Response('',{status:429})]) {
    const cache=store();
    await assert.rejects(lastfmSimilar(track,'key',cache,async()=>response));
    assert.equal(cache.values.get('cooldown:lastfm'),true);
    await assert.rejects(lastfmSimilar(track,'key',cache,async()=>assert.fail('must respect cooldown')));
  }
});

test('metadata failures keep recommendations, preserve numeric titles and use short partial caching',async()=>{
  const cache=store();
  const result=await lastfmSimilar(track,'key',cache,async url=>{
    const q=new URL(url).searchParams;
    if(q.get('method')==='track.getSimilar') return Response.json({similartracks:{track:[row('Part 2','1'),row('Unavailable','0.5')]}});
    if(q.get('track')==='Unavailable') return Response.json({error:11});
    assert.equal(q.get('track'),'Part 2');
    return Response.json({track:{name:'Part 2',artist:{name:'Band'},listeners:'0',playcount:'0'}});
  });
  assert.equal(result.partial,true); assert.equal(result.tracks.length,2);
  assert.equal(result.tracks[0].scrobbles,0); assert.equal(result.tracks[0].listeners,0);
  assert.equal(result.tracks[1].scrobbles,undefined); assert.equal(result.tracks[1].listeners,undefined);
  assert.equal([...cache.ttls.values()].at(-1),60);
});

test('library navigation requires current ownership and an unambiguous artist/title match',()=>{
  const item={title:'Song',artist:'Band',album:'Record'};
  const own={id:'TR7',title:'Song 2.1',artist:'Band',album:'Record',in_library:1};
  assert.equal(similarLibraryTrack(item,[own]),'TR7');
  assert.equal(similarLibraryTrack(item,[{...own,in_library:0}]),undefined);
  assert.equal(similarLibraryTrack(item,[{...own,artist:'Other'}]),undefined);
  assert.equal(similarLibraryTrack(item,[{...own,title:'Song (Live)'}]),undefined);
  assert.equal(similarLibraryTrack(item,[own,{...own,id:'TR8'}]),undefined);
  assert.equal(similarLibraryTrack(item,[own,{...own,id:'TR8',album:'Other edition'}]),'TR7');
});

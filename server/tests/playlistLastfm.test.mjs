import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const output=await build({entryPoints:['src/discoveryRoute.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {discoveryRoute}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
test('playlist metadata accepts non-library tracks, preserves titles, caches and validates input',async()=>{
  const original=globalThis.fetch,values=new Map();let calls=0;
  const store={get:async k=>values.get(k),put:async(k,v)=>values.set(k,v),acquire:async()=>true};
  const library=async()=>{assert.fail('Playlist metadata must not require a library lookup');};
  globalThis.fetch=async url=>{
    calls++;const q=new URL(url).searchParams;
    assert.equal(q.get('track'),'Song 2.1 (Live)');assert.equal(q.get('artist'),'Band');
    return Response.json({track:{name:'Song 2.1 (Live)',artist:{name:'Band'},playcount:'1234',listeners:'0'}});
  };
  try {
    const url=new URL('https://test/discovery/lastfm?'+new URLSearchParams({artist:'Band',title:'Song 2.1 (Live)'}));
    const first=await discoveryRoute(url,library,store,'test');
    assert.equal(first.status,200);const data=await first.json();
    assert.equal(data.scrobbles,1234);assert.equal(data.listeners,0);
    await discoveryRoute(url,library,store,'test');assert.equal(calls,1);
    for(const params of [{title:'Song'},{artist:'Band',title:' '},{artist:'A'.repeat(301),title:'Song'}]){
      assert.equal((await discoveryRoute(new URL('https://test/discovery/lastfm?'+new URLSearchParams(params)),library,store,'test')).status,400);
    }
    assert.equal(calls,1);
  } finally {globalThis.fetch=original;}
});

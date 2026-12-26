import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle=await build({entryPoints:['src/lib/last-played.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const lp=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('latest last played keeps the newest valid timestamp across native and server sources',()=>{
  assert.equal(lp.latestLastPlayed('2026-11-18T15:27:37Z','2026-11-25T00:00:00Z'),'2026-11-25T00:00:00Z');
  assert.equal(lp.latestLastPlayed('bad','2026-11-25 07:00:00'),'2026-11-25 07:00:00');
  assert.equal(lp.latestLastPlayed(undefined,null,'bad'),undefined);
});

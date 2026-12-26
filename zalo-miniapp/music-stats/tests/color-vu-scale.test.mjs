import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const r=await build({entryPoints:['src/lib/color-vu-scale.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {BLUE_VU_TICKS,DARK_VU_TICKS,colorVUPoint,colorVUNeedle}=await import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));
test('colored needles align with every printed tick and clamp outside the scale',()=>{
 for(const blue of [true,false]){
  const ticks=blue?BLUE_VU_TICKS:DARK_VU_TICKS;
  for(const [db,x] of ticks){assert.equal(colorVUNeedle(db,blue).radius,blue?101:96);const [,y]=colorVUPoint(x,blue);assert.ok(Math.abs(colorVUNeedle(db,blue).angle-Math.atan2(x-150,(blue?161.5:155)-y)*180/Math.PI)<1e-10);}
  assert.deepEqual(colorVUNeedle(-100,blue),colorVUNeedle(-20,blue));
  assert.deepEqual(colorVUNeedle(100,blue),colorVUNeedle(ticks.at(-1)[0],blue));
 }
});

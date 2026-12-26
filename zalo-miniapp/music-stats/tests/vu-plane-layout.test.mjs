import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const b=await build({entryPoints:['src/lib/vu-plane-layout.ts'],bundle:true,write:false,format:'esm'});
const {vuPlaneLayout}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
test('stereo planes keep identical scale and pixel phase across lyrics resize',()=>{
 for(const dpr of [1,1.5,2,3])for(const width of [562.65625,659.75,840,218.125])for(const height of [420.59,300,195]){
  const left=156.33899,top=563.4107;
  const a=vuPlaneLayout(width,height,195,left,top,dpr),b=vuPlaneLayout(width,height,195,left+width,top,dpr);
  assert.equal(a.scale,b.scale);
  for(const [p,x] of [[a,left],[b,left+width]]){
   assert.ok(Math.abs((x+p.x)*dpr-Math.round((x+p.x)*dpr))<1e-9);
   assert.ok(Math.abs((top+p.y)*dpr-Math.round((top+p.y)*dpr))<1e-9);
   assert.ok(Math.abs(p.x-(width-260.87*p.scale)/2)<=.5/dpr+1e-9);
  }
 }
});

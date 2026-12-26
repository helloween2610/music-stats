import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/vu-response.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {vuResponse,classicVUAngle}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('VU responds faster to strong energy, with slower release and no synthetic level',()=>{
 const fraction=(from,to)=>Math.abs(vuResponse(to,from,.03,12)-from)/Math.abs(to-from);
 assert.ok(fraction(0,.2)>fraction(0,.02));
 assert.ok(fraction(.2,0)>fraction(.02,0));
 assert.ok(fraction(0,.2)>fraction(.2,0));
 assert.equal(vuResponse(0,0,.1,12),0);
 assert.equal(vuResponse(.2,.2,.1,12),.2);
 for(const [from,to] of [[0,.5],[.5,0],[.02,.04]]){
  const value=vuResponse(to,from,.1,12);
  assert.ok(value>=Math.min(from,to)&&value<=Math.max(from,to));
  let stepped=from;for(let i=0;i<12;i++)stepped=vuResponse(to,stepped,1/120,12);
  assert.ok(Math.abs(value-stepped)<1e-9);
 }
});

test('classic dial stays centered with a 60-percent smaller quiet interval',()=>{
 assert.ok(Math.abs(classicVUAngle(-20)+classicVUAngle(3))<1e-10);
 assert.equal(classicVUAngle(-60),classicVUAngle(-20));
 assert.equal(classicVUAngle(9),classicVUAngle(3));
 for(const db of [-10,-7,-5,-3,-2,-1,0,1,2,3])
  assert.ok(Math.abs((classicVUAngle(db)-classicVUAngle(-10))-(db+10)/23*110)<1e-10);
 const oldGap=10/23*110;
 assert.ok(Math.abs(classicVUAngle(-10)-classicVUAngle(-20)-oldGap*.4)<1e-10);
 for(let db=-20;db<3;db+=.1)assert.ok(classicVUAngle(db+.1)>classicVUAngle(db));
});

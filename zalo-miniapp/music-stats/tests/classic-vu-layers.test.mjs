import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {renderToStaticMarkup} from 'react-dom/server';
import React from 'react';
const result=await build({
 entryPoints:['src/components/audio-vu.tsx'],bundle:true,write:false,format:'esm',
 external:['react','react/jsx-runtime'],
 plugins:[{name:'fixture-native',setup(b){
 b.onResolve({filter:/^@\/lib\/native-player$/},()=>({path:'clock',namespace:'fixture'}));
 b.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='clock'?'export const nativeMeterElapsed=()=>null':'export const IOS_APP=true; export const MAC_DESKTOP=false',loader:'js'}));
 }}]
});
const fs=await import('node:fs');
const path='tests/.classic-vu-fixture.mjs';
fs.writeFileSync(path,result.outputFiles[0].text);
const {AudioVU}=await import('../'+path);
fs.unlinkSync(path);
globalThis.window={matchMedia:()=>({matches:false})};
globalThis.localStorage={getItem:()=>null};
test('classic live digits are cropped separately and precede the needle',()=>{
 const html=renderToStaticMarkup(React.createElement(AudioVU,{data:{rms:[[.1],[.1]],interval:.05,duration:1},elapsed:0,playing:false,design:'classic-device'}));
 assert.equal((html.match(/classic-vu-readout-live/g)||[]).length,2);
 assert.equal((html.match(/viewBox="128 119 44 18"/g)||[]).length,2);
 for(const part of html.split('class="audio-vu-layers"').slice(1)){
  const face=part.slice(0,part.indexOf('</svg>'));
  assert.ok(!face.includes('−∞'),'the detailed static face has no changing digits');
  assert.ok(part.indexOf('classic-vu-readout-live')<part.indexOf('class="audio-vu-needle"'));
 }
});

for(const design of ['blue-glass','classic-device'])test(`${design} stereo needles share the same vector stroke and centered carrier`,()=>{
 const html=renderToStaticMarkup(React.createElement(AudioVU,{data:{rms:[[.1],[.1]],interval:.05,duration:1},elapsed:0,playing:false,design}));
 const vectors=[...html.matchAll(/<svg class="audio-vu-needle-vector"[\s\S]*?<\/svg>/g)].map(m=>m[0]);
 assert.equal(vectors.length,2);assert.equal(vectors[0],vectors[1]);
 assert.match(vectors[0],/stroke-width="1.3"/);
 assert.equal((html.match(/left:122.435px;width:16px/g)||[]).length,2);
 assert.equal((html.match(/transform-origin:8px/g)||[]).length,2);
});

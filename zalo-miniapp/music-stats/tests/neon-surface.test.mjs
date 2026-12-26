import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

test('Neon draws adjacent L/R halves in each frequency slot, with shared rails and feet', async()=>{
 const bundle=await build({entryPoints:['src/lib/neon-surface.ts'],bundle:true,write:false,format:'esm'});
 const {neonSurface}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
 globalThis.ResizeObserver=globalThis.MutationObserver=class{observe(){}disconnect(){}};
 globalThis.Path2D=class{rects=[];rect(...r){this.rects.push(r)}};
 globalThis.DOMMatrix=class{scale(){return this}};
 globalThis.getComputedStyle=()=>({getPropertyValue:()=>'#ffcc00'});
 globalThis.devicePixelRatio=1;
 const stops=[];
 const ink={createLinearGradient(){return {addColorStop(at,color){stops.push([at,color])}}},fillRect(){}};
 globalThis.document={documentElement:{},body:{},createElement:()=>({getContext:()=>ink})};
 const fills=[];
 const ctx={createPattern:()=>({setTransform(){}}),clearRect(){},fill(path){fills.push(path.rects)}};
 const canvas={getContext:()=>ctx,getBoundingClientRect:()=>({width:200,height:100})};
 const surface=neonSurface(canvas,2);
 surface.paint([[.5,0],[.25,.75]]);
 assert.deepEqual(fills[1].map(r=>r.map(Math.round)),[[14,50,36,50],[50,75,36,25],[150,25,36,75]]);
 assert.equal(fills[0].length,2);assert.equal(fills[2].length,2);
 assert.deepEqual(stops,[[0,'#d6d6dc'],[1,'color-mix(in srgb, #ffcc00 88%, #000)']]);
 surface.dispose();
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/segmented-spectrum-canvas.ts'],bundle:true,write:false,format:'esm'});
const {segmentedSpectrumCanvas,spectrumLitRows}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('LED renderer caches its grid, bounds raster resolution and disconnects resize',()=>{
 let sheetPaints=0,styles=0,disconnected=false,copies=0;
 const context=(sheet=false)=>({clearRect(){},createLinearGradient(){return {addColorStop(){}}},fillRect(){if(sheet)sheetPaints++},drawImage(...args){copies++;for(const v of args.slice(1))assert.ok(Number.isFinite(v));}});
 globalThis.window={devicePixelRatio:3};
 globalThis.getComputedStyle=()=>{styles++;return {color:'rgb(120,190,209)'};};
 globalThis.document={createElement:()=>({getContext:()=>context(true)})};
 globalThis.ResizeObserver=class{observe(){} disconnect(){disconnected=true}};
 for(const phosphor of [false,true]){
  const canvas={getContext:()=>context(),getBoundingClientRect:()=>({width:600,height:400})};
  const renderer=segmentedSpectrumCanvas(canvas,phosphor,1,12);
  const initialPaints=sheetPaints,initialStyles=styles;
  for(let frame=0;frame<300;frame++)renderer.paint(Array(12).fill((frame%100)/100),Array(12).fill(.9));
  assert.equal(sheetPaints,initialPaints);
  assert.equal(styles,initialStyles);
  assert.equal(canvas.width,1200);assert.equal(canvas.height,800);
  renderer.dispose();assert.equal(disconnected,true);
 }
 assert.ok(copies>600);
});

test('LED values advance by whole cells, with exact silence and full scale',()=>{
 for(const [phosphor,rows] of [[false,28],[true,21]]){
  assert.equal(spectrumLitRows(0,phosphor),0);
  assert.equal(spectrumLitRows(1,phosphor),rows);
  assert.equal(spectrumLitRows(2,phosphor),rows);
  for(let i=0;i<rows;i++){
   assert.equal(spectrumLitRows((i+.1)/rows,phosphor),i);
   assert.equal(spectrumLitRows((i+.9)/rows,phosphor),i);
  }
 }
});

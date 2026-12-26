import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/ambient-bitmap.ts'],bundle:true,write:false,format:'esm'});
const {softenAmbientPixels,ambientBitmap}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('CPU blur preserves opacity, treats edges and does not mutate its input',()=>{
  const source=new Uint8ClampedArray(8*8*4).fill(255),copy=source.slice();
  const output=softenAmbientPixels(source,8,8);
  assert.deepEqual(source,copy);
  for(let i=0;i<output.length;i+=4){assert.equal(output[i],178);assert.equal(output[i+3],255);}
  const impulse=new Uint8ClampedArray(9*9*4);
  impulse[(4*9+4)*4]=255;
  const blurred=softenAmbientPixels(impulse,9,9);
  assert.ok(blurred[(4*9+4)*4]<255);
  assert.ok(blurred[(4*9+3)*4]>0);
});

test('rapid navigation serializes decode, skips cancelled work, bounds cache and releases canvases',async()=>{
  let live=0,peak=0,decodes=0;const canvases=[];
  globalThis.Image=class {
    set src(value){
      if(!value)return;
      decodes++;live++;peak=Math.max(peak,live);
      setTimeout(()=>{live--;this.onload?.();},1);
    }
  };
  globalThis.document={createElement:()=>{
    const canvas={width:0,height:0,toDataURL:()=>`data:image/png;base64,${decodes}`,
      getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(64*64*4)}),putImageData(){}})};
    canvases.push(canvas);return canvas;
  }};
  const cancelled=new AbortController();cancelled.abort();
  await assert.rejects(ambientBitmap('cancelled',cancelled.signal),/cancelled/);
  assert.equal(decodes,0);
  await Promise.all([ambientBitmap('same'),ambientBitmap('same'),ambientBitmap('second')]);
  assert.equal(decodes,2);assert.equal(peak,1);
  assert.ok(canvases.every(c=>c.width===0&&c.height===0));
  for(let i=0;i<17;i++)await ambientBitmap('cover-'+i);
  const before=decodes;await ambientBitmap('same');assert.equal(decodes,before+1);
});

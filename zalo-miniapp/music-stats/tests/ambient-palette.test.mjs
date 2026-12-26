import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['src/lib/ambient-palette.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {ambientFlatPalette}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('ambient artwork produces nine diverse flat colors blended toward its shadows',()=>{
  const width=9,height=9,pixels=new Uint8ClampedArray(width*height*4);
  const source=[
    [190,45,45],[210,115,35],[175,165,45],
    [45,155,70],[35,150,145],[45,105,190],
    [80,65,185],[145,55,175],[185,55,115],
  ];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const offset=(y*width+x)*4;
    const color=source[Math.floor(y/3)*3+Math.floor(x/3)];
    pixels[offset]=color[0];
    pixels[offset+1]=color[1];
    pixels[offset+2]=color[2];
    pixels[offset+3]=255;
  }
  const palette=ambientFlatPalette(pixels,width,height);
  assert.equal(palette.length,9);
  assert.equal(new Set(palette).size,9);
  const parsed=palette.map(color=>color.match(/^hsl\((\d+) (\d+)% (\d+)% \/ \.5\)$/)?.slice(1).map(Number));
  assert.ok(parsed.every(Boolean));
  assert.ok(parsed.some(([hue])=>hue<15||hue>345));
  assert.ok(parsed.some(([hue])=>hue>=110&&hue<=140));
  assert.ok(parsed.some(([hue])=>hue>=225&&hue<=255));
  assert.ok(parsed.every(([,saturation,lightness])=>saturation>=10&&saturation<=42&&lightness>=8&&lightness<=17));
});

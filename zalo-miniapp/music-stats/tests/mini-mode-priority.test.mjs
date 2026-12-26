import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transform} from 'esbuild';
const source=readFileSync('src/components/mini-player-modes.tsx','utf8');
const fn=source.slice(source.indexOf('export function miniModePriority'),source.indexOf('function ModeIcon'));
const {code}=await transform(fn,{loader:'ts',format:'esm'});
const {miniModePriority}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('all 16 combinations preserve Sleep > Shuffle > Repeat > VU > controls',()=>{
 for(let mask=0;mask<16;mask++){
  const flags=[0,1,2,3].map(bit=>!!(mask&(1<<bit)));
  assert.equal(miniModePriority(...flags),['sleep','shuffle','repeat','vu'][flags.indexOf(true)]||'controls');
 }
});

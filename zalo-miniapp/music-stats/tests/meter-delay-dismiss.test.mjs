import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {transform} from 'esbuild';
const source=fs.readFileSync(new URL('../src/components/meter-delay-control.tsx',import.meta.url),'utf8');
const effect=source.slice(source.indexOf('  useEffect(()=>{'),source.indexOf('  return <div ref={root}'));
const {code}=await transform(effect,{loader:'ts'});
test('outside gesture is consumed before closing and never reaches underlying controls',()=>{
 const listeners=new Map();let closed=0,cleanup;
 const inside={};const document={addEventListener:(name,fn,capture)=>{assert.equal(capture,true);listeners.set(name,fn)},removeEventListener:name=>listeners.delete(name)};
 new Function('useEffect','open','root','setOpen','document',code)(fn=>cleanup=fn(),true,{current:{contains:node=>node===inside}},value=>{assert.equal(value,false);closed++},document);
 const event=(type,target)=>({type,target,preventDefault(){this.prevented=true},stopPropagation(){this.stopped=true},stopImmediatePropagation(){this.immediate=true}});
 const inner=event('click',inside);listeners.get('click')(inner);assert.equal(inner.prevented,undefined);assert.equal(closed,0);
 for(const name of ['pointerdown','pointerup','click']){
  const e=event(name,{});listeners.get(name)(e);assert.ok(e.prevented&&e.stopped&&e.immediate);
  assert.equal(closed,name==='click'?1:0);
 }
 cleanup();assert.equal(listeners.size,0);
});

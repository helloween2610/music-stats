import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/player-current-position.ts'],bundle:true,write:false,format:'esm'});
const {keepCurrentAboveMidpoint,reserveCurrentScrollSpace}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('15-row history can align current at midpoint with zero, one or many upcoming songs',()=>{
 for(const upcoming of [0,1,8]){
  const height=985, currentTop=15*64, currentHeight=210;
  let scroll=0, tailHeight=0;
  const tail={style:{set height(value){tailHeight=parseFloat(value);}},getBoundingClientRect:()=>({height:tailHeight})};
  const container={clientHeight:height,get scrollHeight(){return currentTop+currentHeight+upcoming*64+tailHeight;},get scrollTop(){return scroll;},set scrollTop(value){scroll=Math.min(value,this.scrollHeight-height);},querySelector:()=>tail,getBoundingClientRect:()=>({top:0})};
  const current={querySelector:()=>current,getBoundingClientRect:()=>({top:currentTop-scroll})};
  reserveCurrentScrollSpace(container,current);
  keepCurrentAboveMidpoint(container,current);
  assert.equal(current.getBoundingClientRect().top,height/2);
  const previousTail=tailHeight;
  reserveCurrentScrollSpace(container,current);
  assert.equal(tailHeight,previousTail);
 }
});
test('growing history keeps current hero at midpoint without deleting history or moving an already visible hero',()=>{
 for(const height of [600,984]){
  const container={clientHeight:height,scrollTop:40,getBoundingClientRect:()=>({top:56})};
  let heroTop=56+height*.8;
  const current={querySelector:()=>({getBoundingClientRect:()=>({top:heroTop})})};
  keepCurrentAboveMidpoint(container,current);
  assert.ok(Math.abs(container.scrollTop-(40+height*.3))<1e-9);
  heroTop=56+height*.25;const previous=container.scrollTop;
  keepCurrentAboveMidpoint(container,current);assert.equal(container.scrollTop,previous);
 }
});

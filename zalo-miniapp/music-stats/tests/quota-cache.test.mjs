import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/last-good.ts'],bundle:true,write:false,format:'esm',platform:'node'});const {LastGoodStore}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('quota failure stops whole-store retries across elapsed hours without losing newest memory data',()=>{
 const original=Date.now;let now=100000,writes=0,saved='{}';Date.now=()=>now;
 try{
  const storage={getItem:()=>saved,setItem:(_key,value)=>{writes++;if(value.length>300)throw new DOMException('full','QuotaExceededError');saved=value}};
  const store=new LastGoodStore('quota',storage,100000,20);
  store.set('/large',{text:'x'.repeat(1000)},now);assert.equal(writes,1);
  for(let i=1;i<=24;i++){now+=3600000;store.set('/large',{text:String(i).padEnd(1000,'x')},now,undefined,true);store.flush()}
  assert.equal(writes,1);assert.match(store.get('/large').data.text,/^24/);assert.equal(saved,'{}');
  store.set('/large',{text:'small'},++now);assert.equal(writes,2);assert.equal(JSON.parse(saved)['/large'].data.text,'small');
  store.set('/large',{text:'next'},++now);assert.equal(writes,3,'successful smaller write restores normal persistence');
 }finally{Date.now=original}
});
test('ordinary write failure still retries after backoff and a fresh store retries quota',()=>{
 const original=Date.now;let now=100000,writes=0;Date.now=()=>now;
 try{
  let blocked=true;const storage={getItem:()=>null,setItem:()=>{writes++;if(blocked)throw Error('temporary')}};
  const store=new LastGoodStore('temporary',storage);store.set('a',{value:1},now);store.set('a',{value:2},++now);assert.equal(writes,1);
  blocked=false;now+=31000;store.set('a',{value:3},now);assert.equal(writes,2);
  const full={getItem:()=>null,setItem:()=>{writes++;throw new DOMException('full','QuotaExceededError')}};
  new LastGoodStore('full',full).set('a',{value:1},now);new LastGoodStore('full',full).set('a',{value:2},now);assert.equal(writes,4);
 }finally{Date.now=original}
});
test('quota latch skips serialization itself, not merely the failing storage call',()=>{
 let serializations=0;
 const storage={getItem:()=>null,setItem:()=>{throw new DOMException('full','QuotaExceededError')}};
 const store=new LastGoodStore('allocation',storage);
 store.set('large',{toJSON(){serializations++;return {text:'x'.repeat(1000)}}},1);
 store.set('new',{text:'second'},2,undefined,true);
 const before=serializations;store.flush();assert.equal(serializations,before);
});
test('manual refresh saves newest data after quota failure and survives a new store',()=>{
 let saved='{}';
 const storage={getItem:()=>saved,setItem:(_key,value)=>{if(value.length>300)throw new DOMException('full','QuotaExceededError');saved=value}};
 const store=new LastGoodStore('refresh',storage,100000,20);
 store.set('old',{text:'a'.repeat(180)},1);
 store.set('new',{text:'b'.repeat(180)},2,undefined,true);
 assert.equal(store.flushForRefresh(),true);
 const reopened=new LastGoodStore('refresh',storage,100000,20);
 assert.equal(reopened.get('new').data.text,'b'.repeat(180));
 assert.equal(reopened.get('old'),undefined);
});

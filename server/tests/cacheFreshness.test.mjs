import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle=await build({entryPoints:['src/cache.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {bumpThrottled,cached,memo}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('a changed cron sync clears fast caches but preserves recent slow history while throttled',async()=>{
  const ran=[];
  const recent=new Date().toISOString().slice(0,19).replace('T',' ');
  const statement=sql=>({
    sql,
    bind(){return this;},
    async first(){return {pending:null,last:recent};},
    async run(){ran.push(sql);return {meta:{}};},
  });
  const db={
    prepare:statement,
    async batch(items){for(const item of items)await item.run();return items.map(()=>({meta:{}}));},
  };

  assert.equal(await bumpThrottled({DB:db},'+1 play'),false);
  assert.ok(ran.some(sql=>sql.includes("version <> -1 AND (slow = 0")));
  assert.ok(!ran.some(sql=>/^DELETE FROM api_cache\s*$/.test(sql)));
  assert.ok(ran.some(sql=>sql.includes("pending_changes")));
});

test('a due global version bump preserves recent slow history within the freshness window',async()=>{
  const ran=[];
  const statement=sql=>({
    sql,
    bind(){return this;},
    async first(){return {pending:null,last:null};},
    async run(){ran.push(sql);return {meta:{}};},
  });
  const db={
    prepare:statement,
    async batch(items){for(const item of items)await item.run();return items.map(()=>({meta:{}}));},
  };

  assert.equal(await bumpThrottled({DB:db},'+1 play'),true);
  assert.ok(ran.some(sql=>sql.includes("version <> -1 AND (slow = 0")));
  assert.ok(!ran.some(sql=>/^DELETE FROM api_cache\s*$/.test(sql)));
});

function cacheDb(){
  const bodies=new Map();
  return {bodies,prepare(sql){return {args:[],bind(...args){this.args=args;return this;},async first(){return bodies.has(this.args[0])?{body:bodies.get(this.args[0])}:null;},async run(){if(sql.includes('INSERT OR REPLACE INTO api_cache'))bodies.set(this.args[0],this.args[2]);return {meta:{}};}};}};
}

test('concurrent cold response requests compute one cache key once',async()=>{
  const db=cacheDb();let computes=0,release;
  const gate=new Promise(resolve=>{release=resolve;});
  const compute=async()=>{computes++;await gate;return Response.json({ok:true});};
  const first=cached({DB:db},'same',true,compute);
  await new Promise(resolve=>setTimeout(resolve,0));
  const second=cached({DB:db},'same',true,compute);
  release();
  const responses=await Promise.all([first,second]);
  assert.equal(computes,1);
  assert.deepEqual(responses.map(r=>r.headers.get('x-cache')).sort(),['coalesced','miss']);
});

test('concurrent cold memo requests compute one key once',async()=>{
  const db=cacheDb();let computes=0,release;
  const gate=new Promise(resolve=>{release=resolve;});
  const compute=async()=>{computes++;await gate;return {ok:true};};
  const first=memo({DB:db},'same',compute);
  await new Promise(resolve=>setTimeout(resolve,0));
  const second=memo({DB:db},'same',compute);
  release();
  assert.deepEqual(await Promise.all([first,second]),[{ok:true},{ok:true}]);
  assert.equal(computes,1);
});

import {legacyCacheStorageFixture} from './legacy-cache-storage-fixture.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({plugins:[legacyCacheStorageFixture],stdin:{contents:"export * from './src/lib/api';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}});
let instance=0;
const data=new Map();
async function load(){globalThis.window={localStorage:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)}};return import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text+'\n//'+instance++).toString('base64'));}
const flush=()=>new Promise(r=>setImmediate(r));
test('same generation survives invalidation and reopen without network; new generation fetches',async()=>{
 let calls=0;globalThis.fetch=async url=>{calls++;const generation=new URL(url).searchParams.get('generation');return new Response(JSON.stringify({generation,rows:[{id:'TR1',title:generation}]}));};
 let api=await load();const path='/library/metadata?offset=0&limit=1000&generation=1';api.fetchJson(path,true);await flush();assert.equal(calls,1);
 api.invalidate(()=>true);assert.equal(api.fetchJson(path,true).data.rows[0].title,'1');await flush();assert.equal(calls,1);
 api=await load();assert.equal(api.fetchJson(path,true).data.rows[0].title,'1');await flush();assert.equal(calls,1);
 const next=api.fetchJson(path.replace('generation=1','generation=2'),true);await flush();assert.equal(calls,2);assert.equal(next.data.rows[0].title,'2');
 const persisted=[...data.values()].filter(value=>String(value).includes('/library/metadata?')).join('\n');
 assert.doesNotMatch(persisted,/generation=1/,'a completed replacement generation prunes superseded metadata pages');
 assert.match(persisted,/generation=2/);
});

test('iPhone reuses track pages only after SQLite confirms their exact nonzero track cursor', async()=>{
 const bundle=await build({
  stdin:{contents:"export * from './src/lib/api';",resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{"VITE_IOS_APP":"true"}','process.env.NODE_ENV':'"production"'},
  plugins:[legacyCacheStorageFixture,{name:'test-local-sqlite',setup(builder){
   builder.onResolve({filter:/^\.\/local-stats-read$/},()=>({path:'local',namespace:'fixture'}));
   builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const readLocalStatsPath = path => globalThis.sqliteRead(path)'}));
  }}],
 });
 const persisted=new Map();
 const open=async()=>{
  globalThis.window={localStorage:{getItem:key=>persisted.get(key)||null,setItem:(key,value)=>persisted.set(key,value)}};
  return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text+'\n//local'+instance++).toString('base64'));
 };
 let version='local-tracks-v2-94', reads=0;
 const path=()=>'/library/metadata?offset=0&limit=1000&generation='+version;
 globalThis.sqliteRead=async route=>{
  if(route==='/library/generation')return {generation:version};
  reads++;
  return {generation:version,rows:[{title:version}]};
 };
 try {
  let api=await open();
  api.fetchJson('/library/generation');await flush();
  api.fetchJson(path(),true);await flush();
  assert.equal(reads,1);
  await new Promise(resolve=>setTimeout(resolve,700));
  api=await open();
  api.fetchJson('/library/generation');await flush();
  assert.equal(api.fetchJson(path(),true).data.rows[0].title,version);
  assert.equal(reads,1,'the confirmed generation avoids another native page transfer');
  const now=Date.now;Date.now=()=>now()+31000;
  try{
    api.fetchJson('/library/generation');
    assert.equal(api.fetchJson(path(),true).data.rows[0].title,version);
    assert.equal(reads,1,'a live immutable page is reused while generation revalidation is in flight');
    await flush();
  }finally{Date.now=now;}
  version='local-tracks-v2-95';
  api.invalidateNativeStats(()=>true);
  api.fetchJson('/library/generation');await flush();
  assert.equal(api.fetchJson(path(),true).st,'loading');
  await flush();
  assert.equal(reads,2);
  assert.equal(api.fetchJson(path(),true).data.rows[0].title,version);
  api=await open();
  api.fetchJson(path(),true);await flush();
  assert.equal(reads,3,'the saved page alone cannot stand in for a live generation check');
 } finally {delete globalThis.sqliteRead;}
});

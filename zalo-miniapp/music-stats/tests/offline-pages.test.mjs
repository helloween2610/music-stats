import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({stdin:{contents:`export * from './src/lib/offline-pages';export {inspectOfflineScreen,buildVM,charts} from './src/vm';export {lastGood,fetchJson,inspectSavedData} from './src/lib/api';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}});
let serial=0;
async function load(){
  globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}}};
  Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
  return import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n//'+serial++).toString('base64'));
}
const asOf='2026-11-01';
const zero={plays:0,songs:0,tracks:0,artists:0,albums:0,genres:0};
function fixture(url){
  const u=new URL(url),p=u.pathname;
  if(p==='/summary')return {asOf,week:zero,month:zero,year:zero,total:zero};
  if(p==='/artwork')return {artists:{},tracks:{},albums:{}};
  if(p==='/library/generation')return {generation:'1'};
  if(p==='/library/metadata')return {generation:'1',rows:[]};
  if(p==='/library')return {library:{tracks:0},unmatched:{plays:0,songs:0},sync:[]};
  if(p==='/library/title-rules')return {rules:[]};
  if(p==='/daily')return {days:[{date:asOf,plays:0}],byHour:[]};
  if(p==='/overview')return {asOf,totals:zero,months:[],artists:[],songs:[],albums:[],genres:[],byHour:[]};
  if(p==='/recent')return {rows:[
    {id:41001,track_title:'Em Múa Em Ca',track_artist:'Hoàng Thùy Linh',source:'lastfm',reconciliation_status:'L',play_date:asOf,hour:10,minute:45},
    {id:41002,track_id:'TR00410',track_title:'See Tình',track_artist:'Hoàng Thùy Linh',source:'native',native_device:'ios',reconciliation_status:'N',play_date:asOf,hour:10,minute:40},
  ]};
  return {asOf,rows:[],periods:[],rising:[]};
}
test('planning all principal pages is read-only and includes calendar and trend dependencies',async()=>{
  const app=await load();let calls=0;
  globalThis.fetch=async()=>{calls++;throw Error('must not fetch');};
  app.lastGood.set('/summary',fixture('https://test/summary'));
  const paths=new Set();
  for(const c of app.offlinePageContexts(asOf))for(const path of app.inspectOfflineScreen(c).paths)paths.add(path);
  assert.equal(calls,0);
  assert.ok(paths.has('/star-up?basis=marvis-bounded-v2'));
  assert.ok([...paths].some(p=>p.includes('scope=2026-10')));
  assert.ok([...paths].some(p=>p.includes('scope=2026-11')));
  assert.ok([...paths].some(p=>p.includes('scope=2026&')));
  assert.ok([...paths].some(p=>p.includes('scope=all&')));
  assert.equal(app.fetchJson('/summary').data.asOf,asOf);
});
test('All time and Top 100 schedule visible SQLite inputs before shared enrichment',async()=>{
  const app=await load();
  app.lastGood.set('/summary',fixture('https://test/summary'));
  const contexts=app.offlinePageContexts(asOf);
  const allTime=contexts.find(c=>c.screen==='overview'&&c.p.scope==='All time');
  const top100=contexts.find(c=>c.screen==='top100');
  assert.ok(allTime);assert.ok(top100);
  const allPaths=[...app.inspectOfflineScreen(allTime).paths];
  const optionalSongRank='/charts/songs?window=at&limit=5000';
  const allOptionalIndex=allPaths.indexOf(optionalSongRank);
  for(const required of ['/history/songs?top=100&months=18','/artists/alltime?sort=hours&limit=100','/points/artists','/summary']){
    assert.ok(allPaths.indexOf(required)>=0,required);
    assert.ok(allOptionalIndex<0||allPaths.indexOf(required)<allOptionalIndex,`${required} must precede ${optionalSongRank}`);
  }
  const topPaths=[...app.inspectOfflineScreen(top100).paths];
  const requiredHistory=topPaths.find(path=>path.startsWith('/history/songs?top=5000&months=36'));
  assert.ok(requiredHistory);
  const topOptionalIndex=topPaths.indexOf(optionalSongRank);
  assert.ok(topOptionalIndex<0||topPaths.indexOf('/summary')<topOptionalIndex);
  assert.ok(topOptionalIndex<0||topPaths.indexOf(requiredHistory)<topOptionalIndex);
});
test('Today schedules visible SQLite inputs before shared enrichment',async()=>{
  const app=await load();
  app.lastGood.set('/summary',fixture('https://test/summary'));
  const today=app.offlinePageContexts(asOf).find(c=>c.screen==='today');
  assert.ok(today);
  const paths=[...app.inspectOfflineScreen(today).paths];
  const optionalSongRank='/charts/songs?window=at&limit=5000';
  const optionalIndex=paths.indexOf(optionalSongRank);
  assert.ok(optionalIndex>=0);
  for(const required of [
    '/summary',
    '/daily',
    '/overview?scope=week',
    '/recent?limit=25&v=reconcile-v2',
    '/artists/week?limit=50',
    '/charts/songs?window=15d&limit=5000',
  ]){
    assert.ok(paths.indexOf(required)>=0,required);
    assert.ok(paths.indexOf(required)<optionalIndex,`${required} must precede ${optionalSongRank}`);
  }
});
test('Today recent rows retain per-play reconciliation identity for the shared review toolbar',async()=>{
  const app=await load();
  const today=app.offlinePageContexts(asOf).find(c=>c.screen==='today');
  assert.ok(today);
  app.lastGood.set('/summary',fixture('https://test/summary'));
  for(const path of app.inspectOfflineScreen(today).paths)app.lastGood.set(path,fixture(`https://test${path}`));
  const vm=app.buildVM(today);
  assert.equal(vm.recent.length,2);
  assert.deepEqual(vm.recent.map(row=>[row.playRecordId,row.reconciliationReview,row.tid]),[
    [41001,true,undefined],
    [41002,true,'TR00410'],
  ]);
  assert.equal(vm.top5.some(row=>row.reconciliationReview),false,'Top Songs must not enter review selection mode');
});
test('preparation is bounded, sequential, seeds dependent paths, and enables pages with no network',async()=>{
  const app=await load();const paths=[];let inflight=0,maxInflight=0;
  globalThis.fetch=async url=>{
    inflight++;maxInflight=Math.max(maxInflight,inflight);paths.push(new URL(url).pathname+new URL(url).search);
    await new Promise(resolve=>setImmediate(resolve));inflight--;
    return Response.json(fixture(url));
  };
  const run=app.prepareOfflinePages();assert.equal(app.prepareOfflinePages(),run);await run;
  assert.equal(maxInflight,1);assert.ok(paths.length<=127);
  assert.equal(new Set(paths).size,paths.length,'do not duplicate successful requests');
  const before=paths.length;await app.prepareOfflinePages();assert.equal(paths.length,before,'saved entries are never refreshed by preparation');
  Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  globalThis.fetch=async()=>assert.fail('offline render must not fetch');
  for(const c of app.offlinePageContexts(asOf)){
    const vm=app.buildVM(c);
    assert.equal(vm.unavailable,undefined,JSON.stringify([c.screen,c.id,c.p.scope]));
    assert.notEqual(vm.isLoading,true,JSON.stringify([c.screen,c.id,c.p.scope]));
  }
});
test('offline startup does not request or invent payloads',async()=>{
  const app=await load();Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  globalThis.fetch=async()=>assert.fail('offline preparation must not fetch');
  await app.prepareOfflinePages();assert.equal(Object.keys(app.lastGood.exportEntries()).length,0);
});
test('Today partial local payload tolerates an empty daily week while SQLite is still loading',async()=>{
  const app=await load();
  const context=app.offlinePageContexts(asOf).find(value=>value.screen==='today');
  assert.ok(context);
  const value=app.charts(context,null,null,{week:{def:-1,days:[]},weekHours:[]});
  assert.deepEqual(value.ch,{});
  assert.deepEqual(value.rd,{});
});

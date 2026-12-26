import {legacyCacheStorageFixture} from './legacy-cache-storage-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  plugins:[legacyCacheStorageFixture],
  stdin: { contents: `export * from './src/lib/api'; export * from './src/lib/last-good'; export { buildVM } from './src/vm'; export { BASE } from './src/state'; export { vnHour } from './src/lib/fmt'; export {prepareOfflineRankings} from './src/lib/offline-rankings'; export {recoverOfflineViewDates} from './src/lib/offline-snapshot';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'browser',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
});
let version = 0;
const memoryStorage = () => {
  const items = new Map();
  return { getItem: k => items.get(k) ?? null, setItem: (k, v) => items.set(k, v) };
};
async function load(storage = memoryStorage()) {
  globalThis.window = { localStorage: storage };
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text + `\n// instance ${version++}`).toString('base64'));
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const rows = { rows: [{ title: 'Actual server song', plays: 29 }] };

test('last server response survives network failures, invalidation and a new app session', async () => {
  const storage = memoryStorage();
  let api = await load(storage);
  globalThis.fetch = async () => reply(rows);
  const initial = api.fetchJson('/recent?limit=5');
  api.fetchJson('/recent?limit=5');
  await flush();
  assert.equal(initial.st, 'ok');
  const savedAt = initial.dataAt;
  api.invalidate(() => true);
  globalThis.fetch = async () => { throw Error('offline'); };
  const failed = api.fetchJson('/recent?limit=5');
  assert.deepEqual(failed.data, rows); // visible even while revalidating
  await flush();
  assert.equal(failed.st, 'err');
  assert.equal(failed.dataAt, savedAt);
  api = await load(storage);
  const restored = api.fetchJson('/recent?limit=5');
  await flush();
  assert.deepEqual(restored.data, rows);
  assert.equal(restored.st, 'ok'); // fresh persisted data is reused without waiting for the network
  const missing = api.fetchJson('/recent?limit=50');
  await flush();
  assert.equal(missing.data, null); // do not reuse another query
});
test('503, 401 and malformed responses preserve the good value; a valid empty result replaces it', async () => {
  const api = await load();
  globalThis.fetch = async () => reply(rows);
  api.fetchJson('/recent'); await flush();
  for (const [body, status] of [[{error:'d1_daily_limit'},503], [{error:'unauthorized'},401], [{},200], [null,200]]) {
    api.invalidate(() => true);
    globalThis.fetch = async () => reply(body,status);
    const entry = api.fetchJson('/recent'); await flush();
    assert.equal(entry.st,'err'); assert.deepEqual(entry.data,rows);
  }
  api.invalidate(() => true);
  globalThis.fetch = async () => reply({rows:[]});
  const empty = api.fetchJson('/recent'); await flush();
  assert.equal(empty.st,'ok'); assert.deepEqual(empty.data,{rows:[]});
});

test('invalidated in-flight requests cannot overwrite a more recent success', async () => {
  const api = await load();
  let finishOld;
  globalThis.fetch = () => new Promise(resolve => { finishOld = resolve; });
  api.fetchJson('/recent');
  api.invalidate(() => true);
  globalThis.fetch = async () => reply(rows);
  api.fetchJson('/recent'); await flush();
  finishOld(reply({rows:[{title:'old'}]})); await flush();
  assert.deepEqual(api.lastGood.get('/recent').data,rows);
});

test('scoped song history persists by stable path and records the server data generation', async () => {
  const storage=memoryStorage();
  let api=await load(storage);
  const path='/history/song-ranks?ids=TR1%2CTR2&months=60&generation=8';
  const history={periods:['T09/26'],rows:[{track_id:'TR1',best:{period:'T09/26',rank:12},history:[]}]};
  let calls=0;
  globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify(history),{headers:{'x-data-generation':'8'}});};
  const fresh=api.fetchJson(path);await flush();
  assert.equal(fresh.generation,'8');
  api=await load(storage);
  globalThis.fetch=async()=>{calls++;throw Error('should reuse saved history');};
  const restored=api.fetchJson(path,true);
  assert.deepEqual(restored.data,history);
  assert.equal(restored.generation,'8');
  assert.equal(calls,1);
  api.fetchJson(path.replace('generation=8','generation=9'),true);await flush();
  assert.equal(calls,2);
});

test('library metadata generation conflict discards the stale saved generation before retrying', async () => {
  const storage=memoryStorage();
  const api=await load(storage);
  let generationCalls=0;
  globalThis.fetch=async url=>{
    const parsed=new URL(url);
    if(parsed.pathname==='/library/generation'){
      generationCalls++;
      return reply({generation:String(generationCalls)});
    }
    if(parsed.pathname==='/library/metadata')return reply({error:'library_changed'},409);
    return reply({rows:[]});
  };
  api.fetchJson('/library/generation');await flush();
  assert.equal(api.fetchJson('/library/generation').data.generation,'1');
  api.fetchJson('/library/metadata?generation=1&offset=0&limit=1000');await flush();
  const refreshed=api.fetchJson('/library/generation');
  assert.equal(refreshed.st,'loading');
  await flush();
  assert.equal(generationCalls,2);
  assert.equal(refreshed.data.generation,'2');
});

test('saved artwork is reused without a server request and ordinary screens do not load full song history', async () => {
  const api = await load();
  const artwork={artists:{A:'artist.jpg'},tracks:{T:'track.jpg'},albums:{}};
  globalThis.fetch=async url=>reply(new URL(url).pathname==='/artwork'?artwork:{rows:[]});
  api.fetchJson('/artwork');await flush();api.invalidate(()=>true);
  const calls=[];
  globalThis.fetch=async url=>{const u=new URL(url);calls.push(u.pathname+u.search);return reply(u.pathname==='/summary'
    ?{asOf:'2026-10-17',week:{plays:0},month:{plays:0},year:{plays:0},total:{plays:0,songs:0,artists:0}}
    :u.pathname==='/daily'?{days:[{date:'2026-10-17',plays:0}],byHour:[]}
    :u.pathname==='/overview'?{totals:{},months:[],byHour:[]}
    :{rows:[]});};
  const c={p:{...api.BASE},screen:'today',id:null,set:()=>{},go:()=>{},goTab:()=>{},later:()=>{},ptoast:()=>{}};
  api.buildVM(c);await flush();api.buildVM(c);
  assert.equal(calls.some(path=>path.startsWith('/artwork')),false);
  assert.equal(calls.some(path=>path.startsWith('/history/songs?top=5000')),false);
});

test('unavailable storage does not break memory fallback; cache namespace and size are bounded', async () => {
  const api = await load();
  const blocked = { getItem() { throw Error('denied'); }, setItem() { throw Error('quota'); } };
  const store = new api.LastGoodStore('test',blocked);
  store.set('/recent',rows,100);
  assert.deepEqual(store.get('/recent').data,rows);
  assert.notEqual(api.cacheScope('server','a'),api.cacheScope('server','b'));
  assert.notEqual(api.cacheScope('server','a'),api.cacheScope('other','a'));
  const storage = memoryStorage();
  const small = new api.LastGoodStore('bounded',storage,200);
  small.set('old',{text:'a'.repeat(80)},1);
  small.set('new',{text:'b'.repeat(80)},2);
  assert.ok(storage.getItem('bounded').length <= 200);
  assert.ok(new api.LastGoodStore('bounded',storage).get('new'));
  assert.equal(small.get('old'),undefined); // memory is bounded by the same budget
  const corrupt = new api.LastGoodStore('bad',{getItem:()=>'{bad',setItem:()=>{}});
  assert.equal(corrupt.get('/recent'),undefined);
});

test('unchanged last-good payload does not rewrite storage or notify subscribers', async () => {
  const api=await load();
  let writes=0,notifications=0;
  const storage={getItem:()=>null,setItem:()=>{writes++;}};
  const store=new api.LastGoodStore('dedupe',storage,10000);
  store.subscribe(()=>{notifications++;});
  store.set('/recent',{rows:[{id:1,title:'Same'}]},100,'g1');
  store.set('/recent',{rows:[{id:1,title:'Same'}]},200,'g1');
  assert.equal(writes,1);
  assert.equal(notifications,1);
  assert.equal(store.get('/recent').at,100,'an equal payload must not churn its timestamp');
  store.set('/recent',{rows:[{id:1,title:'Changed'}]},300,'g1');
  assert.equal(writes,2);
  assert.equal(notifications,2);
});

test('local mirror batches durable writes while the newest results stay readable', async () => {
  const api = await load();
  let writes = 0, saved;
  const storage = {getItem: () => saved ?? null, setItem: (_, value) => { saved = value; writes++; }};
  const store = new api.LastGoodStore('native', storage);
  store.set('/daily', {days: [1]}, 10, undefined, true);
  store.set('/daily', {days: [2]}, 20, undefined, true);
  store.set('/summary', {plays: 5}, 30, undefined, true);
  assert.equal(writes, 0);
  assert.deepEqual(store.get('/daily').data, {days: [2]});
  store.flush(); // background / pagehide
  store.flush();
  assert.equal(writes, 1);
  const restored = new api.LastGoodStore('native', storage);
  assert.deepEqual(restored.get('/daily').data, {days: [2]});
  assert.deepEqual(restored.get('/summary').data, {plays: 5});
});

test('oversized persisted cache is compacted during startup by bytes and entry count', async () => {
  const api=await load();
  let persisted=JSON.stringify(Object.fromEntries(Array.from({length:6},(_,index)=>[
    `/page/${index}`,
    {data:{text:String(index).repeat(40)},at:index+1},
  ])));
  let writes=0;
  const storage={getItem:()=>persisted,setItem:(_key,value)=>{writes++;persisted=value;}};
  const store=new api.LastGoodStore('startup-bounded',storage,10000,2);
  assert.equal(Object.keys(store.exportEntries()).length,2);
  assert.deepEqual(Object.keys(store.exportEntries()),['/page/4','/page/5']);
  assert.equal(writes,1);
  assert.equal(Object.keys(JSON.parse(persisted)).length,2);
});

test('large native snapshot restores only newer last-good entries before first render', async () => {
  const api = await load();
  const disk = new api.LastGoodStore('disk',undefined,10000);
  disk.set('/summary',{asOf:'2026-10-31'},100);
  const memory = new api.LastGoodStore('memory',undefined,10000);
  memory.set('/summary',{asOf:'2026-10-30'},50);
  memory.importEntries(disk.exportEntries());
  assert.equal(memory.get('/summary').at,100);
  assert.equal(memory.get('/summary').data.asOf,'2026-10-31');
  memory.importEntries({'/summary':{data:{asOf:'old'},at:10}});
  assert.equal(memory.get('/summary').data.asOf,'2026-10-31');
});

test('fresh cache avoids requests; expired cache renders immediately while refreshing', async()=>{
  const storage=memoryStorage();
  let api=await load(storage),calls=0;
  api.lastGood.set('/recent?limit=5',rows,Date.now()-api.CLIENT_CACHE_MAX_AGE_MS-1);
  globalThis.fetch=async()=>{calls++;return reply({rows:[{title:'Updated song',plays:30}]});};
  const stale=api.fetchJson('/recent?limit=5');
  assert.deepEqual(stale.data,rows);
  assert.equal(stale.st,'loading');
  await flush();
  assert.equal(calls,1);
  assert.equal(stale.data.rows[0].title,'Updated song');

  api=await load(storage);
  globalThis.fetch=async()=>{calls++;throw Error('should not request fresh cache');};
  const cached=api.fetchJson('/recent?limit=5');
  assert.equal(cached.st,'ok');
  assert.equal(calls,1);
});

test('offline reuses persisted data immediately without starting a request', async()=>{
  const storage=memoryStorage();
  const api=await load(storage);
  api.lastGood.set('/recent?limit=5',rows,Date.now()-api.CLIENT_CACHE_MAX_AGE_MS-1);
  let calls=0;
  globalThis.fetch=async()=>{calls++;throw Error('network should not be used offline');};
  const previousNavigator=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:false}});
  try {
    const cached=api.fetchJson('/recent?limit=5');
    assert.deepEqual(cached.data,rows);
    assert.equal(cached.st,'err');
    assert.equal(cached.code,'offline');
    assert.equal(calls,0);
  } finally {
    if(previousNavigator) Object.defineProperty(globalThis,'navigator',previousNavigator);
    else delete globalThis.navigator;
  }
});

test('server view never displays samples on first-load failure; saved view survives reload and still updates', async () => {
  const storage = memoryStorage();
  let api = await load(storage);
  const ctx = () => ({p:{...api.BASE},screen:'today',id:null,set:()=>{},go:()=>{},goTab:()=>{},swap:()=>{},later:()=>{},ptoast:()=>{}});
  globalThis.fetch = async () => reply({error:'down'},503);
  assert.equal(api.buildVM(ctx()).isLoading,true);
  await flush();
  assert.ok(api.buildVM(ctx()).unavailable);
  const period = {plays:987,tracks:12,artists:4,change:1,progressChange:12.5,progressPreviousPlays:877,listeningSeconds:200000,progressPreviousListeningSeconds:197300,peakProgressPlays:800,peakProgressListeningSeconds:100000,from:'2026-09-28',to:'2026-10-04'};
  const payload = {
    '/artwork': {artists:{},tracks:{},albums:{}},
    '/summary': {asOf:'2026-10-02',week:period,month:period,year:period,total:{plays:9876,songs:3000,artists:400}},
    '/overview?scope=week': {totals:{plays:53},months:[],byHour:[{k:22,plays:13}]},
    '/daily': {byHour:[],days:['2026-09-28','2026-09-29','2026-09-30','2026-10-01','2026-10-02','2026-10-03','2026-10-04'].map(date=>({date,average:2,averageListeningSeconds:3600,plays:0,lastWeek:0,record:30}))},
    '/recent?limit=5': {rows:[]}, '/artists/week?limit=5': {rows:[]},
    '/charts/songs?window=15d&limit=5000': {rows:[{track_id:'TR1',rank:1,title:'Server only title',artist:'Real artist',plays:30}]},
  };
  globalThis.fetch = async url => reply(payload[new URL(url).pathname + new URL(url).search]);
  api.invalidate(()=>true); api.buildVM(ctx()); await flush();
  let vm = api.buildVM(ctx());
  const currentHour = api.vnHour();
  assert.equal(vm.rd.weekHour,`${String(currentHour).padStart(2,'0')}h–${String((currentHour+1)%24).padStart(2,'0')}h · ${currentHour===22?13:0} lượt`);
  assert.equal(vm.wk.plays,'987'); assert.equal(vm.top5[0].title,'Server only title');
  assert.equal(vm.wk.chg,'▲ 110x / ▲ 45m tuần trước');
  assert.equal(vm.mo.chg,'▲ 110x / ▲ 45m tháng trước');
  assert.equal(vm.wk.chgTitle,'Chênh lệch với cùng thứ trong tuần trước');
  assert.equal(vm.mo.chgTitle,'Chênh lệch với cùng ngày trong tháng trước');
  assert.equal(vm.wk.progressChg,'▲ 187x / ▲ 1d 3h tuần cao nhất');
  assert.equal(vm.mo.progressChg,'— chờ đủ ngày'); // October 2: month peak is intentionally hidden until day 3.
  assert.match(vm.wk.averageChg,/x \/ ▲ 2d 2h trung bình$/);
  assert.match(vm.mo.averageChg,/x \/ ▲ 2d 5h trung bình$/);
  assert.doesNotMatch(`${vm.wk.chg} ${vm.wk.progressChg} ${vm.wk.averageChg}`,/•|\u00a0/);
  assert.doesNotMatch(vm.wk.chg,/%/);
  assert.equal(vm.wk.progressCol,'var(--c2)');
  assert.equal(vm.wk.col,'var(--c2)');
  assert.equal(vm.wk.averageCol,'var(--up)');
  api = await load(storage);
  globalThis.fetch = async () => { throw Error('offline'); };
  vm = api.buildVM(ctx());
  assert.equal(vm.wk.plays,'987'); assert.equal(vm.sampleChip,false); // pending background check stays quiet
  api.invalidate(()=>true); api.buildVM(ctx()); // Explicitly refresh fresh saved data while offline.
  await flush(); vm = api.buildVM(ctx());
  assert.equal(vm.rd.weekHour,`${String(currentHour).padStart(2,'0')}h–${String((currentHour+1)%24).padStart(2,'0')}h · ${currentHour===22?13:0} lượt`);
  assert.equal(vm.wk.plays,'987'); assert.equal(vm.sampleChip,true); assert.match(vm.chipText,/đã lưu/); assert.equal(vm.unavailable,undefined);
  payload['/summary'].week = {...period,plays:999};
  globalThis.fetch = async url => reply(payload[new URL(url).pathname + new URL(url).search]);
  api.invalidate(()=>true); api.buildVM(ctx()); await flush();
  assert.equal(api.buildVM(ctx()).wk.plays,'999');
});


test('request timeout retains the last successful response', async () => {
  const api = await load();
  globalThis.fetch = async () => reply(rows);
  api.fetchJson('/recent'); await flush();
  api.invalidate(() => true);
  const originalTimeout = globalThis.setTimeout;
  let abortTimeout;
  globalThis.setTimeout = callback => { abortTimeout = callback; return originalTimeout(() => {}, 0); };
  globalThis.fetch = (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  try {
    const entry = api.fetchJson('/recent');
    abortTimeout(); await flush();
    assert.equal(entry.st, 'err'); assert.equal(entry.status, 'timeout');
    assert.deepEqual(entry.data, rows);
  } finally { globalThis.setTimeout = originalTimeout; }
});

test('read-only refresh reloads server data without syncing Last.fm and keeps data on failure', async()=>{
  const api=await load();const calls=[];
  let fail=false,plays=1;
  globalThis.fetch=async(url,options={})=>{
    calls.push([new URL(url).pathname,options.method||'GET']);
    if(fail)throw Error('offline');
    return reply({rows:[{title:'Saved song',plays}]});
  };
  api.fetchJson('/recent?limit=5');await flush();
  plays=2;
  const refresh=api.refreshServerData();
  assert.equal(api.refreshServerData(),refresh);
  assert.equal(api.fetchJson('/recent?limit=5').data.rows[0].plays,1);
  assert.equal(await refresh,true);
  assert.equal(api.fetchJson('/recent?limit=5').data.rows[0].plays,2);
  fail=true;
  const offline=api.refreshServerData();api.fetchJson('/recent?limit=5');
  assert.equal(await offline,false);
  assert.equal(api.fetchJson('/recent?limit=5').data.rows[0].plays,2);
  assert.ok(calls.every(([path,method])=>path==='/recent' && method==='GET'));
});


test('artwork survives statistics eviction, app reopening and ordinary refresh calls', async()=>{
 const storage=memoryStorage();let api=await load(storage);
 const artwork={artists:{A:'saved.jpg'},tracks:{},albums:{}};
 globalThis.fetch=async()=>reply(artwork);api.fetchJson('/artwork');await flush();
 for(let i=0;i<6;i++)api.lastGood.set('/large/'+i,{rows:['x'.repeat(900000)]});
 api=await load(storage);let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected reload');};
 api.invalidate(()=>true);
 assert.deepEqual(api.fetchJson('/artwork').data,artwork);await flush();assert.equal(calls,0);
});

test('revision checks preserve unchanged data and refresh changed data while displaying saved values',async()=>{
 const api=await load();let revision='1',dataCalls=0;
 globalThis.fetch=async url=>String(url).endsWith('/data-version')?reply({revision,day:'2026-10-24'}):(dataCalls++,reply(rows));
 await api.checkServerChanges();api.fetchJson('/recent');await flush();
 assert.equal(dataCalls,1);assert.equal(await api.checkServerChanges(),false);
 api.fetchJson('/recent');await flush();assert.equal(dataCalls,1);
 revision='2';assert.equal(await api.checkServerChanges(),true);
 const reloading=api.fetchJson('/recent');assert.deepEqual(reloading.data,rows);await flush();assert.equal(dataCalls,2);
});

test('menu detail reads persist and return the saved payload offline after relaunch',async()=>{
  const storage=memoryStorage();let api=await load(storage);
  const path='/song/TR1?history=v3&v=3';
  const detail={track:{title:'Jotun',in_library:1},months:[],allTime:{rank:43}};
  globalThis.fetch=async()=>reply(detail);
  assert.deepEqual(await api.getSavedData(path),detail);
  api=await load(storage);
  const oldNavigator=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  let requests=0;globalThis.fetch=async()=>{requests++;throw Error('offline');};
  try {
    assert.deepEqual(await api.getSavedData(path),detail);
    await assert.rejects(api.getSavedData('/song/never-loaded?history=v3&v=3'));
    assert.equal(requests,0);
  }finally{if(oldNavigator)Object.defineProperty(globalThis,'navigator',oldNavigator);else delete globalThis.navigator;}
});
test('saved artist ranking remains visible when optional enrichment has no offline cache',async()=>{
  const api=await load();
  api.lastGood.set('/artists/alltime?sort=hours&limit=25',{asOf:'2026-10-31',rows:[{artist:'Offline Artist',rank:1,plays:42,hours:3}]});
  api.lastGood.set('/artists/alltime?sort=hours&limit=32',{asOf:'2026-10-31',rows:[{artist:'Offline Artist',rank:1,plays:42,hours:3}]});
  const oldNavigator=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  try {
    const c={p:{...api.BASE,sort:'Giờ nghe',artistFilter:'Tất cả',artistRankAsOf:'',periodListSize:25},screen:'artistsAll',id:null,set:()=>{},go:()=>{},goTab:()=>{},later:()=>{},ptoast:()=>{}};
    const vm=api.buildVM(c);
    assert.equal(vm.unavailable,undefined);
    assert.equal(vm.artistRows[0].name,'Offline Artist');
    // Never replace an unvisited historical month with the current ranking.
    const historical=api.buildVM({...c,p:{...c.p,artistRankAsOf:'2026-09-30'}});
    assert.ok(historical.unavailable);
  }finally{if(oldNavigator)Object.defineProperty(globalThis,'navigator',oldNavigator);else delete globalThis.navigator;}
});

test('saved larger artist board serves smaller offline lists without crossing sort or month',async()=>{
  const api=await load();
  const rows=Array.from({length:50},(_,i)=>({artist:'Artist '+i,rank:i+1}));
  api.lastGood.set('/artists/alltime?sort=hours&limit=100',{asOf:'2026-10-31',rows});
  const small=api.savedArtistBoard(api.lastGood,'/artists/alltime?limit=25&sort=hours');
  assert.equal(small.data.rows.length,25);
  assert.deepEqual(small.data.rows,rows.slice(0,25));
  assert.equal(small.data.asOf,'2026-10-31');
  assert.equal(api.savedArtistBoard(api.lastGood,'/artists/alltime?limit=25&sort=plays'),undefined);
  assert.equal(api.savedArtistBoard(api.lastGood,'/artists/alltime?limit=25&sort=hours&asOf=2026-09-30'),undefined);
  assert.equal(api.savedArtistBoard(api.lastGood,'/artists/alltime?limit=5000&sort=hours'),undefined);
});

test('zero-date view snapshots are saved with a restorable timestamp',async()=>{
  const storage=memoryStorage();const api=await load(storage);
  const store=new api.LastGoodStore('zero-view',storage);
  store.set('view:test',{rows:[]},0);
  assert.ok(store.get('view:test').at>0);
  assert.deepEqual(new api.LastGoodStore('zero-view',storage).get('view:test').data,{rows:[]});
});

test('offline preparation seeds missing boards once and shares concurrent runs',async()=>{
  const api=await load();const calls=[];
  globalThis.fetch=async url=>{calls.push(new URL(url).pathname+new URL(url).search);return reply({rows:[]});};
  const first=api.prepareOfflineRankings();
  assert.equal(api.prepareOfflineRankings(),first);
  await first;
  assert.equal(calls.length,5);
  assert.ok(calls.includes('/artists/alltime?sort=hours&limit=100'));
  assert.ok(calls.includes('/history/songs?top=5000&months=36&history=v3'));
  await api.prepareOfflineRankings();
  assert.equal(calls.length,5);
});
test('legacy zero-date views recover using the native file save time, not a new data time',async()=>{
  const api=await load();
  const entries={'view:today':{at:0,data:{recent:{rows:[]}}},'/recent':{at:100,data:{rows:[]}}};
  const recovered=api.recoverOfflineViewDates(entries,200);
  assert.equal(recovered['view:today'].at,200);
  assert.equal(recovered['/recent'].at,100);
  assert.equal(entries['view:today'].at,0);
});

test('background artwork refresh replaces existing avatars and retains unrelated cached covers', async()=>{
 const api=await load();
 globalThis.fetch=async()=>reply({artists:{Xandria:'old.jpg'},albums:{kept:'album.jpg'},tracks:{}});
 api.fetchJson('/artwork');await flush();
 let finish,calls=0;
 globalThis.fetch=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
 const refreshing=api.refreshMissingLibraryArtwork();
 assert.equal(api.fetchJson('/artwork').data.artists.Xandria,'old.jpg');
 finish(reply({artists:{Xandria:'new.jpg',TCS:'tcs.jpg'},albums:{},tracks:{}}));
 await refreshing;
 assert.equal(api.fetchJson('/artwork').data.artists.Xandria,'new.jpg');
 assert.equal(api.fetchJson('/artwork').data.artists.TCS,'tcs.jpg');
 assert.equal(api.fetchJson('/artwork').data.albums.kept,'album.jpg');
 await api.refreshMissingLibraryArtwork();assert.equal(calls,1);
});

test('remote play revision refreshes Today totals and weekly artists while preserving saved display',async()=>{
 const api=await load();let revision='home-1',plays=15;
 globalThis.fetch=async url=>String(url).endsWith('/data-version')
   ?reply({revision,day:'2026-12-14'})
   :String(url).includes('/summary')?reply({asOf:'2026-12-14',week:{plays},month:{plays:470+plays},year:{plays:3000+plays},total:{plays:24000+plays}})
   :reply({rows:[{artist:'Xandria',plays}],totals:{plays},months:[]});
 await api.checkServerChanges();
 const paths=['/summary','/artists/week?limit=50','/overview?scope=week'];
 for(const path of paths)api.fetchJson(path);
 await flush();
 assert.equal(api.fetchJson('/summary').data.week.plays,15);
 assert.equal(api.fetchJson(paths[1]).data.rows[0].plays,15);
 revision='home-2';plays=16;
 assert.equal(await api.checkServerChanges(),true);
 for(const path of paths)api.fetchJson(path);
 await flush();
 assert.equal(api.fetchJson('/summary').data.week.plays,16);
 for(const path of paths.slice(1))assert.equal(api.fetchJson(path).data.rows[0].plays,16);
});

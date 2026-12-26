import test from 'node:test';
import assert from 'node:assert/strict';
import {transform} from 'esbuild';
import {readFileSync} from 'node:fs';
const {code}=await transform(readFileSync('src/lib/ranking-refresh.ts','utf8'),{loader:'ts',format:'cjs'});
const module={exports:{}};new Function('exports','module',code)(module.exports,module);const exports=module.exports;
const {rankingWindow,rankingPayloadFresh,isRankingPath,screenUsesPlaylistRanking}=exports;
const ms=s=>Date.parse(s+'+07:00');
test('VN midnight and 16:00 boundaries, including resume after multiple missed windows',()=>{
 for(const [now,last,next] of [
 ['2026-12-12T00:00:00','2026-12-12T00:00:00','2026-12-12T16:00:00'],
 ['2026-12-12T15:59:59','2026-12-12T00:00:00','2026-12-12T16:00:00'],
 ['2026-12-12T16:00:00','2026-12-12T16:00:00','2026-12-13T00:00:00'],
 ['2026-12-15T09:00:00','2026-12-15T00:00:00','2026-12-15T16:00:00']])assert.deepEqual(rankingWindow(ms(now)),{last:ms(last),next:ms(next)});
 assert.equal(rankingPayloadFresh(ms('2026-12-12T15:00:00'),ms('2026-12-12T15:59:59')),true);
 assert.equal(rankingPayloadFresh(ms('2026-12-12T15:00:00'),ms('2026-12-12T16:00:00')),true); // clock passage alone never refreshes saved ranks
});
test('all four ranking dependencies are gated; raw playback and synchronization are not',()=>{
 for(const p of ['/ratings?asOf=2026-12-12','/charts/songs?window=at','/artists/alltime','/charts/albums','/overview?scope=all','/history/song-ranks?ids=1','/song/TR1','/artist/In%20Flames','/points/artists'])assert.equal(isRankingPath(p),true,p);
 for(const p of ['/recent','/summary','/daily','/artists/week?limit=50','/overview?scope=week','/overview?limit=50&scope=week','/library/metadata?offset=0','/data-version','/notifications','/plays/reconciliation','/settings/bonus'])assert.equal(isRankingPath(p),false,p);
 assert.equal(screenUsesPlaylistRanking('today'),true);assert.equal(screenUsesPlaylistRanking('artistsAll'),false);assert.equal(screenUsesPlaylistRanking('top100'),false);
});
// Execute actual invalidation functions against a mixed warm cache.
const api=readFileSync('src/lib/api.ts','utf8');
const functions=api.slice(api.indexOf('export function invalidate('),api.indexOf('export async function postJson(')).replaceAll('export function','function');
const compiled=(await transform(functions,{loader:'ts'})).code;
test('completion sync preserves warm ranks; manual refresh invalidates only selected screen paths',()=>{
 const CACHE=new Map(['/ratings','/charts/albums','/recent','/summary','/daily','/artists/week?limit=50','/overview?scope=week'].map(path=>[path,{local:true,st:'ok',data:{rows:[]},at:123}]));
 const forced=new Set();
 const {invalidate,invalidateNativeStats}=new Function('CACHE','FORCE_REFRESH','NATIVE_REFRESH_AFTER_SETTLE','notify','isRankingPath',compiled+';return {invalidate,invalidateNativeStats}')(CACHE,forced,new Set(),()=>{},isRankingPath);
 invalidateNativeStats(()=>true);
 assert.equal(CACHE.get('/ratings').at,123);assert.equal(CACHE.get('/charts/albums').at,123);assert.equal(CACHE.get('/recent').at,0);
 for(const path of ['/summary','/daily','/artists/week?limit=50','/overview?scope=week'])assert.equal(CACHE.get(path).at,0,path);
 invalidate(p=>p==='/ratings',true);
 assert.equal(CACHE.get('/ratings').at,0);assert.equal(CACHE.get('/charts/albums').at,123);
 assert.deepEqual([...forced],['/ratings']);
});
test('saved ranking skips native reads within the window, but manual invalidation bypasses it',async()=>{
 const start=api.indexOf('export function fetchJson('),end=api.indexOf('\nfunction requestServerPage(',start);
 const code=(await transform(api.slice(start,end).replace('export function','function'),{loader:'ts'})).code;
 let calls=0;
 const saved={data:{rows:[{rank:1}]},at:Date.now()},cache=new Map(),force=new Set();
 const store={get:()=>saved,set:(_p,d)=>d};
 const fetchJson=new Function('recordApiRead','CACHE','inspecting','RETRY_MS','artworkStore','libraryMetadataStore','lastGood','savedArtistBoard','validResponse','isRankingPath','rankingPayloadFresh','FORCE_REFRESH','IOS_APP','readLocalStatsPath','notify','NATIVE_REFRESH_AFTER_SETTLE','pruneCompletedMetadataGeneration','CLIENT_CACHE_MAX_AGE_MS',code+';return fetchJson')(()=>{},cache,false,30000,store,store,store,()=>null,()=>true,isRankingPath,rankingPayloadFresh,force,true,()=>{calls++;return Promise.resolve({rows:[{rank:2}]});},()=>{},new Set(),()=>{},86400000);
 assert.equal(fetchJson('/ratings').data.rows[0].rank,1);assert.equal(calls,0);
 force.add('/ratings');fetchJson('/ratings');await new Promise(r=>setImmediate(r));
 assert.equal(calls,1);assert.equal(cache.get('/ratings').data.rows[0].rank,2);
});
test('album aggregation reuses immutable inputs and recalculates after data/settings replacement',async()=>{
 const {code}=await transform(readFileSync('src/lib/ranking-memo.ts','utf8'),{loader:'ts',format:'cjs'});
 const m={exports:{}};new Function('exports','module',code)(m.exports,m);
 let builds=0,revision='a';const calculate=m.exports.memoRankingPair((a,b)=>({sum:a[0]+b[0],build:++builds}),()=>revision);
 const a=[1],b=[2],first=calculate(a,b);assert.equal(calculate(a,b),first);assert.equal(builds,1);
 assert.equal(calculate(a,[3]).sum,4);revision='b';assert.notEqual(calculate(a,b),first);assert.equal(builds,3);
});

test('midnight and 16:00 run once on visible online resume, including across restarts',()=>{
 const saved=new Map();
 const storage={getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value)};
 let now=ms('2026-12-12T16:00:00');
 function launch(){
  const m={exports:{}};
  new Function('exports','module','localStorage','Date',code)(m.exports,m,storage,{now:()=>now});
  return m.exports;
 }
 const app=launch();
 assert.equal(app.activateRankingWindow(now,false),false);
 now=ms('2026-12-12T19:00:00');
 assert.equal(app.activateRankingWindow(now,false),false);
 assert.equal(app.activateRankingWindow(now,true),true);
 assert.equal(app.rankingAutomaticEpoch(),now);
 assert.equal(app.activateRankingWindow(now,true),false);
 now+=6000;
 assert.equal(app.rankingAutomaticEpoch(),0);
 assert.equal(launch().activateRankingWindow(now,true),false);
 now=ms('2026-12-13T09:00:00');
 const morning=launch();
 assert.equal(morning.activateRankingWindow(now,true),true);
 assert.equal(morning.rankingRefreshEpoch(),ms('2026-12-13T00:00:00'));
 assert.equal(launch().activateRankingWindow(now,true),false);
 now=ms('2026-12-13T16:00:00');
 assert.equal(app.activateRankingWindow(now,true),true);
 now=ms('2026-12-14T00:00:01');
 assert.equal(app.activateRankingWindow(now,true),true);
 assert.equal(launch().activateRankingWindow(now,true),false);
 // Miss midnight and 16:00 while offline. Only the latest slot runs.
 now=ms('2026-12-15T00:00:00');
 assert.equal(app.activateRankingWindow(now,false),false);
 now=ms('2026-12-15T16:00:00');
 assert.equal(app.activateRankingWindow(now,false),false);
 now=ms('2026-12-15T20:00:00');
 assert.equal(app.activateRankingWindow(now,true),true);
 assert.equal(app.rankingRefreshEpoch(),ms('2026-12-15T16:00:00'));
 assert.equal(app.activateRankingWindow(now,true),false);
 assert.equal(launch().activateRankingWindow(now,true),false);
 now=ms('2026-12-17T08:00:00');
 const later=launch();
 assert.equal(later.activateRankingWindow(now,true),true);
 assert.equal(later.rankingRefreshEpoch(),ms('2026-12-17T00:00:00'));
 assert.equal(launch().activateRankingWindow(now,true),false);
});


test('activity waits 10s after wake/online then 5 minutes; suspends and cleans up',async()=>{
 const source=api.slice(api.indexOf('export function useServerUpdates()'),api.indexOf('// Vẽ lại component'));
 const js=(await transform(source.replace('export function','function'),{loader:'ts'})).code;
 let dispose,foreground,checks=0,id=0;
 const timers=new Map(),events=new Map();
 const document={hidden:false,addEventListener:(n,f)=>events.set(n,f),removeEventListener:n=>events.delete(n)},navigator={onLine:true};
 const window={addEventListener:(n,f)=>events.set(n,f),removeEventListener:n=>events.delete(n)};
 const later=(fn,ms)=>{timers.set(++id,{fn,ms});return id;};
 const fire=ms=>{const entry=[...timers].find(([,t])=>t.ms===ms);assert.ok(entry,`timer ${ms}`);timers.delete(entry[0]);entry[1].fn();};
 const factory=new Function('useEffect','DATA_SOURCE','ServerRefreshSchedule','Date','checkServerChanges','setTimeout','clearTimeout','document','navigator','activateRankingWindow','rankingWindow','serverRefreshWindow','refreshSharedPreferences','refreshMissingLibraryArtwork','subscribeAppForeground','window',js+';return useServerUpdates');
 const hook=factory(fn=>{dispose=fn();},'Server',class{takeDue(){return false;}},Date,()=>{checks++;},later,key=>timers.delete(key),document,navigator,()=>false,()=>({next:Date.now()+60000}),()=>({next:Date.now()+60000}),async()=>{},()=>{},fn=>{foreground=fn;return ()=>{};},window);
 hook();assert.equal(checks,0);
 fire(10000);assert.equal(checks,1);
 fire(300000);assert.equal(checks,2);
 document.hidden=true;events.get('visibilitychange')();assert.ok(![...timers.values()].some(t=>t.ms===300000));
 document.hidden=false;foreground();assert.equal(checks,2);fire(10000);assert.equal(checks,3);
 navigator.onLine=false;events.get('offline')();assert.ok(![...timers.values()].some(t=>t.ms===300000));
 navigator.onLine=true;events.get('online')();assert.equal(checks,3);fire(10000);assert.equal(checks,4);
 dispose();assert.equal(timers.size,0);assert.equal(events.size,0);
});

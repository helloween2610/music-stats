import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const fixtures = {
  '@/config': `export const IOS_APP=true, BROWSER_PREVIEW=false, DATA_SOURCE='Server', API_BASE='https://stats.test', API_TOKEN='test';`,
  './api': `export const invalidate=()=>globalThis.syncFixture.invalidations++; export const getFresh=async path=>{globalThis.syncFixture.freshCalls.push(path);return globalThis.syncFixture.cloudLibrary || {};}; export const postJson=async()=>{throw Error('unexpected server fallback')};`,
  './fmt': `export const vn=String;`,
  './discovery': `export const invalidateAppleLinks=()=>{};`,
  './playlists': `export const refreshPlaylistSnapshotNow=async()=>{globalThis.syncFixture.playlistInvalidations++;};`,
  './local-library': `export const refreshLocalLibrary=async()=>{globalThis.syncFixture.localRefreshes++;return [];};`,
  './ios-bridge': `
    export const loadNativeLibraryChangeState=async()=>{globalThis.syncFixture.reads++;return globalThis.syncFixture.state;};
    export const syncLibraryInNativeApp=()=>globalThis.syncFixture.sync();
    export const watchNativeLibraryChanges=async(listener)=>{
      globalThis.syncFixture.nativeListener=listener;
      return ()=>{globalThis.syncFixture.nativeListener=null;};
    };
  `,
};
const compiled = await build({
  entryPoints:['src/lib/sync.ts'], bundle:true, write:false, format:'esm', platform:'node',
  plugins:[{name:'sync-fixtures',setup(build){
    build.onResolve({filter:/.*/},args=>fixtures[args.path] ? {path:args.path,namespace:'fixture'} : undefined);
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:fixtures[args.path]}));
  }}],
});
let instance=0;
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function setup() {
  const fixture={state:{revision:'one',needsSync:true,settling:false,syncing:false},reads:0,uploads:0,invalidations:0,playlistInvalidations:0,localRefreshes:0,patches:[],timers:new Map(),nativeListener:null,nextTimer:1,freshCalls:[],cloudLibrary:null};
  fixture.sync=async()=>{fixture.uploads++;fixture.state={...fixture.state,needsSync:false};return {summary:{playlists:2}};};
  globalThis.syncFixture=fixture;
  globalThis.window=Object.assign(new EventTarget(),{
    setTimeout:fn=>{const id=fixture.nextTimer++;fixture.timers.set(id,fn);return id;},
    clearTimeout:id=>fixture.timers.delete(id),
  });
  globalThis.document=Object.assign(new EventTarget(),{hidden:false});
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:true}});
  const app=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text+`\n// ${instance++}`).toString('base64'));
  fixture.app=app;
  fixture.start=()=>app.startNativeLibraryChangeSync(patch=>fixture.patches.push(patch));
  fixture.emit=async()=>{fixture.nativeListener?.({revision:fixture.state.revision});await flush();};
  fixture.runTimers=async()=>{const timers=[...fixture.timers.values()];fixture.timers.clear();for(const fn of timers)fn();await flush();};
  return fixture;
}

test('a settled library change syncs once and refreshes playlist and API caches',async()=>{
  const f=await setup(), stop=f.start();
  await flush();
  assert.equal(f.uploads,1);
  assert.equal(f.playlistInvalidations,1);
  assert.equal(f.localRefreshes,1);
  assert.equal(f.invalidations,1);
  assert.deepEqual(f.patches,[{libBusy:true},{libBusy:false}]);
  stop();
});

test('automatic cadence reads authoritative cloud status instead of the local library payload',async()=>{
  const f=await setup();
  f.cloudLibrary={sync:[{key:'library',updated_at:new Date().toISOString()}],libraryRequest:null};
  const synced=await f.app.maybeAutoSyncLibrary(false,patch=>f.patches.push(patch),()=>{});
  assert.equal(synced,false);
  assert.deepEqual(f.freshCalls,['/library?cloudStatus=1']);
  assert.equal(f.uploads,0,'a recent cloud sync must not start another native scan');
});

test('unchanged, debouncing and native in-flight states do not upload',async()=>{
  for(const state of [{needsSync:false},{settling:true},{syncing:true}]){
    const f=await setup();Object.assign(f.state,state);
    const stop=f.start();await flush();
    assert.equal(f.uploads,0);stop();
  }
});

test('a native no-change result records the revision without invalidating server data',async()=>{
  const f=await setup();
  f.sync=async()=>{f.uploads++;f.state={...f.state,needsSync:false};return {summary:{mode:'delta',delta_tracks:0,removed:0,added:0,changed:0,missing:0,metadata_changed:0}};};
  const stop=f.start();await flush();
  assert.equal(f.uploads,1);
  assert.equal(f.invalidations,0);
  assert.equal(f.playlistInvalidations,0);
  assert.equal(f.localRefreshes,1);
  stop();
});

test('hidden or offline app defers pending changes until foreground or online',async()=>{
  const f=await setup();document.hidden=true;
  const stop=f.start();await flush();assert.equal(f.reads,0);
  document.hidden=false;navigator.onLine=false;
  document.dispatchEvent(new Event('visibilitychange'));await flush();assert.equal(f.reads,0);
  navigator.onLine=true;window.dispatchEvent(new Event('online'));await flush();
  assert.equal(f.uploads,1);stop();
});

test('failed sync retains pending change, backs off, and retries on reconnect',async()=>{
  const f=await setup(), success=f.sync;
  f.sync=async()=>{f.uploads++;throw Error('offline');};
  const stop=f.start();await flush();
  assert.equal(f.uploads,1);assert.equal(f.invalidations,0);assert.equal(f.state.needsSync,true);
  f.sync=success;window.dispatchEvent(new Event('online'));await flush();
  assert.equal(f.uploads,2);assert.equal(f.playlistInvalidations,1);stop();
});

test('manual sync cannot overlap automatic sync; changes during upload are checked again',async()=>{
  const f=await setup();let finish;
  f.sync=()=>{f.uploads++;return new Promise(resolve=>{finish=resolve;});};
  const stop=f.start();await flush();
  assert.equal(await f.app.syncLibrary(false,()=>{},()=>{}),false);
  assert.equal(f.uploads,1);
  f.state={...f.state,revision:'two'};
  await f.emit();
  finish({summary:{playlists:2}});await flush();
  assert.equal(f.uploads,2);
  finish({summary:{playlists:2}});await flush();stop();
});

test('disposing watcher removes polling and foreground listeners',async()=>{
  const f=await setup();f.state.needsSync=false;
  const stop=f.start();await flush();const reads=f.reads;stop();
  window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('online'));
  document.dispatchEvent(new Event('visibilitychange'));await f.emit();
  assert.equal(f.reads,reads);assert.equal(f.timers.size,0);
});

test('native change event starts sync without a repeating timer',async()=>{
  const f=await setup();f.state.needsSync=false;
  const stop=f.start();await flush();
  assert.equal(f.uploads,0);assert.equal(f.timers.size,0);
  f.state={revision:'two',needsSync:true,settling:false,syncing:false};
  await f.emit();
  assert.equal(f.uploads,1);assert.equal(f.timers.size,0);
  stop();
});

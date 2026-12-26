import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {resolve} from 'node:path';

const compiled=await build({
  stdin:{contents:`export {loadPlaylistSnapshot} from './src/lib/playlists';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  plugins:[{name:'mac-playlist-first-paint',setup(bundle){
    bundle.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'fixture'}));
    bundle.onResolve({filter:/^@\/data\//},args=>({path:resolve('src',args.path.slice(2))}));
    bundle.onResolve({filter:/^\.\/ios-bridge$/},()=>({path:'ios-bridge',namespace:'fixture'}));
    bundle.onResolve({filter:/^@capacitor\/filesystem$/},()=>({path:'filesystem',namespace:'fixture'}));
    bundle.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='config'?`
      export const API_BASE='https://playlist.test'; export const API_TOKEN='same-device-token';
      export const CAN_WRITE=true; export const DATA_SOURCE='Server'; export const FETCH_TIMEOUT_MS=1000;
      export const IOS_APP=globalThis.TEST_PLATFORM==='ios'; export const MAC_APP=globalThis.TEST_PLATFORM==='mac';
      export const BROWSER_PREVIEW=false; export const PREVIEW_PLAYER=false; export const MAC_NATIVE_BRIDGE=false;
      export const NATIVE_LOOPBACK_ORIGIN='http://127.0.0.1:0';
    `:args.path==='filesystem'?`
      export const Directory={Data:'DATA'}; export const Encoding={UTF8:'utf8'};
      export const Filesystem={readFile:async()=>{throw Error('missing')},writeFile:async()=>{},deleteFile:async()=>{},rename:async()=>{}};
    `:`
      export const loadNativePlaylistSnapshotInNativeApp=()=>{globalThis.nativeRosterCalls++;return globalThis.nativeRosterPromise;};
      export const loadLocalPlaylistProjectionSettingsInNativeApp=async()=>null;
      export const loadLocalSettingInNativeApp=async()=>null;
      export const loadPlaylistPreferencesInNativeApp=async()=>null;
      export const savePlaylistPreferenceInNativeApp=async()=>false;
      export const syncPlaylistPreferenceCommandsInNativeApp=async()=>null;
      export const readPlaylistRosterStatusInNativeApp=async()=>null;
      export const readPlaylistRosterFileInNativeApp=()=>globalThis.fileRosterPromise;
      export const writePlaylistRosterFileInNativeApp=async()=>true;
      export const readPlaylistRosterDiagnosticInNativeApp=async()=>null;
      export const writePlaylistRosterDiagnosticInNativeApp=async()=>true;
    `}));
  }}],
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
});

const track={title:'Song',artist:'Artist',album:'Album',persistentId:'PID'};
const snapshot=source=>({exportedAt:'2026-11-27T00:00:00Z',source,folders:['Folder'],playlists:[
  {id:'playlist',name:'Playlist',folder:'Folder',path:'Folder',items:['track']},
],tracks:{track}});
function releaseSizedSnapshot(source) {
  const tracks=Object.fromEntries(Array.from({length:5_820},(_,index)=>{
    const id=`track-${index}`;
    return [id,{...track,title:`Song ${index}`,persistentId:`PID${String(index).padStart(8,'0')}`}];
  }));
  const ids=Object.keys(tracks);
  const playlists=Array.from({length:386},(_,index)=>({
    id:`playlist-${index}`,name:`Playlist ${index}`,folder:'Folder',path:'Folder',
    items:Array.from({length:index<178?120:119},(__,item)=>ids[(index*119+item)%ids.length]),
  }));
  return {exportedAt:'2026-11-27T00:00:00Z',source,folders:['Folder'],playlists,tracks};
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let serial=0;
async function load(platform,cachedSource,cachedOverride){
  globalThis.TEST_PLATFORM=platform;
  globalThis.nativeRosterCalls=0;
  let resolveFile,resolveNative;
  globalThis.fileRosterPromise=new Promise(resolve=>{resolveFile=resolve;});
  globalThis.nativeRosterPromise=new Promise(resolve=>{resolveNative=resolve;});
  const cached=cachedOverride || snapshot(cachedSource);
  const storageValue=JSON.stringify({latest:{data:cached,at:1_764_000_000_000,generation:'same-device-complete-v1'}});
  const animationFrames=[];
  delete globalThis.document;
  globalThis.window={
    localStorage:{getItem:key=>key.includes(':playlist-device-roster:v2')?storageValue:null,setItem:()=>{},removeItem:()=>{}},
    dispatchEvent:()=>{},addEventListener:()=>{},removeEventListener:()=>{},setTimeout,
    requestAnimationFrame:callback=>{animationFrames.push(callback);return animationFrames.length;},
  };
  Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  globalThis.fetch=async()=>{throw Error('first paint must stay local');};
  const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text+`\n//${platform}-${serial++}`).toString('base64'));
  return {api,resolveFile,resolveNative,cached,animationFrames};
}

test('Mac renders a verified same-platform LastGood roster before native SQLite hydration settles',async()=>{
  const cached=releaseSizedSnapshot('macOS Media Library');
  assert.equal(cached.playlists.reduce((sum,playlist)=>sum+playlist.items.length,0),46_112);
  const fixture=await load('mac','macOS Media Library',cached);
  const pending=fixture.api.loadPlaylistSnapshot();
  const first=await Promise.race([pending,wait(100).then(()=>null)]);
  assert.ok(first,'verified Mac LastGood must not wait for the multi-megabyte native transfer');
  assert.equal(first.source,'macOS Media Library');
  assert.equal(globalThis.nativeRosterCalls,0,'native verification must begin only after the cached first paint');
  assert.equal(fixture.animationFrames.length,1);
  fixture.resolveFile(null);
  fixture.resolveNative(fixture.cached);
});

test('iOS keeps the same cache gated until the current native SQLite row is checked',async()=>{
  const fixture=await load('ios','iOS Music Library');
  const pending=fixture.api.loadPlaylistSnapshot();
  assert.equal(await Promise.race([pending.then(()=>true),wait(50).then(()=>false)]),false);
  fixture.resolveFile(null);
  fixture.resolveNative(fixture.cached);
  assert.equal((await pending).source,'iOS Music Library');
});

test('Mac rejects a verified roster from the iPhone namespace',async()=>{
  const fixture=await load('mac','iOS Music Library');
  const pending=fixture.api.loadPlaylistSnapshot();
  assert.equal(await Promise.race([pending.then(()=>true),wait(50).then(()=>false)]),false);
  fixture.resolveFile(null);
  fixture.resolveNative(snapshot('macOS Media Library'));
  assert.equal((await pending).source,'macOS Media Library');
});

test('Mac resumes one deferred native verification after a hidden first paint becomes visible',async()=>{
  const fixture=await load('mac','macOS Media Library');
  const documentListeners=new Map();
  globalThis.document={
    visibilityState:'visible',
    addEventListener:(name,listener)=>documentListeners.set(name,listener),
    removeEventListener:(name,listener)=>{if(documentListeners.get(name)===listener)documentListeners.delete(name);},
  };
  assert.equal((await fixture.api.loadPlaylistSnapshot()).source,'macOS Media Library');
  globalThis.document.visibilityState='hidden';
  fixture.animationFrames.shift()?.(0);
  fixture.animationFrames.shift()?.(0);
  assert.equal(globalThis.nativeRosterCalls,0);
  assert.equal(typeof documentListeners.get('visibilitychange'),'function');
  fixture.resolveFile(null);
  globalThis.document.visibilityState='visible';
  documentListeners.get('visibilitychange')?.();
  fixture.animationFrames.shift()?.(0);
  fixture.animationFrames.shift()?.(0);
  await wait(175);
  assert.equal(globalThis.nativeRosterCalls,1);
  fixture.resolveNative(fixture.cached);
});

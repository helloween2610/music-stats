import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {resolve} from 'node:path';

const playlist=(id,name,items)=>({id,name,folder:'Apple Music',path:'Apple Music',items});
const snapshot=(playlists,tracks)=>({exportedAt:'2026-11-27T00:00:00Z',source:'iOS Music Library',folders:['Apple Music'],playlists,tracks});
const fixture=()=>{
  const ids=Array.from({length:200},(_,index)=>`track-${index}`);
  const tracks=Object.fromEntries(ids.map((id,index)=>[id,{title:`Track ${index}`,artist:'Band',album:`Album ${Math.floor(index/10)}`,persistentId:id,inLibrary:true}]));
  const full=snapshot([
    playlist('best','__Best albums',ids.slice(0,146)),
    playlist('target','Target playlist',ids.slice(0,37)),
    ...Array.from({length:384},(_,index)=>playlist(`list-${index}`,`List ${index}`,[ids[index%ids.length]])),
  ],tracks);
  return {ids,tracks,full};
};

async function compile() {
  return build({stdin:{contents:`export {loadPlaylistSnapshot} from './src/lib/playlists';`,resolveDir:process.cwd(),loader:'ts'},
    bundle:true,write:false,format:'esm',platform:'browser',
    plugins:[{name:'offline-completeness',setup(build){
      build.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'fixture'}));
      build.onResolve({filter:/^@\/data\//},args=>({path:resolve('src',args.path.slice(2))}));
      build.onResolve({filter:/^\.\/ios-bridge$/},()=>({path:'ios-bridge',namespace:'fixture'}));
      build.onResolve({filter:/^@capacitor\/filesystem$/},()=>({path:'filesystem',namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='config'?`
        export const API_BASE='https://offline.test';export const API_TOKEN='token';export const CAN_WRITE=true;
        export const DATA_SOURCE='Server';export const FETCH_TIMEOUT_MS=1000;export const IOS_APP=true;
        export const MAC_APP=false;export const BROWSER_PREVIEW=false;export const PREVIEW_PLAYER=false;
        export const MAC_NATIVE_BRIDGE=false;export const NATIVE_LOOPBACK_ORIGIN='http://127.0.0.1:0';
      `:args.path==='filesystem'?`export const Directory={Data:'DATA'};export const Encoding={UTF8:'utf8'};export const Filesystem={};`:`
        export const loadNativePlaylistSnapshotInNativeApp=async()=>globalThis.nativePlaylistSnapshot;
        export const loadLocalPlaylistProjectionSettingsInNativeApp=async()=>null;
        export const loadLocalSettingInNativeApp=async()=>null;
        export const loadPlaylistPreferencesInNativeApp=async()=>null;
        export const savePlaylistPreferenceInNativeApp=async()=>false;
        export const syncPlaylistPreferenceCommandsInNativeApp=async()=>null;
        export const readPlaylistRosterStatusInNativeApp=async()=>null;
        export const readPlaylistRosterFileInNativeApp=async()=>globalThis.rosterFile?JSON.stringify(globalThis.rosterFile):null;
        export const writePlaylistRosterFileInNativeApp=async()=>true;
        export const readPlaylistRosterDiagnosticInNativeApp=async()=>null;
        export const writePlaylistRosterDiagnosticInNativeApp=async()=>true;
      `}));
    }}],define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}});
}

test('fresh offline WebView retains the verified complete roster when MediaPlayer is unavailable',async()=>{
  const {full}=fixture();
  globalThis.rosterFile={version:2,savedAt:Date.now(),generation:'same-device-complete-v1',snapshot:full};
  globalThis.nativePlaylistSnapshot=null;
  const values=new Map();
  globalThis.window={localStorage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)},dispatchEvent:()=>{}};
  Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  globalThis.fetch=async()=>{throw new Error('offline');};
  const built=await compile();
  const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
  const result=await api.loadPlaylistSnapshot();
  assert.equal(result.bestAlbumPlaylist?.items.length,146);
  assert.equal(result.playlists.find(row=>row.name==='Target playlist')?.items.length,37);
});

test('partial offline MediaPlayer capture cannot shrink committed Best album or playlist order',async()=>{
  const {ids,tracks,full}=fixture();
  globalThis.rosterFile={version:2,savedAt:Date.now(),generation:'same-device-complete-v1',snapshot:full};
  globalThis.nativePlaylistSnapshot=snapshot([
    playlist('best','__Best albums',ids.slice(0,23)),
    playlist('target','Target playlist',ids.slice(0,9)),
    ...full.playlists.slice(2,12),
  ],tracks);
  const values=new Map();
  globalThis.window={localStorage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)},dispatchEvent:()=>{}};
  Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
  globalThis.fetch=async()=>{throw new Error('offline');};
  const built=await compile();
  const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n// partial').toString('base64'));
  const result=await api.loadPlaylistSnapshot();
  assert.deepEqual(result.bestAlbumPlaylist?.items,ids.slice(0,146));
  assert.deepEqual(result.playlists.find(row=>row.name==='Target playlist')?.items,ids.slice(0,37));
});

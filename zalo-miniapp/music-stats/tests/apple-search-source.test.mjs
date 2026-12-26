import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({stdin:{contents:"export {searchAppleMusic} from './src/lib/discovery';",resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node',define:{'import.meta.env':'{}'},plugins:[{name:'fixtures',setup(b){
 const modules={
 '@/config':`export const API_BASE='https://fixture',API_TOKEN='',BROWSER_PREVIEW=false,IOS_APP=true,MAC_APP=false;`,
 './ios-bridge':`export const searchAppleMusicInNativeApp=async()=>{globalThis.nativeCalls++;return globalThis.nativeResult;};export const loadAppleAlbumTracksInNativeApp=async()=>null,loadAppleArtistInNativeApp=async()=>null,loadLocalSettingInNativeApp=async()=>null;`,
 './last-good':`export const cacheScope=()=>'';export class LastGoodStore{get(){return null;}set(){}}`,
 './offline-snapshot':`export const registerOfflineStore=()=>{};`
 };b.onResolve({filter:/.*/},a=>Object.hasOwn(modules,a.path)?{path:a.path,namespace:'f'}:undefined);b.onLoad({filter:/.*/,namespace:'f'},a=>({contents:modules[a.path]}));}}]});
const api=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('native uses the same full search response as preview before a smaller local result',async()=>{
 globalThis.nativeCalls=0;globalThis.nativeResult={status:'found',artists:[],songs:[{id:'1'}]};
 const songs=Array.from({length:18},(_,i)=>({id:String(i)}));
 globalThis.fetch=async()=>Response.json({status:'found',artists:[],songs});
 assert.equal((await api.searchAppleMusic("Valkyrie's Fire")).songs.length,18);assert.equal(nativeCalls,0);
});
test('server failure retains native fallback',async()=>{
 globalThis.nativeCalls=0;globalThis.fetch=async()=>{throw Error('offline server');};
 assert.equal((await api.searchAppleMusic('fallback')).songs.length,1);assert.equal(nativeCalls,1);
});

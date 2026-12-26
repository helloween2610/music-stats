import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
const compiled=await build({entryPoints:['src/lib/presentation-preferences-sync.ts'],bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'fixture',setup(b){
 const m={
 './periodic-refresh':`export const windowRefreshGate=()=>({due:()=>false,complete:()=>{}});`,
 '@/config':`export const CAN_WRITE=true,IOS_APP=true;`,
 '@/lib/api':`export const getFresh=()=>globalThis.h.read();export const postJson=async(p,v)=>{globalThis.h.posts.push(v);return {status:200,data:{settings:{...v,updatedAt:'pushed'}}};};`,
 '@/lib/appearance-preferences':`export const readAppearancePreferences=()=>globalThis.h.appearance;export const replaceAppearancePreferences=v=>{globalThis.h.appearance=v;};`,
 '@/lib/interface-preferences':`export const readInterfacePreferences=()=>({});export const replaceInterfacePreferences=()=>{};`,
 '@/lib/foreground':`export const subscribeAppForeground=f=>{globalThis.h.foreground=f;};`
 };b.onResolve({filter:/.*/},a=>Object.hasOwn(m,a.path)?{path:a.path,namespace:'f'}:undefined);b.onLoad({filter:/.*/,namespace:'f'},a=>({contents:m[a.path]}));}}]});
let n=0;
async function load(state={}){
 const events=new Map();globalThis.h={appearance:{collect:'cyan'},posts:[],read:async()=>({settings:{appearancePreferences:{collect:'amber'},interfacePreferences:{},updatedAt:'new'}})};
 globalThis.window={localStorage:{getItem:()=>JSON.stringify(state),setItem:()=>{}},addEventListener:(k,v)=>events.set(k,v)};
 Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
 const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text+`\n//${n++}`).toString('base64'));
 await new Promise(r=>setImmediate(r));return {api,events};
}
test('startup and foreground apply fresh settings despite completed ranking window',async()=>{
 const {events}=await load({dirty:false,updatedAt:'old'});assert.equal(h.appearance.collect,'amber');
 h.read=async()=>({settings:{appearancePreferences:{collect:'green'},interfacePreferences:{},updatedAt:'new2'}});
 h.foreground();await new Promise(r=>setImmediate(r));assert.equal(h.appearance.collect,'green');
 h.read=async()=>({settings:{appearancePreferences:{collect:'gold'},interfacePreferences:{},updatedAt:'new3'}});
 events.get('online')();await new Promise(r=>setImmediate(r));assert.equal(h.appearance.collect,'gold');assert.equal(h.posts.length,0);
});
test('settings committed during an older read are applied by a forced follow-up',async()=>{
 const {api}=await load();let settle;h.read=()=>new Promise(r=>{settle=r;});
 const old=api.syncPresentationPreferences(true);const committed=api.syncPresentationPreferences(true);
 h.read=async()=>({settings:{appearancePreferences:{collect:'red'},interfacePreferences:{},updatedAt:'latest'}});
 settle({settings:{appearancePreferences:{collect:'cyan'},interfacePreferences:{},updatedAt:'stale'}});
 await Promise.all([old,committed]);assert.equal(h.appearance.collect,'red');
});
test('pending local changes upload first; offline refresh makes no request',async()=>{
 await load({dirty:true});assert.equal(h.posts.length,1);assert.equal(h.posts[0].appearancePreferences.collect,'cyan');
 navigator.onLine=false;h.read=()=>assert.fail('offline read');h.foreground();await new Promise(r=>setImmediate(r));assert.equal(h.posts.length,1);
});

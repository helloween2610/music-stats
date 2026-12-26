import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {build} from 'esbuild';

test('production browser bundle retains the Mac native outbox drain',()=>{
  execFileSync('npm',['run','build:web'],{stdio:'pipe'});
  const html=readFileSync('dist-web/mac.html','utf8');
  const asset=html.match(/<script[^>]+src="\.\/(assets\/app-[^"]+\.js)"/)?.[1];
  assert.ok(asset,'Mac entry references the shared production app bundle');
  const source=readFileSync(`dist-web/${asset}`,'utf8');
  // Vite folds BROWSER_PREVIEW=true and IOS_APP=false in the web/Mac bundle;
  // the remaining runtime Mac query flag must still control the native path.
  assert.match(source,/PREVIEW_ONLY = !MAC_APP/);
  assert.match(source,/stats:native-play-outbox/);
  assert.match(source,/addEventListener\(NATIVE_PLAY_OUTBOX_EVENT, drain\)/);
  assert.match(source,/loadNativeCompletedPlayOutbox/);
  assert.match(source,/\/plays\/native/);
  assert.doesNotMatch(source,/function startNativeCompletedPlaySync\(\) \{\s*return \(\) => \{\};\s*\}/);
});

const compiled=await build({
  entryPoints:['src/lib/native-play-sync.ts'],bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{"VITE_BROWSER_PREVIEW":"true"}'},
  plugins:[{name:'native-preview-contract',setup(builder){
    builder.onResolve({filter:/^@\/lib\/api$/},()=>({path:'api',namespace:'stub'}));
    builder.onResolve({filter:/^@\/lib\/ios-bridge$/},()=>({path:'bridge',namespace:'stub'}));
    builder.onLoad({filter:/.*/,namespace:'stub'},({path})=>({loader:'js',contents:path==='api'
      ? `export const invalidate=()=>{};`
      : `export const loadNativeCompletedPlayOutbox=async()=>{globalThis.nativeLoads=(globalThis.nativeLoads||0)+1;return {events:[],pending:0,dropped:0}};
         export const acknowledgeNativeCompletedPlayOutbox=async()=>0;
         export const saveCloudCompletedPlayInNativeApp=async()=>true;
         export const loadLocalRecentInNativeApp=async()=>({rows:[]});
         export const loadNativePlayExportStatusInNativeApp=async()=>({ready:true,rows:[]});`,
    }));
  }}],
});
const moduleText=Buffer.from(compiled.outputFiles[0].text).toString('base64');

const shell=(search='')=>{
  const listeners=new Map();
  const storage=new Map();
  return {
    location:{pathname:'/',search},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value))},
    addEventListener:(type,listener)=>listeners.set(type,listener),
    removeEventListener:(type,listener)=>{if(listeners.get(type)===listener)listeners.delete(type);},
    listener:type=>listeners.get(type),
  };
};

test('real preview config enables Mac native drain but leaves standalone browser preview inert',async()=>{
  Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
  globalThis.fetch=async()=>({ok:true,status:200,json:async()=>({acceptedEventIds:[],rejectedEvents:[]})});

  globalThis.nativeLoads=0;
  globalThis.window=shell('?desktop=1&mac=1&native=1&bridgePort=8765');
  const mac=await import(`data:text/javascript;base64,${moduleText}#mac`);
  const stopMac=mac.startNativeCompletedPlaySync();
  await mac.flushNativeCompletedPlays(true);
  assert.equal(globalThis.nativeLoads,1);
  assert.equal(typeof window.listener(mac.NATIVE_PLAY_OUTBOX_EVENT),'function');
  stopMac();

  globalThis.nativeLoads=0;
  globalThis.window=shell('');
  const preview=await import(`data:text/javascript;base64,${moduleText}#preview`);
  preview.startNativeCompletedPlaySync();
  await preview.flushNativeCompletedPlays(true);
  assert.equal(globalThis.nativeLoads,0);
  assert.equal(window.listener(preview.NATIVE_PLAY_OUTBOX_EVENT),undefined);
});

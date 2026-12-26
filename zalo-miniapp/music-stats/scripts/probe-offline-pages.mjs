// Read-only: render view models from a copied device snapshot with network denied.
// node scripts/probe-offline-pages.mjs /absolute/path/offline-snapshot-v1.json
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
const path=process.argv[2];if(!path)throw Error('Pass a copied device snapshot path.');
globalThis.nativeOfflineFixture=JSON.parse(await readFile(path,'utf8'));
globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}}};
Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
let calls=0;globalThis.fetch=async()=>{calls++;throw Error('Network disabled by offline probe');};
const built=await build({stdin:{contents:`export {offlinePageContexts} from './src/lib/offline-pages';export {buildVM,inspectOfflineScreen} from './src/vm';export {restoreOfflineStores} from './src/lib/offline-snapshot';export {lastGood} from './src/lib/api';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',define:{'import.meta.env':'{"VITE_IOS_APP":"true"}','process.env.NODE_ENV':'"production"'},plugins:[{name:'device-file',setup(b){b.onResolve({filter:/^@capacitor\/filesystem$/},()=>({path:'filesystem',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`export const Directory={Data:'DATA'},Encoding={UTF8:'utf8'},Filesystem={readFile:async()=>({data:JSON.stringify(globalThis.nativeOfflineFixture)}),writeFile:async()=>{}};`}));}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
await app.restoreOfflineStores();
const asOf=app.lastGood.get('/summary')?.data?.asOf;if(!asOf)throw Error('No saved summary.');
const results=[];
for(const c of app.offlinePageContexts(asOf)){
 const inspected=app.inspectOfflineScreen(c);const vm=app.buildVM(c);
	 const missingPaths=[...inspected.paths].filter(p=>!Object.values(globalThis.nativeOfflineFixture.stores).some(s=>s[p]));
	 results.push({screen:c.screen,id:c.id,scope:c.screen==='overview'?c.p.scope:undefined,sort:c.screen==='artistsAll'?c.p.sort:undefined,ready:!vm.unavailable&&!vm.isLoading,primaryState:inspected.value.st,missing:missingPaths.length,missingPaths,rows:Object.fromEntries(Object.entries(vm).filter(([k,v])=>/Rows$/.test(k)&&Array.isArray(v)).map(([k,v])=>[k,v.length]))});
}
console.log(JSON.stringify({savedAt:new Date(globalThis.nativeOfflineFixture.savedAt).toISOString(),asOf,networkCalls:calls,ready:results.filter(r=>r.ready).length,total:results.length,results},null,2));
if(calls||results.some(r=>!r.ready))process.exitCode=1;

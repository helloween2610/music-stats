import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const fixture={};let serial=0;
const {outputFiles}=await build({entryPoints:['src/lib/local-library.ts'],bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'fixture',setup(b){
 b.onResolve({filter:/^@\/config$|^\.\/ios-bridge$|export-metadata\.json$/},a=>({path:a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='@/config'?`export const IOS_APP=true,MAC_APP=false,BROWSER_PREVIEW=false;`:a.path.includes('export-metadata')?`export default {items:{}};`:`export const NATIVE_PLAYBACK_CHANGED_EVENT='completed';export const loadNativeLibrarySnapshotInNativeApp=()=>globalThis.libraryFixture.load();export const watchNativeLibraryChanges=async f=>{globalThis.libraryFixture.change=f;return ()=>globalThis.libraryFixture.removed++};`}));
}}]});
async function setup(){
 Object.assign(fixture,{reads:0,removed:0,change:null,data:[{id:'a',apple_pid:'1',artist:'Band',album:'Album',title:'Song',last_played:'2026-12-01'}]});fixture.load=async()=>{fixture.reads++;return structuredClone(fixture.data)};globalThis.libraryFixture=fixture;const handlers={};globalThis.window={localStorage:{getItem:()=>null},setTimeout,addEventListener:(k,f)=>handlers[k]=f};
 const api=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text+'\n//'+serial++).toString('base64'));return {api,handlers};
}
const flush=()=>new Promise(r=>setImmediate(r));
test('54 screen ensures reuse one snapshot; forced refresh preserves identity when data is unchanged',async()=>{
 const {api}=await setup();await Promise.all(Array.from({length:8},()=>api.ensureLocalLibrary()));const rows=api.getLocalLibrary();
 for(let i=0;i<54;i++)assert.equal(await api.ensureLocalLibrary(),rows);
 assert.equal(fixture.reads,1);await api.refreshLocalLibrary('foreground');assert.equal(fixture.reads,2);assert.equal(api.getLocalLibrary(),rows);assert.equal(api.getNativeLibrarySnapshot(),rows);
 fixture.data[0].title='Updated';await api.refreshLocalLibrary('sync');assert.equal(api.getLocalLibrary()[0].title,'Updated');assert.notEqual(api.getLocalLibrary(),rows);
});
test('completed play updates local LP without loading the complete library',async()=>{
 const {api,handlers}=await setup();await api.ensureLocalLibrary();handlers.completed({detail:{action:'completed',persistentId:'1',playedAt:'2026-12-08T00:00:00Z'}});
 assert.equal(fixture.reads,1);assert.equal(api.getLocalLibrary()[0].last_played,'2026-12-08T00:00:00Z');assert.equal(await api.ensureLocalLibrary(),api.getLocalLibrary());
});
test('real library changes refresh offline and a change during loading gets a follow-up read',async()=>{
 const {api}=await setup();const stop=api.watchLocalLibraryChanges();await flush();let resolve;fixture.load=()=>{fixture.reads++;return new Promise(r=>resolve=r)};
 const first=api.ensureLocalLibrary();fixture.change({revision:'new'});fixture.load=async()=>{fixture.reads++;return [{...fixture.data[0],title:'Changed during read'}]};resolve(structuredClone(fixture.data));await first;await flush();
 assert.equal(fixture.reads,2);assert.equal(api.getLocalLibrary()[0].title,'Changed during read');fixture.change({revision:'new'});await flush();assert.equal(fixture.reads,2);stop();assert.equal(fixture.removed,1);
});
test('empty initial reads remain retryable instead of marking a snapshot ready',async()=>{
 const {api}=await setup();fixture.load=async()=>{fixture.reads++;return []};window.setTimeout=f=>{f();return 0};await api.ensureLocalLibrary();assert.equal(api.getNativeLibrarySnapshot(),undefined);assert.equal(fixture.reads,3);fixture.load=async()=>{fixture.reads++;return fixture.data};await api.ensureLocalLibrary();assert.equal(fixture.reads,4);assert.equal(api.getLocalLibrary().length,1);
});

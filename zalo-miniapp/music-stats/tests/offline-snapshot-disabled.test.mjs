import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

test('verified SQLite mode deletes the legacy aggregate and permanently disables rewrites',async()=>{
  const built=await build({
    stdin:{contents:`export {registerOfflineStore,disableLegacyOfflineSnapshot,scheduleOfflineSnapshotWrite,suspendLegacyOfflineSnapshotWrites} from './src/lib/offline-snapshot';`,resolveDir:process.cwd(),loader:'ts'},
    bundle:true,write:false,format:'esm',platform:'browser',
    plugins:[{name:'verified-mirror',setup(build){
      build.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'fixture'}));
      build.onResolve({filter:/^@capacitor\/filesystem$/},()=>({path:'filesystem',namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='config'
        ?`export const IOS_APP=true;`
        :`export const Directory={Data:'DATA'};export const Encoding={UTF8:'utf8'};
          export const Filesystem={
            writeFile:async({path,data})=>{globalThis.writes.push({path,data});globalThis.files.set(path,data);},
            deleteFile:async({path})=>{globalThis.deletes.push(path);if(!globalThis.files.delete(path))throw new Error('missing');},
          };`}));
    }}],
    define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  });
  globalThis.files=new Map([['music-stats/offline-snapshot-v1.json','old 62 MB aggregate']]);
  globalThis.writes=[];globalThis.deletes=[];
  const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
  let changed=()=>{};
  api.registerOfflineStore('api',{exportEntries:()=>({'/large':{data:{rows:['x']},at:1}}),importEntries:()=>{},subscribe:listener=>{changed=listener;return()=>{};}});
  api.suspendLegacyOfflineSnapshotWrites();
  changed();
  api.scheduleOfflineSnapshotWrite(0);
  await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(globalThis.writes.length,0,'startup suspension must win before native readiness is known');
  assert.equal(globalThis.files.has('music-stats/offline-snapshot-v1.json'),true,'suspension alone remains non-destructive');
  await api.disableLegacyOfflineSnapshot();
  assert.deepEqual(globalThis.deletes,['music-stats/offline-snapshot-v1.json']);
  assert.equal(globalThis.files.has('music-stats/offline-snapshot-v1.json'),false);
  changed();
  api.scheduleOfflineSnapshotWrite(0);
  await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(globalThis.writes.length,0,'cache churn and explicit scheduling cannot recreate the aggregate');
});

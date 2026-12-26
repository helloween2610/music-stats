import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const s=readFileSync('src/lib/ios-bridge.ts','utf8');
const pieces=[s.slice(s.indexOf('export async function playPlaylistInNativeApp'),s.indexOf('let pendingModeTags')),s.slice(s.indexOf('export async function playSectionFromHereInNativeApp'),s.indexOf('export async function addTrackToPlaylistInNativeApp'))];
const bundle=await build({stdin:{contents:`
import {sectionQueueOrder} from './src/lib/section-queue-order';
const PREVIEW_PLAYER=false,NATIVE_APP=true,MAC_APP=true;
let calls=[];
const nativePlayerRequest=async(path,params)=>{calls.push({path,params});return {};};
const notifyNativePlaybackChanged=()=>{},notifyNativeQueuePlanned=()=>{};
${pieces.join('\n')}
export const take=()=>calls.splice(0);
`,loader:'ts',resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node'});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
test('playlist and album carry explicit cap, while default playback omits it',async()=>{
 await app.playPlaylistInNativeApp('p','shuffle',{minutes:30,persistentId:'a'});
 let [call]=app.take();assert.equal(call.path,'/play');assert.equal(call.params.minutes,'30');assert.equal(call.params.track,'a');
 await app.playAlbumInNativeApp('artist','album','play',{minutes:45});
 [call]=app.take();assert.equal(call.path,'/album-action');assert.equal(call.params.minutes,'45');
 await app.playPlaylistInNativeApp('p','play');
 [call]=app.take();assert.equal(call.params.minutes,undefined);
});
test('section cap preserves selected occurrence and duplicates, rejects catalog-only before dispatch',async()=>{
 const items=[{persistentId:'a'},{persistentId:'b',storeId:'42'},{persistentId:'a'}];
 await app.playSectionFromHereInNativeApp(items,1,'shuffle',undefined,true,20);
 const [call]=app.take();assert.equal(call.path,'/queue-action');assert.equal(call.params.minutes,'20');assert.equal(call.params.ids,'b,a,a');
 await assert.rejects(app.playSectionFromHereInNativeApp([{storeId:'42'}],0,'play',undefined,false,20),/thư viện thiết bị/);
 assert.deepEqual(app.take(),[]);
});
test('oldest-first option reaches playlist, album and section native handlers only when requested',async()=>{
 await app.playPlaylistInNativeApp('p','shuffle',{oldestFirst:true,minutes:20});
 let [call]=app.take();assert.equal(call.params.oldestFirst,'1');assert.equal(call.params.minutes,'20');
 await app.playAlbumInNativeApp('artist','album','shuffle',{oldestFirst:true});
 [call]=app.take();assert.equal(call.params.oldestFirst,'1');
 await app.playSectionFromHereInNativeApp([{persistentId:'a'},{persistentId:'b'}],1,'shuffle',undefined,false,undefined,true);
 [call]=app.take();assert.equal(call.params.oldestFirst,'1');assert.equal(call.params.ids,'b,a');
 await app.playPlaylistInNativeApp('p','shuffle');
 [call]=app.take();assert.equal(call.params.oldestFirst,undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const source=readFileSync('src/components/shortcuts.tsx','utf8');
const fn=source.slice(source.indexOf('async function appendShortcutFromHere'),source.indexOf('export async function appendPlaylistToQueue'));
const code=`let calls=[],failAt=-1,snapshot,album;
const persistentIdKey=v=>String(v||'').toUpperCase();
const mergePersistentIdExclusions=(...a)=>a.flatMap(x=>x||[]);
const excludedPersistentIds=vm=>vm?.excluded||[];
const loadPlaylistSnapshot=async()=>snapshot;
const loadAppleAlbumTracks=async()=>album;
const refreshNativePlayer=async()=>{};
const enqueueShortcutTrack=async(e,action)=>{calls.push([e.applePid||e.title,action]);if(calls.length===failAt)throw Error('failed');};
${fn}
export {appendShortcutFromHere};
export function setup(s,a,f=-1){snapshot=s;album=a;calls=[];failAt=f;}
export function result(){return calls;}`;
const compiled=await build({stdin:{contents:code,loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const app=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const snapshot={playlists:[{id:'p',items:['a','b','a','c']}],tracks:{a:{title:'A',artist:'Artist'},b:{title:'B',artist:'Artist'},c:{title:'C',artist:'Artist'}}};
test('append from selected duplicate occurrence preserves suffix/order and never plays',async()=>{
 app.setup(snapshot);
 await app.appendShortcutFromHere({kind:'song',title:'A',artist:'Artist',applePid:'a',queueContext:{kind:'playlist',playlistId:'p',index:2}});
 assert.deepEqual(app.result(),[['a','last'],['c','last']]);
});
test('append respects exclusions and stops after first uncertain insertion without retry',async()=>{
 app.setup(snapshot,undefined,2);
 await assert.rejects(app.appendShortcutFromHere({kind:'song',title:'A',artist:'Artist',applePid:'a',queueContext:{kind:'playlist',playlistId:'p',index:0,excludedPersistentIds:['b']}}),/1\/3/);
 assert.deepEqual(app.result(),[['a','last'],['a','last']]);
});
test('section and native queue append only selected suffix',async()=>{
 for(const kind of ['section','nativeQueue']){
 app.setup(snapshot);
 await app.appendShortcutFromHere({kind:'song',title:'B',queueContext:{kind,index:1,items:[{title:'A'},{title:'B'},{title:'C'}]}});
 assert.deepEqual(app.result(),[['B','last'],['C','last']]);
 }
});
test('album source keeps ordered tracks from selection',async()=>{
 app.setup(snapshot,{status:'found',tracks:[{title:'A',artist:'Artist'},{title:'B',artist:'Artist'}]});
 await app.appendShortcutFromHere({kind:'song',title:'B',artist:'Artist',queueContext:{kind:'album',artist:'Artist',album:'Album',index:1}});
 assert.deepEqual(app.result(),[['B','last']]);
});

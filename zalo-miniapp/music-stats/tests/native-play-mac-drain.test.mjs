import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const event={
  eventId:'mac-native:dreamscape:1',persistentId:'DREAMSCAPE',trackId:'TR1',
  title:'Dreamscape',artist:'Artist',album:'Album',startedAt:1_795_800_000,
  completedAt:1_795_800_240,duration:240,device:'mac',intentId:'intent-dreamscape',
  startReason:'selected_play',sourcePosition:0,
};
let nativeEvents=[event],nativeLoads=0,posts=0;
const acknowledgements=[];
const storage=new Map();
let storageFailure="";
const listeners=new Map();
globalThis.window={localStorage:{
  getItem:key=>storage.get(key)??null,
  setItem:(key,value)=>{
    if(storageFailure==='all'||(storageFailure==='quota'&&storage.has('music-stats:last-good:v1:test:artwork'))) throw new DOMException('Full','QuotaExceededError');
    storage.set(key,String(value));
  },
  get length(){return storage.size;}, key:index=>[...storage.keys()][index]??null,
  removeItem:key=>storage.delete(key),
},
addEventListener:(type,listener)=>listeners.set(type,listener),
removeEventListener:(type,listener)=>{if(listeners.get(type)===listener)listeners.delete(type);},
dispatchEvent:event=>{listeners.get(event.type)?.(event);return true;},
};
globalThis.fetch=async(_url,init)=>{
  posts+=1;
  const sent=JSON.parse(init.body).events;
  const ids=sent.map(row=>row.eventId);
  const expectedIntent=sent[0].eventId===event.eventId?'intent-dreamscape':`intent:${sent[0].eventId}`;
  assert.equal(sent[0].startIntentId,expectedIntent);
  assert.equal('intentId' in sent[0],false,'Swift intentId is normalized to the Worker wire key');
  assert.equal(sent[0].startReason,'selected_play');
  assert.equal(sent[0].sourcePosition,0);
  return {ok:true,status:200,json:async()=>({acceptedEventIds:ids,acceptedStartIntentIds:sent.map(row=>row.startIntentId),rejectedEvents:[]})};
};
globalThis.macNativeOutbox=async()=>{
  nativeLoads+=1;
  return {events:nativeEvents,pending:nativeEvents.length,dropped:0};
};
globalThis.macNativeAck=async(ids,intentIds)=>{
  acknowledgements.push({ids,intentIds});
  nativeEvents=nativeEvents.filter(row=>!ids.includes(row.eventId));
  return ids.length;
};

const built=await build({
  entryPoints:['src/lib/native-play-sync.ts'],bundle:true,write:false,format:'esm',platform:'browser',
  plugins:[{name:'mac-native-drain-stubs',setup(builder){
    builder.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'stub'}));
    builder.onResolve({filter:/^@\/lib\/api$/},()=>({path:'api',namespace:'stub'}));
    builder.onResolve({filter:/^@\/lib\/ios-bridge$/},()=>({path:'bridge',namespace:'stub'}));
    builder.onLoad({filter:/.*/,namespace:'stub'},({path})=>({loader:'js',contents:path==='config'
      ? `export const API_BASE='https://stats.test';export const API_TOKEN='token';export const BROWSER_PREVIEW=${process.env.STATS_TEST_IOS ? 'false' : 'true'};export const IOS_APP=${!!process.env.STATS_TEST_IOS};export const MAC_APP=${!process.env.STATS_TEST_IOS};`
      : path==='api' ? `export const invalidate=()=>{};`
      : `export const loadNativeCompletedPlayOutbox=()=>globalThis.macNativeOutbox();
         export const acknowledgeNativeCompletedPlayOutbox=(ids,intentIds)=>globalThis.macNativeAck(ids,intentIds);
         export const reconcileAcknowledgedNativeExportsInNativeApp=async()=>({});
         export const saveCloudCompletedPlayInNativeApp=async()=>true;
         export const loadLocalRecentInNativeApp=async()=>({rows:globalThis.macRecentRows??[]});
         export const loadNativePlayExportStatusInNativeApp=async()=>({ready:true,rows:[]});`,
    }));
  }}],
});
const nativePlays=await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

test('Mac browser-entry shell drains its durable native outbox and acknowledges event plus intent once',async()=>{
  const stop=nativePlays.startNativeCompletedPlaySync();
  await nativePlays.flushNativeCompletedPlays(true);
  assert.equal(nativeLoads,1,'concurrent startup/focus triggers share one drain');
  assert.equal(posts,1);
  assert.deepEqual(acknowledgements,[{ids:[event.eventId],intentIds:['intent-dreamscape']}]);
  assert.equal(nativeEvents.length,0);
  assert.equal(nativePlays.pendingNativeCompletedPlayCount(),0);

  const second={...event,eventId:'mac-native:dreamscape:2',intentId:'intent:mac-native:dreamscape:2',completedAt:event.completedAt+300};
  nativeEvents=[second];
  window.dispatchEvent({type:nativePlays.NATIVE_PLAY_OUTBOX_EVENT});
  window.dispatchEvent({type:nativePlays.NATIVE_PLAY_OUTBOX_EVENT});
  await nativePlays.flushNativeCompletedPlays(true);
  assert.equal(nativeLoads,2,'duplicate native notifications share one drain');
  assert.equal(posts,2);
  assert.deepEqual(acknowledgements[1],{ids:[second.eventId],intentIds:[`intent:${second.eventId}`]});

  stop();
  window.dispatchEvent({type:nativePlays.NATIVE_PLAY_OUTBOX_EVENT});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(nativeLoads,2,'unmounted lifecycle listener is removed');
});

for(const failure of ['quota','all']) test(`native upload and ACK survive ${failure} storage failure`,async()=>{
  storage.set('music-stats:last-good:v1:test:artwork','large cache');
  storage.set('user-preferences','keep');
  storage.set('pending-command-outbox','keep');
  storageFailure=failure;
  nativeEvents=Array.from({length:10},(_,i)=>({...event,eventId:`replay:${failure}:${i}`,intentId:`intent:replay:${failure}:${i}`,completedAt:event.completedAt+i*272}));
  const ids=nativeEvents.map(row=>row.eventId),before=posts;
  await nativePlays.flushNativeCompletedPlays(true);
  assert.equal(posts,before+1);
  assert.deepEqual(acknowledgements.at(-1).ids,ids);
  assert.equal(nativeEvents.length,0);
  assert.equal(nativePlays.pendingNativeCompletedPlayCount(),0);
  assert.equal(storage.get('user-preferences'),'keep');
  assert.equal(storage.get('pending-command-outbox'),'keep');
  assert.equal(storage.has('music-stats:last-good:v1:test:artwork'),false);
  storageFailure='';
});


test('Mac shows a new SQLite completion while an older upload is waiting', {skip:!!process.env.STATS_TEST_IOS}, async()=>{
  const normalFetch=globalThis.fetch;
  let releaseUpload, started;
  const uploading=new Promise(resolve=>{started=resolve;});
  const gate=new Promise(resolve=>{releaseUpload=resolve;});
  nativeEvents=[{...event,eventId:'held',intentId:'intent:held'}];
  globalThis.fetch=async(...args)=>{started();await gate;return normalFetch(...args);};
  const stop=nativePlays.startNativeCompletedPlaySync();
  try {
    await uploading;
    globalThis.macRecentRows=[{playId:'newer-play',title:'Next track',completedAt:Math.floor(Date.now()/1000),sources:['native']}];
    window.dispatchEvent({type:nativePlays.NATIVE_PLAY_OUTBOX_EVENT});
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(nativePlays.mergeNativeCompletedPlayRows([],1)[0]?.native_event_id,'newer-play');
  } finally {
    releaseUpload();
    await nativePlays.flushNativeCompletedPlays(true);
    stop();delete globalThis.macRecentRows;globalThis.fetch=normalFetch;
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

async function loadScheduler() {
  const built=await build({
    entryPoints:['src/lib/playlist-roster-startup.ts'],bundle:true,write:false,
    format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"production"'},
  });
  return import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
}

function fixture() {
  const timers=[];
  const idles=[];
  let online=true,hidden=false;
  return {
    timers,idles,
    options:{
      isOnline:()=>online,isHidden:()=>hidden,
      setTimer:(callback,delay)=>{const row={callback,delay,cancelled:false};timers.push(row);return row;},
      clearTimer:timer=>{timer.cancelled=true;},
      requestIdle:(callback,options)=>{const row={callback,options,cancelled:false};idles.push(row);return idles.length;},
      cancelIdle:handle=>{if(idles[handle-1])idles[handle-1].cancelled=true;},
      initialDelayMs:1500,retryDelaysMs:[3000,10000],
    },
    setOnline:value=>{online=value;},setHidden:value=>{hidden=value;},
    fireTimer(index){const row=timers[index];assert.ok(row&&!row.cancelled);row.callback();},
    fireIdle(index){const row=idles[index];assert.ok(row&&!row.cancelled);row.callback();},
  };
}

const settle=()=>new Promise(resolve=>setTimeout(resolve,0));

async function loadMacPlaylistModule(tag='') {
  const built=await build({
    stdin:{contents:`export {preparePlaylistRosterOffline,peekPlaylistSnapshot} from './src/lib/playlists';`,resolveDir:process.cwd(),loader:'ts'},
    bundle:true,write:false,format:'esm',platform:'browser',
    plugins:[{name:'mac-playlist-authority',setup(build){
      build.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'fixture'}));
      build.onResolve({filter:/^@\/data\//},args=>({path:resolve('src',args.path.slice(2))}));
      build.onResolve({filter:/^\.\/ios-bridge$/},()=>({path:'ios-bridge',namespace:'fixture'}));
      build.onResolve({filter:/^@capacitor\/filesystem$/},()=>({path:'filesystem',namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='config'?`
        export const API_BASE='https://playlist.test'; export const API_TOKEN='mac-token';
        export const CAN_WRITE=true; export const DATA_SOURCE='Server'; export const FETCH_TIMEOUT_MS=1000;
        export const IOS_APP=false; export const MAC_APP=true; export const BROWSER_PREVIEW=false;
        export const PREVIEW_PLAYER=false; export const MAC_NATIVE_BRIDGE=true;
        export const NATIVE_LOOPBACK_ORIGIN='http://127.0.0.1:0';
      `:args.path==='filesystem'?`
        export const Directory={Data:'DATA'}; export const Encoding={UTF8:'utf8'}; export const Filesystem={};
      `:`
        export const loadNativePlaylistSnapshotInNativeApp=async()=>globalThis.macNativeRoster;
        export const loadLocalPlaylistProjectionSettingsInNativeApp=async()=>null;
        export const loadLocalSettingInNativeApp=async()=>null;
        export const loadPlaylistPreferencesInNativeApp=async()=>null;
        export const savePlaylistPreferenceInNativeApp=async()=>false;
        export const syncPlaylistPreferenceCommandsInNativeApp=async()=>null;
        export const readPlaylistRosterStatusInNativeApp=async()=>globalThis.macRosterStatus||null;
        export const readPlaylistRosterFileInNativeApp=async()=>{globalThis.macRosterReads++;return globalThis.macRosterFile||null;};
        export const writePlaylistRosterFileInNativeApp=async text=>{globalThis.macRosterWrites++;globalThis.macRosterFile=text;return true;};
        export const readPlaylistRosterDiagnosticInNativeApp=async()=>null;
        export const writePlaylistRosterDiagnosticInNativeApp=async()=>true;
      `}));
    }}],
    define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  });
  return import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+`\nexport const __fixtureTag=${JSON.stringify(tag)};`).toString('base64'));
}

test('both native shells seed a missing durable roster after first paint',()=>{
  const app=readFileSync('src/app.ts','utf8');
  const playlists=readFileSync('src/lib/playlists.ts','utf8');
  assert.match(app,/if \(IOS_APP \|\| MAC_APP\) \{[\s\S]*createPlaylistRosterStartupScheduler/);
  assert.match(playlists,/if\(MAC_APP\)\{[\s\S]*rememberPlaylistRoster\(native,PLAYLIST_ROSTER_VERIFIED\)/);
});

test('Mac persists its complete ITLibrary roster without cross-device server proof and never demotes a verified row',async()=>{
  const values=new Map();
  const listeners=new Map();
  globalThis.window={addEventListener:(name,listener)=>listeners.set(name,listener),localStorage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)},dispatchEvent:()=>{}};
  Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
  globalThis.macRosterWrites=0;
  globalThis.macRosterReads=0;
  globalThis.macRosterFile='';
  globalThis.macRosterStatus=null;
  globalThis.macNativeRoster={
    exportedAt:'2026-11-27T04:00:00Z',source:'macOS Media Library',folders:['Mac Music'],
    playlists:[{id:'mac-list',name:'Mac list',folder:'Mac Music',path:'Mac Music',items:['a','b']}],
    tracks:{a:{title:'A',persistentId:'a'},b:{title:'B',persistentId:'b'}},
  };
  let serverRequests=0;
  globalThis.fetch=async()=>{serverRequests++;throw new Error('foreign iPhone roster must not gate Mac authority');};
  const first=await loadMacPlaylistModule('mac-first');
  const seeded=await first.preparePlaylistRosterOffline();
  assert.equal(seeded.ready,true);
  assert.equal(seeded.retryable,false);
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(serverRequests,0);
  const writesAfterSeed=globalThis.macRosterWrites;
  assert.ok(writesAfterSeed>=1);
  const persisted=JSON.parse(globalThis.macRosterFile);
  assert.equal(persisted.generation,'same-device-complete-v1');
  assert.deepEqual(persisted.snapshot.playlists[0].items,['a','b']);

  // A later transient short enumeration must hydrate and retain the checked
  // SQLite authority instead of replacing it with the shorter live capture.
  const completeFile=globalThis.macRosterFile;
  globalThis.macNativeRoster={...globalThis.macNativeRoster,
    playlists:[{...globalThis.macNativeRoster.playlists[0],items:['a']}],tracks:{a:globalThis.macNativeRoster.tracks.a}};
  globalThis.macRosterReads=0;
  const reopened=await loadMacPlaylistModule('mac-reopen');
  assert.equal(reopened.__fixtureTag,'mac-reopen');
  const reopenedState=await reopened.preparePlaylistRosterOffline();
  assert.equal(globalThis.macRosterReads,1);
  assert.deepEqual(reopenedState,{ready:true,retryable:false,stage:'already-ready'});
  assert.equal(globalThis.macRosterWrites,writesAfterSeed);
  assert.equal(globalThis.macRosterFile,completeFile);
  assert.deepEqual(reopened.peekPlaylistSnapshot().playlists[0].items,['a','b']);

  // Once Music signals a real update, the native name and deletions also
  // replace the already verified SQLite copy.
  globalThis.macNativeRoster.playlists[0].name='Renamed';
  await listeners.get('stats:music-library-changed')();
  await settle();
  const changed=JSON.parse(globalThis.macRosterFile).snapshot.playlists[0];
  assert.equal(changed.name,'Renamed');
  assert.deepEqual(changed.items,['a']);
  assert.equal(reopened.peekPlaylistSnapshot().playlists[0].name,'Renamed');

  // Empty and dangling native captures fail the usable-snapshot boundary and
  // never reach the native writer on a fresh container.
  globalThis.macRosterFile=''; values.clear();
  const writesBefore=globalThis.macRosterWrites;
  for(const [tag,roster] of [
    ['empty',{exportedAt:null,source:'macOS Media Library',folders:[],playlists:[],tracks:{}}],
    ['dangling',{exportedAt:null,source:'macOS Media Library',folders:['Mac Music'],playlists:[{id:'x',name:'X',folder:'Mac Music',path:'Mac Music',items:['missing']}],tracks:{}}],
  ]){
    globalThis.macNativeRoster=roster;
    const invalid=await loadMacPlaylistModule(`mac-${tag}`);
    assert.equal((await invalid.preparePlaylistRosterOffline()).ready,false);
  }
  assert.equal(globalThis.macRosterWrites,writesBefore);
});

test('startup schedules independently after paint and stops after verified local readiness',async()=>{
  const {createPlaylistRosterStartupScheduler}=await loadScheduler();
  const f=fixture();
  let calls=0;
  const scheduler=createPlaylistRosterStartupScheduler({...f.options,attempt:async()=>{
    calls++;return {ready:true,retryable:false,stage:'already-ready'};
  }});
  scheduler.start();
  assert.equal(f.timers[0].delay,1500);
  f.fireTimer(0);
  assert.equal(f.idles[0].options.timeout,1500);
  f.fireIdle(0);
  await settle();
  assert.deepEqual(scheduler.state(),{ready:true,terminal:false,running:false,attempts:1,pending:false});
  scheduler.online();scheduler.resume();
  assert.equal(calls,1,'ready mirror never schedules another attempt or network-capable repair');
});

test('transient failure retries finitely and a background pause resumes the same attempt budget',async()=>{
  const {createPlaylistRosterStartupScheduler}=await loadScheduler();
  const f=fixture();
  let calls=0;
  const scheduler=createPlaylistRosterStartupScheduler({...f.options,attempt:async()=>{
    calls++;
    return calls===1?{ready:false,retryable:true,stage:'fetch-write-error'}
      :{ready:true,retryable:false,stage:'ready'};
  }});
  scheduler.start();f.fireTimer(0);f.fireIdle(0);await settle();
  assert.equal(f.timers[1].delay,3000);
  f.setHidden(true);scheduler.pause();
  assert.equal(f.timers[1].cancelled,true);
  f.setHidden(false);scheduler.resume();
  assert.equal(f.timers[2].delay,0);
  f.fireTimer(2);f.fireIdle(1);await settle();
  assert.equal(calls,2);
  assert.equal(scheduler.state().ready,true);
});

test('offline startup waits for online and proof rejection is terminal for this session',async()=>{
  const {createPlaylistRosterStartupScheduler}=await loadScheduler();
  const f=fixture();f.setOnline(false);
  let calls=0;
  const scheduler=createPlaylistRosterStartupScheduler({...f.options,attempt:async()=>{
    calls++;return {ready:false,retryable:false,stage:'proof-rejected'};
  }});
  scheduler.start();
  assert.equal(f.timers.length,0);
  f.setOnline(true);scheduler.online();
  assert.equal(f.timers[0].delay,0);
  f.fireTimer(0);f.fireIdle(0);await settle();
  assert.equal(calls,1);
  assert.equal(scheduler.state().terminal,true);
  scheduler.online();scheduler.resume();
  assert.equal(f.timers.length,1,'rejected same-device proof never redownloads per navigation/event');
});

test('retryable errors stop after the bounded three-attempt budget',async()=>{
  const {createPlaylistRosterStartupScheduler}=await loadScheduler();
  const f=fixture();
  let calls=0;
  const scheduler=createPlaylistRosterStartupScheduler({...f.options,attempt:async()=>{
    calls++;return {ready:false,retryable:true,stage:'native-unavailable'};
  }});
  scheduler.start();
  for(let attempt=0;attempt<3;attempt++){
    f.fireTimer(attempt);f.fireIdle(attempt);await settle();
  }
  assert.equal(calls,3);
  assert.equal(scheduler.state().pending,false);
  scheduler.online();scheduler.resume();
  assert.equal(f.timers.length,3);
});

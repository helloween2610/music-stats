import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const built=await build({
  entryPoints:['src/lib/local-stats-sync.ts'],bundle:true,write:false,format:'esm',platform:'browser',
  plugins:[{
    name:'local-stats-sync-fixtures',setup(builder){
      const modules=new Map([
        ['@/config',`export const API_BASE='https://sync.invalid',API_TOKEN='token',BROWSER_PREVIEW=false,IOS_APP=true,MAC_APP=false;`],
        ['@/lib/fmt',`export const vnToday=()=> '2026-11-26';`],
        ['@/lib/native-play-sync',`export const refreshDurableLocalRecent=authority=>globalThis.localSyncHarness.refresh(authority);`],
        ['./presentation-preferences-sync',`export const syncPresentationPreferences=async(force)=>{globalThis.localSyncHarness.presentationRefreshes=(globalThis.localSyncHarness.presentationRefreshes||0)+1;globalThis.localSyncHarness.presentationForce=force;};`],
        ['./album-group-settings',`export const refreshAlbumGroups=async()=>{};`],
        ['@/lib/api',`export const invalidateNativeStats=predicate=>globalThis.localSyncHarness.invalidate(predicate);`],
        ['@/lib/ios-bridge',`
          export const applyLocalStatsInNativeApp=(action,payload)=>globalThis.localSyncHarness.apply(action,payload);
          export const localStatsStatusInNativeApp=()=>globalThis.localSyncHarness.status();
          export const fetchLocalSyncJSONInNativeApp=()=>{throw Error('unexpected Mac transport')};
          export const loadLocalAllTimeInNativeApp=o=>globalThis.localSyncHarness.localChart('songs',o);
          export const loadLocalArtistAllTimeInNativeApp=o=>globalThis.localSyncHarness.localChart('artists',o);
          export const loadLocalAlbumAllTimeInNativeApp=o=>globalThis.localSyncHarness.localChart('albums',o);
          export const syncBonusCommandsInNativeApp=async()=>({ok:true,attempted:0,acknowledged:0,failed:0,uncertain:0});
        `],
      ]);
      builder.onResolve({filter:/^(@\/config|@\/lib\/(fmt|native-play-sync|api|ios-bridge))$/},({path})=>({path,namespace:'fixture'}));
      builder.onResolve({filter:/^\.\/(album-group-settings|presentation-preferences-sync)$/},({path})=>({path,namespace:'fixture'}));
      builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:modules.get(path),loader:'js'}));
    },
  }],
});

const entities=['tracks','plays','aliases','rank_snapshots','board_periods','board','settings','notification_events','bonus_events','bonus_rule_settings'];
const digest=async value=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))))]
  .map(byte=>byte.toString(16).padStart(2,'0')).join('');
async function signed(value){return {...value,checksum:await digest(value)};}
async function manifest(cursor,counts={tracks:1,settings:1}){
  return signed({schemaVersion:2,cursor,lastfmFrom:'2024-12-02',tables:entities.map(entity=>({entity,rows:counts[entity]||0}))});
}
async function page(table,rows){return signed({schemaVersion:2,table,after:0,next:rows.length?1:0,hasMore:false,rows});}
async function delta(after,next,changes){return signed({schemaVersion:2,after,next,hasMore:false,changes});}

let instance=0;
async function load(harness){
  const storage=new Map();
  globalThis.window={
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    addEventListener(){},removeEventListener(){},
  };
  globalThis.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:true}});
  globalThis.localSyncHarness={refresh:async()=>{},invalidate:()=>{},localChart:async()=>({rows:[]}),...harness};
  globalThis.fetch=path=>globalThis.localSyncHarness.fetch(String(path));
  const content=Buffer.from(`${built.outputFiles[0].text}\n// sync instance ${instance++}`);
  return {module:await import(`data:text/javascript;base64,${content.toString('base64')}`),storage};
}

test('snapshot closes a same-count mid-download edit with delta before reporting ready',async()=>{
  const first=await manifest(10),latest=await manifest(11);
  let manifestReads=0,cursor=0,staged=new Map(),settings='last-good',chartReads=0,finalizeCalls=0;
  const {module,storage}=await load({
    status:async()=>cursor ? ({
      tracks:1,plays:0,observations:0,syncCursor:cursor,schemaVersion:'2',manifestChecksum:latest.checksum,
      requiresSnapshot:false,mirrorReady:true,rankReady:true,lastfmFrom:'2024-12-02',rankingEngineVersion:'native-ranking-sql-v1',
    }) : ({tracks:0,plays:0,observations:0,syncCursor:0,schemaVersion:'0',manifestChecksum:'',requiresSnapshot:true}),
    fetch:async path=>{
      const url=new URL(path);
      if(url.pathname==='/local-sync/manifest') return Response.json(++manifestReads===1?first:latest);
      if(url.pathname==='/local-sync/snapshot'){
        const table=url.searchParams.get('table');
        const rows=table==='tracks'?[{id:'T1',title:'One',artist:'Artist'}]
          :table==='settings'?[{key:'presentation_preferences_v1',value:'old'}]:[];
        return Response.json(await page(table,rows));
      }
      if(url.pathname==='/local-sync/delta'){
        assert.equal(url.searchParams.get('after'),'10');
        return Response.json(await delta(10,11,[{
          seq:11,entity:'settings',key:'presentation_preferences_v1',operation:'upsert',
          row:{key:'presentation_preferences_v1',value:'new'},
        }]));
      }
      if(url.pathname.startsWith('/charts/')){
        chartReads++;
        assert.equal(
          JSON.parse(window.localStorage.getItem('music-stats:local-mirror-ready:v1')).cursor,
          11,
          'factual mirror becomes ready before ranking parity requests',
        );
        return Response.json({rows:[]});
      }
      assert.fail(`unexpected request ${path}`);
    },
    apply:async(action,payload)=>{
      if(action==='snapshot-begin'){staged=new Map();return {ok:true};}
      if(action==='snapshot-page'){
        for(const row of payload.rows) staged.set(`${payload.entity}:${row.id||row.key}`,row);
        return {ok:true,accepted:payload.rows.length};
      }
      if(action==='snapshot-finalize'){
        finalizeCalls++;
        if(finalizeCalls===1){
          settings=staged.get('settings:presentation_preferences_v1').value;cursor=payload.cursor;
          throw Error('snapshot finalize response lost after commit');
        }
        return {ok:true,alreadyApplied:true,cursor,imported:0};
      }
      if(action==='delta'){
        assert.equal(payload.after,cursor);settings=payload.changes[0].row.value;cursor=payload.next;
        return {ok:true,cursor,applied:payload.changes.length};
      }
      assert.fail(`unexpected native action ${action}`);
    },
  });
  const result=await module.syncLocalStats(true);
  assert.deepEqual({ok:result.ok,mode:result.mode,cursor:result.cursor,settings},{ok:true,mode:'snapshot',cursor:11,settings:'new'});
  assert.equal(globalThis.localSyncHarness.presentationRefreshes,1);
  assert.equal(globalThis.localSyncHarness.presentationForce,true);
  assert.equal(chartReads,0,'a finalized native mirror carries durable engine readiness and skips remote parity');
  assert.equal(finalizeCalls,2);
  assert.equal(JSON.parse(storage.get('music-stats:local-mirror-ready:v1')).cursor,11);
  assert.equal(JSON.parse(storage.get('music-stats:local-rank-parity:v1')).engineVersion,'native-ranking-sql-v1');
});

test('an established canonical mirror adopts durable readiness before a routine delta without chart HTTP',async()=>{
  const current=await manifest(12);
  let cursor=11,chartReads=0,readinessWrites=0,cleanupAuthority;
  const {module,storage}=await load({
    refresh:async authority=>{cleanupAuthority=authority;},
    status:async()=>({
      tracks:3176,plays:17253,observations:17254,syncCursor:cursor,schemaVersion:'2',
      manifestChecksum:'existing-snapshot',requiresSnapshot:false,mirrorReady:true,
      rankReady:readinessWrites>0,lastfmFrom:readinessWrites?'2024-12-02':'',
      rankingEngineVersion:readinessWrites?'native-ranking-sql-v1':'',
    }),
    fetch:async path=>{
      const url=new URL(path);
      if(url.pathname==='/local-sync/manifest')return Response.json(current);
      if(url.pathname==='/local-sync/delta')return Response.json(await delta(11,12,[{
        seq:12,entity:'notification_events',key:'n1',operation:'delete',row:null,
      }]));
      if(url.pathname.startsWith('/charts/')){chartReads++;return Response.json({rows:[]});}
      assert.fail(`unexpected request ${path}`);
    },
    apply:async(action,payload)=>{
      if(action==='readiness'){
        readinessWrites++;
        assert.equal(payload.lastfmFrom,'2024-12-02');
        return {ok:true,rankReady:true};
      }
      if(action==='delta'){cursor=payload.next;return {ok:true,cursor,applied:1};}
      assert.fail(`unexpected native action ${action}`);
    },
  });
  const result=await module.syncLocalStats(true);
  assert.deepEqual({ok:result.ok,mode:result.mode,cursor:result.cursor},{ok:true,mode:'delta',cursor:12});
  assert.equal(readinessWrites,1);
  assert.equal(chartReads,0);
  assert.deepEqual(cleanupAuthority,{ready:true,localCursor:12,manifestCursor:12});
  assert.equal(JSON.parse(storage.get('music-stats:local-rank-parity:v1')).engineVersion,'native-ranking-sql-v1');
});

test('a current mirror hands exact cursor authority to accepted-native cleanup once',async()=>{
  const current=await manifest(12);
  const authorities=[];
  const {module}=await load({
    status:async()=>({
      tracks:3176,plays:17253,observations:17254,syncCursor:12,schemaVersion:'2',
      manifestChecksum:current.checksum,requiresSnapshot:false,mirrorReady:true,rankReady:true,
      lastfmFrom:'2024-12-02',rankingEngineVersion:'native-ranking-sql-v1',
    }),
    refresh:async authority=>{authorities.push(authority);},
    fetch:async path=>{
      const url=new URL(path);
      if(url.pathname==='/local-sync/manifest')return Response.json(current);
      assert.fail(`unexpected request ${path}`);
    },
    apply:async()=>assert.fail('current mirror must not apply native writes'),
  });
  const result=await module.syncLocalStats(true);
  assert.deepEqual({ok:result.ok,mode:result.mode,cursor:result.cursor},{ok:true,mode:'current',cursor:12});
  assert.deepEqual(authorities,[{ready:true,localCursor:12,manifestCursor:12}]);
});

test('a count-inconsistent snapshot restarts once from a fresh manifest without clearing the last good mirror',async()=>{
  const first=await manifest(10,{tracks:1}),latest=await manifest(11,{tracks:1});
  let manifestReads=0,begins=0,finalizes=0,cursor=7,lastGood='kept';
  const {module}=await load({
    status:async()=>({tracks:1,plays:1,observations:1,syncCursor:7,schemaVersion:'0',manifestChecksum:'old',requiresSnapshot:true}),
    fetch:async path=>{
      const url=new URL(path);
      if(url.pathname==='/local-sync/manifest') return Response.json(++manifestReads===1?first:latest);
      if(url.pathname==='/local-sync/snapshot'){
        const table=url.searchParams.get('table');
        return Response.json(await page(table,table==='tracks'?[{id:'T1',title:'One',artist:'Artist'}]:[]));
      }
      if(url.pathname.startsWith('/charts/')) return Response.json({rows:[]});
      assert.fail(`unexpected request ${path}`);
    },
    apply:async(action,payload)=>{
      if(action==='snapshot-begin'){begins++;return {ok:true};}
      if(action==='snapshot-page') return {ok:true,accepted:payload.rows.length};
      if(action==='snapshot-finalize'){
        finalizes++;
        if(finalizes===1)return {error:'snapshot_incomplete'};
        lastGood='replaced-after-complete-stage';cursor=payload.cursor;return {ok:true,cursor};
      }
      assert.fail(`unexpected native action ${action}`);
    },
  });
  const result=await module.syncLocalStats(true);
  assert.equal(result.ok,true);assert.equal(result.cursor,11);
  assert.equal(begins,2);assert.equal(finalizes,2);assert.equal(lastGood,'replaced-after-complete-stage');
});

test('a verified schema2 mirror migrates its engine marker without routine chart HTTP',async()=>{
  const current=await manifest(12);
  let cursor=11,chartReads=0,applyCalls=0;
  const {module,storage}=await load({
    status:async()=>({tracks:1,plays:1,observations:1,syncCursor:11,schemaVersion:'2',manifestChecksum:'old'}),
    fetch:async path=>{
      const url=new URL(path);
      if(url.pathname==='/local-sync/manifest') return Response.json(current);
      if(url.pathname==='/local-sync/delta') return Response.json(await delta(11,12,[{
        seq:12,entity:'plays',key:'1',operation:'delete',row:null,
      }]));
      if(url.pathname.startsWith('/charts/')){chartReads++;return Response.json({rows:[]});}
      assert.fail(`unexpected request ${path}`);
    },
    apply:async(action,payload)=>{
      assert.equal(action,'delta');applyCalls++;cursor=payload.next;
      if(applyCalls===1) throw Error('bridge response lost after commit');
      return {ok:true,alreadyApplied:true,cursor,applied:0};
    },
  });
  storage.set('music-stats:local-rank-parity:v1',JSON.stringify({
    ok:true,lastfmFrom:'2024-12-02',checkedAt:1,cursor:11,
    checks:{songs:{ok:true},artists:{ok:true},albums:{ok:true}},
  }));
  const result=await module.syncLocalStats(true);
  assert.equal(result.ok,true);assert.equal(result.cursor,12);assert.equal(chartReads,0);assert.equal(applyCalls,2);
  assert.equal(JSON.parse(storage.get('music-stats:local-rank-parity:v1')).engineVersion,'native-ranking-sql-v1');
});

test('a cursor mismatch restarts from the native committed cursor instead of replaying stale rows',async()=>{
  const current=await manifest(12);
  let calls=0;
  const {module,storage}=await load({
    status:async()=>({tracks:1,plays:1,observations:1,syncCursor:11,schemaVersion:'2',manifestChecksum:'old'}),
    fetch:async path=>{
      const url=new URL(path);
      if(url.pathname==='/local-sync/manifest') return Response.json(current);
      if(url.pathname==='/local-sync/delta'){
        calls++;
        const after=Number(url.searchParams.get('after'));
        return Response.json(after===11
          ?await delta(11,12,[{seq:12,entity:'settings',key:'x',operation:'delete',row:null}])
          :await delta(13,13,[]));
      }
      assert.fail(`unexpected request ${path}`);
    },
    apply:async()=>({error:'cursor_mismatch',currentCursor:13}),
  });
  storage.set('music-stats:local-rank-parity:v1',JSON.stringify({
    ok:true,lastfmFrom:'2024-12-02',checkedAt:1,cursor:11,
    checks:{songs:{ok:true},artists:{ok:true},albums:{ok:true}},
  }));
  const result=await module.syncLocalStats(true);
  assert.equal(result.ok,true);assert.equal(result.cursor,13);assert.equal(calls,2);
});


test('native ACK arriving during a mirror pass gets a fresh post-ACK pass',async()=>{
  const current=await manifest(10);
  let release,reads=0,refreshes=0;
  const gate=new Promise(resolve=>{release=resolve});
  const {module}=await load({
    status:async()=>({tracks:1,syncCursor:10,schemaVersion:'2',requiresSnapshot:false,mirrorReady:true,rankReady:true,lastfmFrom:'2024-12-02',rankingEngineVersion:'native-ranking-sql-v1'}),
    fetch:async path=>{
      assert.equal(new URL(path).pathname,'/local-sync/manifest');
      if(++reads===1)await gate;
      return Response.json(current);
    },
    refresh:async authority=>{assert.equal(authority.manifestCursor,10);refreshes++;},
  });
  const beforeAck=module.syncLocalStats(true);
  const afterAck=module.syncLocalStatsAfterNativeAck();
  release();
  await Promise.all([beforeAck,afterAck]);
  assert.equal(reads,2);
  assert.equal(refreshes,2);
});

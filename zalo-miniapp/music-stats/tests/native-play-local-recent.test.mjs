import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const built = await build({
  entryPoints: ['src/lib/native-play-sync.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  plugins: [{
    name: 'native-play-local-test-stubs',
    setup(builder) {
      builder.onResolve({filter:/^\.\/local-stats-sync$/},()=>({path:'post-ack-sync',namespace:'stub'}));
      builder.onResolve({ filter: /^@\/config$/ }, () => ({ path: 'config', namespace: 'stub' }));
      builder.onResolve({ filter: /^@\/lib\/api$/ }, () => ({ path: 'api', namespace: 'stub' }));
      builder.onResolve({ filter: /^@\/lib\/ios-bridge$/ }, () => ({ path: 'bridge', namespace: 'stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
        contents: path === 'post-ack-sync' ? `export const syncLocalStatsAfterNativeAck=async()=>{globalThis.postAckSyncCount=(globalThis.postAckSyncCount||0)+1;return {ok:true};};` : path === 'config'
          ? `export const API_BASE='https://stats.test'; export const API_TOKEN='token'; export const BROWSER_PREVIEW=false; export const IOS_APP=true; export const MAC_APP=false;`
          : path === 'api'
            ? `export const invalidate=()=>{};`
            : `export const loadNativeCompletedPlayOutbox=async()=>({events:[],pending:0,dropped:0}); export const acknowledgeNativeCompletedPlayOutbox=async()=>0; export const saveCloudCompletedPlayInNativeApp=async()=>true; export const loadLocalRecentInNativeApp=async()=>({rows:[]}); export const loadNativePlayExportStatusInNativeApp=async ids=>globalThis.nativePlayExportStatus?.(ids)??({ready:true,rows:[]}); export const reconcileAcknowledgedNativeExportsInNativeApp=async cursor=>globalThis.nativePlayExportReconcile?.(cursor)??({ready:true,pruned:0,syncCursor:cursor});`,
        loader: 'js',
      }));
    },
  }],
});

const storage = new Map();
globalThis.window = {
  localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
  },
};

let finishRequest;
globalThis.fetch = () => new Promise(resolve => {
  finishRequest = result => resolve({
    ok: true,
    status: 200,
    json: async () => result,
  });
});

const moduleUrl = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`;
const nativePlays = await import(moduleUrl);
const waitFor=async predicate=>{
  for(let attempt=0;attempt<30;attempt+=1){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,0));}
  assert.fail('timed out waiting for native-play cleanup');
};

test('local recent row appears immediately at completedAt and survives upload acknowledgement', async () => {
  const completedAt = Math.floor(Date.now()/1000);
  nativePlays.enqueueNativeCompletedPlay({
    trackId: 'TR02411',
    title: 'Lethe 1.1',
    artist: 'Dark Tranquillity',
    duration: 320,
    startedAt: 1_795_615_959,
    completedAt,
  });

  const pending = nativePlays.nativeCompletedPlaySnapshot();
  assert.equal(pending.length, 1);
  const eventId = pending[0].eventId;
  const localRows = nativePlays.mergeNativeCompletedPlayRows([], 100);
  assert.equal(localRows[0].played_at, completedAt);
  assert.equal(localRows[0].completed_at, completedAt);
  assert.equal(localRows[0].hour, new Date((completedAt+7*3600)*1000).getUTCHours());
  assert.equal(localRows[0].minute, new Date(completedAt*1000).getUTCMinutes());
  assert.equal(localRows[0].local_pending, true);
  assert.equal(nativePlays.latestNativeCompletedPlayAt({
    id: 'TR02411', title: 'Lethe 1.1', artist: 'Dark Tranquillity',
  }), new Date(completedAt * 1000).toISOString());
  assert.equal(nativePlays.latestNativeCompletedPlayAt({
    title: 'Lethe 1.1', artist: 'Dark Tranquillity', album: 'The Gallery',
  }), new Date(completedAt * 1000).toISOString());
  assert.equal(nativePlays.latestNativeCompletedPlayAt({
    title: 'Lethe', artist: 'Dark Tranquillity', album: 'The Gallery',
  }), undefined);
  assert.equal(nativePlays.nativeCompletedPlayInvalidates('/history/song-ranks?ids=TR02411,TR00001&months=60',pending[0]),true);
  assert.equal(nativePlays.nativeCompletedPlayInvalidates('/history/song-ranks?ids=TR00001&months=60',pending[0]),false);

  for (let attempt = 0; attempt < 10 && !finishRequest; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.equal(typeof finishRequest, 'function');
  finishRequest({ acceptedEventIds: [eventId], rejectedEvents: [] });
  await waitFor(()=>globalThis.postAckSyncCount===1);
  for (let attempt = 0; attempt < 10 && !nativePlays.nativeCompletedPlaySnapshot().length; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.equal(nativePlays.nativeCompletedPlaySnapshot()[0].eventId, eventId);

  const merged = nativePlays.mergeNativeCompletedPlayRows([{
    id: 17257,
    source: 'native',
    native_event_id: eventId,
    title: 'Lethe 1.1',
    artist: 'Dark Tranquillity',
    played_at: completedAt,
    completed_at: completedAt,
  }], 100);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 17257);
});

test('completed-play fallback groups album editions but never conflates exact song titles',()=>{
  storage.clear();
  nativePlays.enqueueNativeCompletedPlay({
    title:'Lord Hypnos 1.1',artist:'In Flames',album:'The Jester Race',completedAt:1_795_700_000,
  });
  assert.equal(nativePlays.latestNativeCompletedPlayAt({
    title:'Lord Hypnos 1.1',artist:'In Flames',album:'The Jester Race (Black Ash-Inheritance Version)',
  }),new Date(1_795_700_000*1000).toISOString());
  assert.equal(nativePlays.latestNativeCompletedPlayAt({
    title:'Lord Hypnos',artist:'In Flames',album:'The Jester Race (Black Ash-Inheritance Version)',
  }),undefined);
  const event=nativePlays.nativeCompletedPlaySnapshot()[0];
  assert.equal(nativePlays.nativeCompletedPlayInvalidates('/history/albums?artist=In%20Flames&album=The%20Jester%20Race%20(Black%20Ash-Inheritance%20Version)',event),true);
});

test('authoritative reconciliation delete purges only the exact accepted-native fallback',()=>{
  storage.clear();
  const completedAt=Math.floor(Date.now()/1000);
  const deleted={eventId:'native-library:708bbdee41a3100b:1795821274951',persistentId:'708BBDEE41A3100B',trackId:'TRDELETE',title:'Deleted play',artist:'Artist',completedAt,startedAt:completedAt-200,duration:200,device:'ios'};
  const unrelated={eventId:'native-library:other:1795821274952',persistentId:'OTHER',trackId:'TRKEEP',title:'Keep play',artist:'Artist',completedAt:completedAt-1,startedAt:completedAt-201,duration:200,device:'ios'};
  storage.set('music-stats:native-play-recent:v1',JSON.stringify([deleted,unrelated]));
  const withCanonical=nativePlays.mergeNativeCompletedPlayRows([{
    id:17263,source:'native',native_event_id:deleted.eventId,title:deleted.title,artist:deleted.artist,
    played_at:completedAt,completed_at:completedAt,reconciliation_status:'N',
  }],100);
  assert.equal(withCanonical.filter(row=>row.native_event_id===deleted.eventId).length,1);
  assert.equal(nativePlays.forgetAcceptedNativeCompletedPlays([deleted.eventId]),1);
  const afterDelete=nativePlays.mergeNativeCompletedPlayRows([],100);
  assert.equal(afterDelete.some(row=>row.native_event_id===deleted.eventId),false);
  assert.equal(afterDelete.some(row=>row.native_event_id===unrelated.eventId),true);
  assert.equal(storage.has('music-stats:native-play-outbox:v1'),false,'acknowledged export/outbox history is untouched');
});

test('startup cleanup removes only acknowledged exports proven absent from the full mirror',async()=>{
  storage.clear();
  const completedAt=Math.floor(Date.now()/1000);
  const event=id=>({eventId:id,persistentId:id,title:id,artist:'Artist',completedAt,startedAt:completedAt-60,duration:60,device:'ios'});
  const deleted=event('native-library:deleted:1');
  const pending=event('native-library:pending:2');
  const outsidePage=event('native-library:outside-page:3');
  const unrelated=event('native-library:unknown:4');
  storage.set('music-stats:native-play-recent:v1',JSON.stringify([deleted,pending,outsidePage,unrelated]));
  storage.set('music-stats:native-play-outbox:v1',JSON.stringify([pending]));
  globalThis.nativePlayExportStatus=async ids=>{
    assert.deepEqual(new Set(ids),new Set([deleted.eventId,pending.eventId,outsidePage.eventId,unrelated.eventId]));
    return {ready:true,syncCursor:200,rows:[
      {eventId:deleted.eventId,exportAcknowledgedAt:completedAt,exportPending:0,canonicalPlayCount:0,canonicalObservationCount:0},
      {eventId:pending.eventId,exportAcknowledgedAt:completedAt,exportPending:0,canonicalPlayCount:0,canonicalObservationCount:0},
      {eventId:outsidePage.eventId,exportAcknowledgedAt:completedAt,exportPending:0,canonicalPlayCount:1,canonicalObservationCount:1},
      // Unknown/unexported accepted rows are deliberately omitted.
    ]};
  };
  await nativePlays.refreshDurableLocalRecent({ready:true,localCursor:200,manifestCursor:200});
  await waitFor(()=>!JSON.parse(storage.get('music-stats:native-play-recent:v1')).some(item=>item.eventId===deleted.eventId));
  const accepted=JSON.parse(storage.get('music-stats:native-play-recent:v1'));
  assert.deepEqual(accepted.map(item=>item.eventId),[pending.eventId,outsidePage.eventId,unrelated.eventId]);
  assert.deepEqual(JSON.parse(storage.get('music-stats:native-play-outbox:v1')).map(item=>item.eventId),[pending.eventId],
    'cleanup never mutates pending export history');
  storage.set('music-stats:native-play-outbox:v1','[]');
  globalThis.nativePlayExportStatus=async()=>({ready:true,syncCursor:200,rows:[
    {eventId:pending.eventId,exportAcknowledgedAt:completedAt,exportPending:0,canonicalPlayCount:0,canonicalObservationCount:0},
    {eventId:outsidePage.eventId,exportAcknowledgedAt:completedAt,exportPending:0,canonicalPlayCount:1,canonicalObservationCount:1},
  ]});
  await nativePlays.refreshDurableLocalRecent({ready:true,localCursor:200,manifestCursor:200});
  await waitFor(()=>!JSON.parse(storage.get('music-stats:native-play-recent:v1')).some(item=>item.eventId===pending.eventId));
  assert.deepEqual(JSON.parse(storage.get('music-stats:native-play-recent:v1')).map(item=>item.eventId),[outsidePage.eventId,unrelated.eventId],
    'pending to ACK at the same sync cursor is retried instead of memoized forever');
  delete globalThis.nativePlayExportStatus;
});

test('cleanup is caught-up, coalesced and retry-safe after a native query failure',async()=>{
  storage.clear();
  const completedAt=Math.floor(Date.now()/1000);
  const stale={eventId:'native-library:stale-upgrade:5',title:'Stale',artist:'Artist',completedAt,startedAt:completedAt-60,duration:60,device:'ios'};
  storage.set('music-stats:native-play-recent:v1',JSON.stringify([stale]));
  let calls=0;
  globalThis.nativePlayExportStatus=async()=>{calls++;return {ready:true,syncCursor:209,rows:[]};};
  await nativePlays.refreshDurableLocalRecent({ready:true,localCursor:209,manifestCursor:210});
  assert.equal(calls,0,'a behind mirror never queries or purges accepted fallbacks');
  assert.equal(JSON.parse(storage.get('music-stats:native-play-recent:v1')).length,1);

  globalThis.nativePlayExportStatus=async()=>{calls++;throw Error('bridge restarting');};
  await nativePlays.refreshDurableLocalRecent({ready:true,localCursor:210,manifestCursor:210});
  await waitFor(()=>calls===1);
  assert.equal(calls,1);
  assert.equal(JSON.parse(storage.get('music-stats:native-play-recent:v1')).length,1,'query failure is a no-op');
  await new Promise(resolve=>setTimeout(resolve,0));

  let release;
  globalThis.nativePlayExportStatus=async()=>{calls++;await new Promise(resolve=>{release=resolve;});return {ready:true,syncCursor:210,rows:[{
    eventId:stale.eventId,exportAcknowledgedAt:completedAt,exportPending:false,canonicalPlayCount:0,canonicalObservationCount:0,
  }]};};
  const first=nativePlays.refreshDurableLocalRecent({ready:true,localCursor:210,manifestCursor:210});
  const second=nativePlays.refreshDurableLocalRecent({ready:true,localCursor:210,manifestCursor:210});
  while(!release)await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(await Promise.race([
    Promise.all([first,second]).then(()=>true),
    new Promise(resolve=>setTimeout(()=>resolve(false),50)),
  ]),true,'native Recent publishes without awaiting the maintenance query');
  release();
  await waitFor(()=>JSON.parse(storage.get('music-stats:native-play-recent:v1')).length===0);
  assert.equal(calls,2,'concurrent startup/foreground refreshes share one exact-status query');
  assert.deepEqual(JSON.parse(storage.get('music-stats:native-play-recent:v1')),[]);
  delete globalThis.nativePlayExportStatus;
});

test('inferred native promotion updates one row in place and exact PID blocks sibling-edition fallback',()=>{
  storage.clear();
  const completedAt=1_795_779_514;
  const inferredEvent={
    eventId:'native-library:71259714d93d7400:1795779514000',
    persistentId:'71259714D93D7400',trackId:'TR03210',
    title:'Lord Hypnos 1.1',artist:'In Flames',album:'The Jester Race',
    startedAt:completedAt-254,completedAt,duration:254,device:'ios',
  };
  storage.set('music-stats:native-play-outbox:v1',JSON.stringify([inferredEvent]));

  assert.equal(nativePlays.latestNativeCompletedPlayAt({
    id:'TR03210',persistentId:'71259714D93D7400',title:'Lord Hypnos 1.1',
    artist:'In Flames',album:'The Jester Race (Black Ash-Inheritance Version)',
  }),new Date(completedAt*1000).toISOString());
  assert.equal(nativePlays.latestNativeCompletedPlayAt({
    id:'TR09999',persistentId:'7164CB9241801B2E',title:'Lord Hypnos 1.1',
    artist:'In Flames',album:'The Jester Race (Black Ash-Inheritance Version)',
  }),undefined,'a different exact Apple PID must not inherit the inferred play by title');

  const rows=nativePlays.mergeNativeCompletedPlayRows([{
    id:17261,source:'native',native_event_id:inferredEvent.eventId,
    native_device:'ios',reconciliation_status:'M',track_id:'TR03210',
    title:'Lord Hypnos 1.1',artist:'In Flames',album:'The Jester Race',
    played_at:completedAt,completed_at:completedAt,lastfm_uts:completedAt,
  }],100);
  assert.equal(rows.length,1,'the Last.fm promotion replaces the pending overlay instead of adding a second line');
  assert.equal(rows[0].id,17261);
  assert.equal(rows[0].reconciliation_status,'M');
});

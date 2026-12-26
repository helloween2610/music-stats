import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';

const built=await build({entryPoints:['src/nativePlays.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {importNativePlays}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const bonusBuilt=await build({entryPoints:['src/bonusPlays.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {evaluateBonusForNativeEventIds}=await import('data:text/javascript;base64,'+Buffer.from(bonusBuilt.outputFiles[0].text).toString('base64'));
const reconciliationBuilt=await build({entryPoints:['src/playReconciliation.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {reconcilePlays}=await import('data:text/javascript;base64,'+Buffer.from(reconciliationBuilt.outputFiles[0].text).toString('base64'));
const localSyncBuilt=await build({entryPoints:['src/localSync.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {localSyncDelta}=await import('data:text/javascript;base64,'+Buffer.from(localSyncBuilt.outputFiles[0].text).toString('base64'));

const positional=(sql,values=[])=>{
  const args=[];
  const query=sql.replace(/\?(\d+)/g,(_,number)=>{args.push(values[Number(number)-1]);return '?';});
  return {query,args};
};

function fixture() {
  const db=new DatabaseSync(':memory:');
  for(const file of fs.readdirSync('migrations').filter(file=>file.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync('migrations/'+file,'utf8'));
  }
  const prepare=(sql,values=[])=>({
    bind(...next){return prepare(sql,next);},
    async first(){const {query,args}=positional(sql,values);return db.prepare(query).get(...args)||null;},
    async all(){const {query,args}=positional(sql,values);return {results:db.prepare(query).all(...args)};},
    async run(){const {query,args}=positional(sql,values);const result=db.prepare(query).run(...args);return {meta:{changes:result.changes}};},
  });
  return {db,env:{DB:{prepare,async batch(statements){return Promise.all(statements.map(statement=>statement.run()));}}}};
}

test('migration 0040 removes only cross-device twins and preserves bonus evidence',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE plays(id INTEGER PRIMARY KEY,source TEXT,played_at INTEGER,play_date TEXT,title TEXT,artist TEXT,album TEXT,
        track_id TEXT,lastfm_uts INTEGER,native_event_id TEXT,native_started_at INTEGER,completed_at INTEGER,native_device TEXT);
      CREATE TABLE bonus_event_triggers(bonus_event_id TEXT,trigger_role TEXT,trigger_key TEXT,play_id INTEGER,ordinal INTEGER);
      INSERT INTO plays VALUES
        (1,'native',1000,'2026-11-28','Shared','Artist','Album','TR1',1000,'native-library:iphonehash000001:1795821000025',900,1000,'ios'),
        (2,'native',900,'2026-11-28','Shared','Artist','Album','TR1',NULL,'native-library:machash000000001:1795821000000',900,900,'mac'),
        (3,'native',2000,'2026-11-28','Repeat','Artist','Album','TR2',NULL,'native-library:iphonehash000002:1795822000000',1940,2000,'ios'),
        (4,'native',2080,'2026-11-28','Repeat','Artist','Album','TR2',NULL,'native-library:machash000000002:1795822080000',2020,2080,'mac'),
        (5,'native',3000,'2026-11-28','Same device','Artist','Album','TR3',NULL,'native-library:iphonehash000003:1795823000000',2940,3000,'ios'),
        (6,'native',3001,'2026-11-28','Same device','Artist','Album','TR3',NULL,'native-library:iphonehash000004:1795823001000',2941,3001,'ios');
      INSERT INTO bonus_event_triggers VALUES('bonus','source','mac-event',2,0);
    `);
    db.exec(fs.readFileSync('migrations/0040_cross_device_native_play_dedupe.sql','utf8'));
    assert.deepEqual(db.prepare('SELECT id FROM plays ORDER BY id').all().map(row=>row.id),[1,3,4,5,6]);
    assert.equal(db.prepare('SELECT play_id FROM bonus_event_triggers').get().play_id,1);
  } finally { db.close(); }
});

test('migration 0026 leaves track history triggers attached to the rebuilt plays table',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    for(const file of fs.readdirSync('migrations').filter(file=>file.endsWith('.sql')&&file<='0026_native_play_events.sql').sort()) {
      db.exec(fs.readFileSync('migrations/'+file,'utf8'));
    }
    const stale=db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND sql LIKE '%plays_before_native%'").all();
    assert.deepEqual(stale,[]);
    db.exec("INSERT INTO tracks(id,title,artist,plays_to_12_2024) VALUES('TR1','Song','Artist',1); UPDATE tracks SET title='Renamed' WHERE id='TR1'; DELETE FROM tracks WHERE id='TR1';");
  } finally { db.close(); }
});

test('migration 0037 adds native start reconciliation metadata without rewriting play rows',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    for(const file of fs.readdirSync('migrations').filter(file=>file.endsWith('.sql')&&file<'0037_native_play_started_at.sql').sort()) {
      db.exec(fs.readFileSync('migrations/'+file,'utf8'));
    }
    db.exec(`INSERT INTO plays(id,source,played_at,play_date,title,artist,native_event_id)
      VALUES(77,'native',100,'2026-11-27','Song','Artist','migration-native-01')`);
    const cursor=db.prepare('SELECT cursor FROM local_sync_manifest_state WHERE id=1').get().cursor;
    const count=db.prepare("SELECT row_count FROM local_sync_manifest_counts WHERE entity='plays'").get().row_count;
    db.exec(fs.readFileSync('migrations/0037_native_play_started_at.sql','utf8'));
    assert.deepEqual({...db.prepare('SELECT id,source,played_at,native_started_at FROM plays WHERE id=77').get()},
      {id:77,source:'native',played_at:100,native_started_at:null});
    assert.equal(db.prepare('SELECT cursor FROM local_sync_manifest_state WHERE id=1').get().cursor,cursor);
    assert.equal(db.prepare("SELECT row_count FROM local_sync_manifest_counts WHERE entity='plays'").get().row_count,count);
    assert.equal(db.prepare("SELECT COUNT(*) count FROM sqlite_master WHERE type='index' AND name='plays_native_started_reconcile'").get().count,1);
  } finally { db.close(); }
});

test('migration 0038 adds only reconciliation acknowledgements and preserves canonical sync state',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    for(const file of fs.readdirSync('migrations').filter(file=>file.endsWith('.sql')&&file<'0038_play_reconciliation_commands.sql').sort()) {
      db.exec(fs.readFileSync('migrations/'+file,'utf8'));
    }
    db.exec(`INSERT INTO plays(id,source,played_at,play_date,title,artist,native_event_id)
      VALUES(78,'native',100,'2026-11-27','Song','Artist','migration-native-02')`);
    const before={
      cursor:db.prepare('SELECT cursor FROM local_sync_manifest_state WHERE id=1').get().cursor,
      rows:db.prepare("SELECT row_count FROM local_sync_manifest_counts WHERE entity='plays'").get().row_count,
      plays:db.prepare('SELECT COUNT(*) count FROM plays').get().count,
    };
    db.exec(fs.readFileSync('migrations/0038_play_reconciliation_commands.sql','utf8'));
    assert.deepEqual({
      cursor:db.prepare('SELECT cursor FROM local_sync_manifest_state WHERE id=1').get().cursor,
      rows:db.prepare("SELECT row_count FROM local_sync_manifest_counts WHERE entity='plays'").get().row_count,
      plays:db.prepare('SELECT COUNT(*) count FROM plays').get().count,
    },before);
    assert.equal(db.prepare("SELECT COUNT(*) count FROM sqlite_master WHERE type='table' AND name='play_reconciliation_commands'").get().count,1);
  } finally { db.close(); }
});

test('native play import accepts valid events while settling a poison event in the same batch',async()=>{
  const now=Math.floor(Date.now()/1000);
  const f=fixture();
  try {
    const result=await importNativePlays(f.env,{events:[
      {eventId:'valid-event-0001',title:'Song',artist:'Artist',startedAt:now-240,completedAt:now,duration:240,device:'ios'},
      {eventId:'bad-event-00002',title:'Broken',artist:'Artist',startedAt:now+700,completedAt:now+800,duration:100,device:'ios'},
    ]});
    assert.equal(result.ok,true);
    assert.equal(result.inserted,1);
    assert.equal(result.rejected,1);
    assert.deepEqual(result.acceptedEventIds,['valid-event-0001']);
    assert.deepEqual(result.rejectedEvents,[{eventId:'bad-event-00002',error:'invalid_event'}]);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM plays WHERE source='native'").get().count,1);
  } finally { f.db.close(); }
});

test('retrying the same native event can attach a late intent and award exactly once',async()=>{
  const now=Math.floor(Date.now()/1000)-60;
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO tracks(id,title,artist,album,duration_s,apple_pid,key_title,key_artist,key_album)
      VALUES('TR-DREAM','Dreamscape','In Flames','Lunar Strain',233,'E6F660E046156964','dreamscape','in flames','lunar strain');
      UPDATE bonus_rule_settings SET enabled=1 WHERE rule_type='intentional_start';`);
    f.db.prepare(`INSERT INTO bonus_rule_epochs(epoch_id,rule_type,enabled_from,config_json,config_version)
      VALUES('intentional_start:test','intentional_start',?,'{}',1)`).run(now-3600);
    const event={
      eventId:'native-library:mac-e6f660e046156964:1795853856605',persistentId:'E6F660E046156964',
      trackId:'TR-DREAM',title:'Dreamscape',artist:'In Flames',album:'Lunar Strain',
      startedAt:now-233,completedAt:now,duration:233,device:'mac',startReason:'selected_play',sourcePosition:0,
    };

    const first=await importNativePlays(f.env,{events:[event]});
    assert.deepEqual(first.acceptedStartIntentIds,[]);
    assert.deepEqual(await evaluateBonusForNativeEventIds(f.env,first.acceptedEventIds),{evaluated:1,awarded:0});
    assert.equal(f.db.prepare('SELECT start_intent_id FROM plays WHERE native_event_id=?').get(event.eventId).start_intent_id,null);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM bonus_events').get().n,0);

    const retry={...event,startIntentId:'bonus-intent:dreamscape'};
    const second=await importNativePlays(f.env,{events:[retry]});
    assert.equal(second.duplicates,1);
    assert.deepEqual(second.acceptedStartIntentIds,['bonus-intent:dreamscape']);
    assert.deepEqual(await evaluateBonusForNativeEventIds(f.env,second.acceptedEventIds),{evaluated:1,awarded:1});
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM plays WHERE native_event_id=?').get(event.eventId).n,1);
    assert.equal(f.db.prepare('SELECT start_intent_id FROM plays WHERE native_event_id=?').get(event.eventId).start_intent_id,'bonus-intent:dreamscape');
    assert.deepEqual({...f.db.prepare(`SELECT rule_type,bonus_milli_plays,bonus_duration_ms,revoked_at
      FROM bonus_events`).get()},{rule_type:'intentional_start',bonus_milli_plays:500,bonus_duration_ms:116500,revoked_at:null});
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM bonus_event_triggers').get().n,1);

    const third=await importNativePlays(f.env,{events:[retry]});
    assert.deepEqual(third.acceptedStartIntentIds,['bonus-intent:dreamscape']);
    assert.deepEqual(await evaluateBonusForNativeEventIds(f.env,third.acceptedEventIds),{evaluated:1,awarded:0});
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM plays WHERE native_event_id=?').get(event.eventId).n,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM bonus_events').get().n,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM bonus_event_triggers').get().n,1);
  } finally { f.db.close(); }
});

test('an all-invalid native batch is rejected instead of reporting HTTP-success data',async()=>{
  const now=Math.floor(Date.now()/1000);
  const f=fixture();
  try {
    const result=await importNativePlays(f.env,{events:[
      {eventId:'invalid-event-01',title:'Future',artist:'Artist',startedAt:now+700,completedAt:now+800},
    ]});
    assert.equal(result.error,'all_events_rejected');
    assert.equal(result.received,1);
    assert.equal(result.rejected,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM plays').get().count,0);
  } finally { f.db.close(); }
});

test('a late native event converts the matching Last.fm fallback instead of doubling the play',async()=>{
  const now=Math.floor(Date.now()/1000);
  const f=fixture();
  try {
    const lastfmAt=now-238;
    const vn=new Date((lastfmAt+7*3600)*1000).toISOString().slice(0,10);
    f.db.prepare(`INSERT INTO plays(source,played_at,play_date,title,artist,album,lastfm_uts)
      VALUES('lastfm',?,?,?,?,?,?)`).run(lastfmAt,vn,'Song','Artist','Album',lastfmAt);
    const result=await importNativePlays(f.env,{events:[
      {eventId:'late-native-0001',title:'Song',artist:'Artist',album:'Album',startedAt:now-238,completedAt:now,duration:238,device:'ios'},
    ]});
    assert.equal(result.reconciled,1);
    assert.equal(result.inserted,0);
    const rows=f.db.prepare('SELECT source,lastfm_uts,native_event_id,native_device FROM plays').all().map(row=>({...row}));
    assert.deepEqual(rows,[{source:'native',lastfm_uts:lastfmAt,native_event_id:'late-native-0001',native_device:'ios'}]);
    assert.equal(f.db.prepare("SELECT row_count FROM local_sync_manifest_counts WHERE entity='plays'").get().row_count,1);
    assert.deepEqual({...f.db.prepare("SELECT entity,entity_key,operation FROM local_sync_changes WHERE entity='plays' ORDER BY seq DESC LIMIT 1").get()},
      {entity:'plays',entity_key:'1',operation:'upsert'});
  } finally { f.db.close(); }
});

test('Last.fm-first promotion accepts either endpoint of a long native play and preserves completion history',async()=>{
  const now=Math.floor(Date.now()/1000);
  for (const [kind,lastfmAt] of [['start',now-600],['completion',now]]) {
    const f=fixture();
    try {
      f.db.exec(`INSERT INTO tracks(id,title,artist,album,apple_pid,key_title,key_artist,key_album)
        VALUES('TR-LONG','Long Song','Artist','Album','PID-LONG','long song','artist','album')`);
      const vn=new Date((lastfmAt+7*3600)*1000).toISOString().slice(0,10);
      f.db.prepare(`INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id,lastfm_uts)
        VALUES('lastfm',?,?,?,?,?,?,?)`).run(lastfmAt,vn,'Long Song','Artist','Album','TR-LONG',lastfmAt);
      const result=await importNativePlays(f.env,{events:[{
        eventId:`long-${kind}-event`,persistentId:'PID-LONG',trackId:'TR-LONG',
        title:'Long Song',artist:'Artist',album:'Album',startedAt:now-600,
        completedAt:now,duration:600,device:'apple-library-ios',
      }]});
      assert.equal(result.reconciled,1,kind);
      assert.equal(result.inserted,0,kind);
      assert.deepEqual({...f.db.prepare(`SELECT source,played_at,completed_at,native_started_at,lastfm_uts
        FROM plays`).get()},{source:'native',played_at:now,completed_at:now,native_started_at:now-600,lastfm_uts:lastfmAt});
      assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,1);
      assert.equal(f.db.prepare("SELECT row_count FROM local_sync_manifest_counts WHERE entity='plays'").get().row_count,1);
    } finally { f.db.close(); }
  }
});

test('late native promotion prefers an exact PID-resolved track even when labels differ',async()=>{
  const now=Math.floor(Date.now()/1000);
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO tracks(id,title,artist,album,apple_pid,key_title,key_artist,key_album)
      VALUES('TR-EXACT','Canonical Song','Artist','Edition','AABBCCDD','canonical song','artist','edition');
      INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id,lastfm_uts)
      VALUES('lastfm',${now-260},'2026-11-27','Scrobble Label','Different Label','Last.fm Album','TR-EXACT',${now-260});`);
    const result=await importNativePlays(f.env,{events:[
      {eventId:'exact-pid-event-01',persistentId:'AABBCCDD',title:'Native Label',artist:'Native Artist',album:'Native Album',
        startedAt:now-260,completedAt:now,duration:260,device:'apple-library-ios'},
    ]});
    assert.equal(result.reconciled,1);
    assert.equal(result.inserted,0);
    assert.deepEqual({...f.db.prepare(`SELECT id,source,track_id,native_event_id,native_started_at,lastfm_uts
      FROM plays`).get()},{id:1,source:'native',track_id:'TR-EXACT',native_event_id:'exact-pid-event-01',
      native_started_at:now-260,lastfm_uts:now-260});
  } finally { f.db.close(); }
});

test('same title and artist from distinct canonical editions are never auto-merged',async()=>{
  const now=Math.floor(Date.now()/1000);
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO tracks(id,title,artist,album,apple_pid,key_title,key_artist,key_album) VALUES
      ('TR-ORIGINAL','Shared Song','Artist','Original','AAAA','shared song','artist','original'),
      ('TR-REMASTER','Shared Song','Artist','Remaster','BBBB','shared song','artist','remaster');
      INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id,lastfm_uts)
      VALUES('lastfm',${now-200},'2026-11-27','Shared Song','Artist','Original','TR-ORIGINAL',${now-200});`);
    const result=await importNativePlays(f.env,{events:[
      {eventId:'other-edition-001',persistentId:'BBBB',title:'Shared Song',artist:'Artist',album:'Remaster',
        startedAt:now-200,completedAt:now,duration:200,device:'ios'},
    ]});
    assert.equal(result.reconciled,0);
    assert.equal(result.inserted,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,2);
    assert.equal(f.db.prepare(`SELECT track_id FROM plays WHERE native_event_id='other-edition-001'`).get().track_id,'TR-REMASTER');
  } finally { f.db.close(); }
});

test('one Last.fm fallback cannot consume two distinct native events inside 180 seconds',async()=>{
  const now=Math.floor(Date.now()/1000);
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO plays(source,played_at,play_date,title,artist,album,lastfm_uts)
      VALUES('lastfm',${now-120},'2026-11-27','Short Song','Artist','Album',${now-120});`);
    const result=await importNativePlays(f.env,{events:[
      {eventId:'near-repeat-0001',title:'Short Song',artist:'Artist',album:'Album',startedAt:now-120,completedAt:now-60,duration:60,device:'ios'},
      {eventId:'near-repeat-0002',title:'Short Song',artist:'Artist',album:'Album',startedAt:now-40,completedAt:now+20,duration:60,device:'ios'},
    ]});
    assert.equal(result.reconciled,1);
    assert.equal(result.inserted,1);
    assert.deepEqual(f.db.prepare(`SELECT native_event_id FROM plays ORDER BY native_started_at`).all().map(row=>row.native_event_id),
      ['near-repeat-0001','near-repeat-0002']);
  } finally { f.db.close(); }
});

test('equally good nearby native events leave an ambiguous Last.fm fallback separate',async()=>{
  const now=Math.floor(Date.now()/1000)-300;
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO tracks(id,title,artist,album,key_title,key_artist,key_album)
      VALUES('TR-AMBIG','Repeated Song','Artist','Album','repeated song','artist','album');
      INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id,lastfm_uts)
      VALUES('lastfm',${now},'2026-11-27','Repeated Song','Artist','Album','TR-AMBIG',${now});`);
    const result=await importNativePlays(f.env,{events:[
      {eventId:'ambiguous-native-01',trackId:'TR-AMBIG',title:'Repeated Song',artist:'Artist',album:'Album',
        startedAt:now-60,completedAt:now-30,duration:30,device:'ios'},
      {eventId:'ambiguous-native-02',trackId:'TR-AMBIG',title:'Repeated Song',artist:'Artist',album:'Album',
        startedAt:now+30,completedAt:now+60,duration:30,device:'ios'},
    ]});
    assert.equal(result.reconciled,0);
    assert.equal(result.inserted,2);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,3);
  } finally { f.db.close(); }
});

test('native history uses completedAt even when iOS supplies a stale startedAt',async()=>{
  const now=Math.floor(Date.now()/1000);
  const f=fixture();
  try {
    const result=await importNativePlays(f.env,{events:[
      {eventId:'stale-start-0001',title:'Lethe 1.1',artist:'Dark Tranquillity',startedAt:now-6200,completedAt:now,duration:320,device:'ios'},
    ]});
    assert.equal(result.inserted,1);
    const row=f.db.prepare(`SELECT played_at,completed_at,play_date,hour,minute FROM plays WHERE native_event_id='stale-start-0001'`).get();
    const completed=new Date((now+7*3600)*1000);
    assert.equal(row.played_at,now);
    assert.equal(row.completed_at,now);
    assert.equal(row.play_date,completed.toISOString().slice(0,10));
    assert.equal(row.hour,completed.getUTCHours());
    assert.equal(row.minute,completed.getUTCMinutes());
  } finally { f.db.close(); }
});

test('retrying an existing native event repairs its old startedAt timestamp',async()=>{
  const now=Math.floor(Date.now()/1000);
  const f=fixture();
  try {
    f.db.prepare(`INSERT INTO plays(source,played_at,play_date,hour,minute,title,artist,native_event_id,completed_at,native_device)
      VALUES('native',?,'2026-11-25',21,12,'Lethe 1.1','Dark Tranquillity','repair-event-01',?,'ios')`).run(now-6200,now);
    const result=await importNativePlays(f.env,{events:[
      {eventId:'repair-event-01',title:'Lethe 1.1',artist:'Dark Tranquillity',startedAt:now-6200,completedAt:now,duration:320,device:'ios'},
    ]});
    assert.equal(result.duplicates,1);
    const row=f.db.prepare(`SELECT played_at,completed_at,native_started_at FROM plays WHERE native_event_id='repair-event-01'`).get();
    assert.deepEqual({...row},{played_at:now,completed_at:now,native_started_at:now-6200});
  } finally { f.db.close(); }
});

test('distinct native event IDs count repeat plays even inside the Last.fm matching window',async()=>{
  const now=Math.floor(Date.now()/1000)-100;
  const f=fixture();
  try {
    const result=await importNativePlays(f.env,{events:[
      {eventId:'repeat-event-0001',title:'Short Song',artist:'Artist',startedAt:now-60,completedAt:now,duration:60,device:'ios'},
      {eventId:'repeat-event-0002',title:'Short Song',artist:'Artist',startedAt:now+20,completedAt:now+80,duration:60,device:'ios'},
    ]});
    assert.equal(result.inserted,2);
    assert.equal(result.duplicates,0);
    assert.deepEqual(result.acceptedEventIds,['repeat-event-0001','repeat-event-0002']);
    assert.deepEqual(
      f.db.prepare("SELECT native_event_id FROM plays WHERE source='native' ORDER BY played_at").all().map(row=>row.native_event_id),
      ['repeat-event-0001','repeat-event-0002'],
    );
  } finally { f.db.close(); }
});

test('the same Apple Music library play observed on iPhone and Mac is accepted once',async()=>{
  const now=Math.floor(Date.now()/1000)-100;
  const capture=String(now*1000);
  const f=fixture();
  try {
    const result=await importNativePlays(f.env,{events:[
      {eventId:`native-library:iphonehash000001:${capture}`,trackId:'TR-SHARED',title:'Shared Song',artist:'Artist',album:'Album',startedAt:now-180,completedAt:now,duration:180,device:'ios'},
      {eventId:`native-library:machash000000001:${capture}`,trackId:'TR-SHARED',title:'Shared Song',artist:'Artist',album:'Album',startedAt:now-180,completedAt:now,duration:180,device:'mac'},
    ]});
    assert.equal(result.inserted,1);
    assert.equal(result.duplicates,1);
    assert.deepEqual([...result.acceptedEventIds].sort(),[
      `native-library:iphonehash000001:${capture}`,
      `native-library:machash000000001:${capture}`,
    ].sort());
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM plays WHERE source='native'").get().n,1);
  } finally { f.db.close(); }
});

test('legacy recovery is held as evidence while a Mac library capture is accepted',async()=>{
  const now=Math.floor(Date.now()/1000)-100;
  const startedAt=now-318;
  const f=fixture();
  try {
    const ios=await importNativePlays(f.env,{events:[
      {eventId:`native-recovered:iphonehash00001:${now+1}`,trackId:'TR-RECOVERED',title:'Cry Thunder',artist:'DragonForce',album:'The Power Within',startedAt,completedAt:now+1,duration:318,device:'ios'},
    ]});
    const mac=await importNativePlays(f.env,{events:[
      {eventId:`native-library:machash000000001:${now*1000}`,trackId:'TR-RECOVERED',title:'Cry Thunder',artist:'DragonForce',album:'The Power Within',startedAt,completedAt:now,duration:318,device:'mac'},
    ]});
    assert.equal(ios.inserted,0);
    assert.equal(ios.rejectedEvents[0].error,"recovery_evidence_only");
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM native_recovery_evidence").get().n,1);
    assert.equal(mac.inserted,1);
    assert.equal(mac.duplicates,0);
    assert.deepEqual(mac.acceptedEventIds,[`native-library:machash000000001:${now*1000}`]);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM plays WHERE source='native'").get().n,1);
  } finally { f.db.close(); }
});

test('a delayed library capture remains independent of rejected legacy recovery metadata',async()=>{
  const completedAt=Math.floor(Date.now()/1000)-100;
  const f=fixture();
  try {
    const ios=await importNativePlays(f.env,{events:[
      {eventId:`native-recovered:1e7dfc39d78a5fc0:${completedAt}`,trackId:'TR03198',title:'Nhật Ký Của Mẹ (Orchestra)',artist:'Nguyễn Văn Chung & Nguyễn Duyên Quỳnh',album:'Nhật Ký Của Mẹ',startedAt:completedAt-465,completedAt,duration:465,device:'ios'},
    ]});
    const mac=await importNativePlays(f.env,{events:[
      {eventId:`native-library:4be9407a18126d8e:${completedAt*1000}`,trackId:'TR03048',title:'Nhật Ký Của Mẹ (Orchestra)',artist:'Nguyen Van Chung & Nguyễn Duyên Quỳnh',album:'Nhật Ký Của Mẹ',startedAt:completedAt-464,completedAt,duration:464,device:'mac'},
    ]});
    assert.equal(ios.inserted,0);
    assert.equal(ios.rejectedEvents[0].error,"recovery_evidence_only");
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM native_recovery_evidence").get().n,1);
    assert.equal(mac.inserted,1);
    assert.equal(mac.duplicates,0);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM plays WHERE source='native'").get().n,1);
  } finally { f.db.close(); }
});

test('a cloud-library timestamp is accepted without adopting a recovered start',async()=>{
  const completedAt=Math.floor(Date.now()/1000)-100;
  const f=fixture();
  try {
    await importNativePlays(f.env,{events:[
      {eventId:`native-recovered:iphonehash00002:${completedAt}`,trackId:'TR-LONG',title:'Forever Yours',artist:'Nightwish',album:'Century Child',startedAt:completedAt-614,completedAt,duration:614,device:'ios'},
    ]});
    const mac=await importNativePlays(f.env,{events:[
      {eventId:`native-library:machash000000002:${completedAt*1000}`,trackId:'TR-LONG',title:'Forever Yours',artist:'Nightwish',album:'Century Child',startedAt:completedAt-231,completedAt,duration:231,device:'mac'},
    ]});
    assert.equal(mac.inserted,1);
    assert.equal(mac.duplicates,0);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM plays WHERE source='native'").get().n,1);
  } finally { f.db.close(); }
});

test('an explicit iPhone completion and its Mac cloud-library observation are accepted once',async()=>{
  const completedAt=Math.floor(Date.now()/1000)-100;
  const f=fixture();
  try {
    const ios=await importNativePlays(f.env,{events:[
      {eventId:'4222eba9-b7d5-42cd-af4e-04d91fc58631',trackId:'TR-DIRECT',title:'While your lips are still red',artist:'Natalia Sarsgård',album:'While your lips are still red - Single',startedAt:completedAt-365,completedAt,duration:272,device:'ios',startReason:'selected_play'},
    ]});
    const mac=await importNativePlays(f.env,{events:[
      {eventId:`native-library:333bcb670af2db83:${completedAt*1000}`,trackId:'TR-DIRECT',title:'While your lips are still red',artist:'Natalia Sarsgård',album:'While your lips are still red - Single',startedAt:completedAt-272,completedAt,duration:272,device:'mac'},
    ]});
    assert.equal(ios.inserted,1);
    assert.equal(mac.inserted,0);
    assert.equal(mac.duplicates,1);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM plays WHERE source='native'").get().n,1);
  } finally { f.db.close(); }
});

test('Mac cloud-library observation arriving first still absorbs the matching explicit iPhone completion',async()=>{
  const completedAt=Math.floor(Date.now()/1000)-100;
  const f=fixture();
  try {
    const mac=await importNativePlays(f.env,{events:[
      {eventId:`native-library:333bcb670af2db83:${completedAt*1000}`,trackId:'TR-DIRECT',title:'Shared Song',artist:'Artist',album:'Album',startedAt:completedAt-272,completedAt,duration:272,device:'mac'},
    ]});
    const ios=await importNativePlays(f.env,{events:[
      {eventId:'4222eba9-b7d5-42cd-af4e-04d91fc58632',trackId:'TR-DIRECT',title:'Shared Song',artist:'Artist',album:'Album',startedAt:completedAt-360,completedAt,duration:272,device:'ios'},
    ]});
    assert.equal(mac.inserted,1);
    assert.equal(ios.inserted,0);
    assert.equal(ios.duplicates,1);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM plays WHERE source='native'").get().n,1);
  } finally { f.db.close(); }
});

test('direct and library captures with different completions remain separate plays',async()=>{
  const completedAt=Math.floor(Date.now()/1000)-200;
  const f=fixture();
  try {
    await importNativePlays(f.env,{events:[
      {eventId:'4222eba9-b7d5-42cd-af4e-04d91fc58633',trackId:'TR-REPEAT',title:'Repeat Song',artist:'Artist',album:'Album',startedAt:completedAt-60,completedAt,duration:60,device:'ios'},
    ]});
    const second=await importNativePlays(f.env,{events:[
      {eventId:`native-library:333bcb670af2db83:${(completedAt+2)*1000}`,trackId:'TR-REPEAT',title:'Repeat Song',artist:'Artist',album:'Album',startedAt:completedAt-58,completedAt:completedAt+2,duration:60,device:'mac'},
    ]});
    assert.equal(second.inserted,1);
    assert.equal(second.duplicates,0);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM plays WHERE source='native'").get().n,2);
  } finally { f.db.close(); }
});

test('a recovered capture cannot create another play at a different boundary',async()=>{
  const now=Math.floor(Date.now()/1000)-200;
  const f=fixture();
  try {
    await importNativePlays(f.env,{events:[
      {eventId:`native-recovered:iphonehash00001:${now}`,trackId:'TR-REPEAT',title:'Repeat Song',artist:'Artist',album:'Album',startedAt:now-60,completedAt:now,duration:60,device:'ios'},
    ]});
    const second=await importNativePlays(f.env,{events:[
      {eventId:`native-library:machash000000001:${(now+80)*1000}`,trackId:'TR-REPEAT',title:'Repeat Song',artist:'Artist',album:'Album',startedAt:now+20,completedAt:now+80,duration:60,device:'mac'},
    ]});
    assert.equal(second.inserted,1);
    assert.equal(second.duplicates,0);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM plays WHERE source='native'").get().n,1);
  } finally { f.db.close(); }
});

test('cross-device library dedupe does not combine separate captures of the same song',async()=>{
  const now=Math.floor(Date.now()/1000)-200;
  const f=fixture();
  try {
    const first=await importNativePlays(f.env,{events:[
      {eventId:`native-library:iphonehash000001:${now*1000}`,title:'Repeat Song',artist:'Artist',album:'Album',startedAt:now-60,completedAt:now,duration:60,device:'ios'},
    ]});
    const second=await importNativePlays(f.env,{events:[
      {eventId:`native-library:machash000000001:${(now+80)*1000}`,title:'Repeat Song',artist:'Artist',album:'Album',startedAt:now+20,completedAt:now+80,duration:60,device:'mac'},
    ]});
    assert.equal(first.inserted,1);
    assert.equal(second.inserted,1);
    assert.equal(second.duplicates,0);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM plays WHERE source='native'").get().n,2);
  } finally { f.db.close(); }
});

test('lastfm_uts-only reconciliation leaves play cache revisions unchanged',()=>{
  const f=fixture();
  try {
    f.db.exec("INSERT INTO plays(source,played_at,play_date,title,artist,native_event_id) VALUES('native',100,'2026-11-25','Song','Artist','native-cache-01')");
    const before=f.db.prepare("SELECT domain,period,revision FROM cache_revisions WHERE domain LIKE 'plays%' ORDER BY domain,period").all();
    f.db.exec("UPDATE plays SET lastfm_uts=102 WHERE native_event_id='native-cache-01'");
    const after=f.db.prepare("SELECT domain,period,revision FROM cache_revisions WHERE domain LIKE 'plays%' ORDER BY domain,period").all();
    assert.deepEqual(after,before);
  } finally { f.db.close(); }
});

test('manual reconciliation merges one native and one Last.fm row into the native row',async()=>{
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO plays(id,source,played_at,play_date,title,artist,native_event_id,native_device)
      VALUES(1,'native',100,'2026-11-25','Song','Artist','manual-native-01','ios');
      INSERT INTO plays(id,source,played_at,play_date,title,artist,lastfm_uts)
      VALUES(2,'lastfm',500,'2026-11-25','Song (Remaster)','Artist',500);`);
    const result=await reconcilePlays(f.env,{action:'merge',playIds:[1,2]});
    assert.equal(result.ok,true);
    assert.equal(result.keptPlayId,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM plays').get().count,1);
    assert.deepEqual({...f.db.prepare('SELECT id,source,lastfm_uts FROM plays').get()},{id:1,source:'native',lastfm_uts:500});
  } finally { f.db.close(); }
});

test('manual merge acknowledgement is durable across a lost response and a fresh retry ID',async()=>{
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO plays(id,source,played_at,play_date,title,artist,native_event_id,native_device)
      VALUES(11,'native',100,'2026-11-25','Song','Artist','manual-native-11','ios');
      INSERT INTO plays(id,source,played_at,play_date,title,artist,lastfm_uts)
      VALUES(12,'lastfm',101,'2026-11-25','Song','Artist',101);`);
    const before=f.db.prepare('SELECT cursor FROM local_sync_manifest_state WHERE id=1').get().cursor;
    const first=await reconcilePlays(f.env,{action:'merge',playIds:[11,12],commandId:'reconcile:first-merge'});
    assert.equal(first.ok,true);
    assert.equal(first.play.id,11);
    assert.ok(first.syncCursor>before);
    const delta=await localSyncDelta(f.env,new URL(`https://sync.invalid/local-sync/delta?after=${before}&limit=200`));
    assert.equal(delta.next,first.syncCursor);
    assert.deepEqual(delta.changes.filter(change=>change.entity==='plays').map(change=>[change.key,change.operation]),
      [['11','upsert'],['12','delete']]);
    const retry=await reconcilePlays(f.env,{action:'merge',playIds:[11,12],commandId:'reconcile:retry-merge'});
    assert.equal(retry.ok,true);
    assert.equal(retry.replayed,true);
    assert.equal(retry.keptPlayId,11);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM play_reconciliation_commands').get().count,1);
  } finally { f.db.close(); }
});

test('manual deletion removes only native and Last.fm statistics rows',async()=>{
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO plays(id,source,played_at,play_date,title,artist) VALUES
      (1,'native',100,'2026-11-25','Native','Artist'),
      (2,'lastfm',200,'2026-11-25','Lastfm','Artist'),
      (3,'lark',300,'2026-11-25','Legacy','Artist');`);
    const result=await reconcilePlays(f.env,{action:'delete',playIds:[1,2]});
    assert.equal(result.deleted,2);
    assert.deepEqual(f.db.prepare('SELECT id FROM plays ORDER BY id').all().map(row=>row.id),[3]);
    const protectedResult=await reconcilePlays(f.env,{action:'delete',playIds:[3]});
    assert.equal(protectedResult.error,'unsupported_play_source');
  } finally { f.db.close(); }
});

test('manual delete retry returns its committed acknowledgement without deleting anything else',async()=>{
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO plays(id,source,played_at,play_date,title,artist) VALUES
      (21,'native',100,'2026-11-25','Native','Artist'),
      (22,'lastfm',200,'2026-11-25','Lastfm','Artist');`);
    const first=await reconcilePlays(f.env,{action:'delete',playIds:[21,22],commandId:'reconcile:first-delete'});
    assert.equal(first.deleted,2);
    const retry=await reconcilePlays(f.env,{action:'delete',playIds:[21,22],commandId:'reconcile:retry-delete'});
    assert.equal(retry.ok,true);
    assert.equal(retry.replayed,true);
    assert.deepEqual(retry.playIds,[21,22]);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,0);
  } finally { f.db.close(); }
});

test('manual OK review keeps plays counted and does not bump statistics revisions',async()=>{
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO plays(id,source,played_at,play_date,title,artist,native_event_id)
      VALUES(1,'native',100,'2026-11-25','Native','Artist','review-native-01');`);
    const before=f.db.prepare("SELECT domain,period,revision FROM cache_revisions WHERE domain LIKE 'plays%' ORDER BY domain,period").all();
    const result=await reconcilePlays(f.env,{action:'confirm',playIds:[1]});
    assert.equal(result.ok,true);
    assert.equal(result.confirmed,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM plays').get().count,1);
    assert.ok(f.db.prepare('SELECT reconciliation_reviewed_at AS reviewed FROM plays WHERE id=1').get().reviewed);
    const after=f.db.prepare("SELECT domain,period,revision FROM cache_revisions WHERE domain LIKE 'plays%' ORDER BY domain,period").all();
    assert.deepEqual(after,before);
  } finally { f.db.close(); }
});

test('manual OK retry is idempotent and genuine validation errors create no acknowledgement',async()=>{
  const f=fixture();
  try {
    f.db.exec(`INSERT INTO plays(id,source,played_at,play_date,title,artist,native_event_id)
      VALUES(31,'native',100,'2026-11-25','Native','Artist','review-native-31');
      INSERT INTO plays(id,source,played_at,play_date,title,artist)
      VALUES(32,'lark',200,'2026-11-25','Legacy','Artist');`);
    const first=await reconcilePlays(f.env,{action:'confirm',playIds:[31],commandId:'reconcile:first-confirm'});
    const retry=await reconcilePlays(f.env,{action:'confirm',playIds:[31],commandId:'reconcile:first-confirm'});
    assert.equal(first.ok,true);
    assert.equal(retry.replayed,true);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM play_reconciliation_commands').get().count,1);
    const invalid=await reconcilePlays(f.env,{action:'confirm',playIds:[32],commandId:'reconcile:invalid-confirm'});
    assert.equal(invalid.error,'unsupported_play_source');
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM play_reconciliation_commands').get().count,1);
  } finally { f.db.close(); }
});

test('Mac OS provenance survives upload retries and the local sync delta', async () => {
  const f = fixture();
  try {
    const before = f.db.prepare('SELECT cursor FROM local_sync_manifest_state WHERE id=1').get().cursor;
    const events = [13, 15].map((version, index) => {
      const completedAt = Math.floor(Date.now() / 1000) - 600 + index * 180;
      return {eventId: `native-library:macos${version}-abcd:${completedAt * 1000}`, device: 'mac',
        title: 'Song', artist: 'Artist', startedAt: completedAt - 120, completedAt, duration: 120};
    });
    assert.equal((await importNativePlays(f.env, {events})).inserted, 2);
    assert.equal((await importNativePlays(f.env, {events})).inserted, 0);
    const delta = await localSyncDelta(f.env, new URL(`https://sync.invalid/local-sync/delta?after=${before}&limit=200`));
    const rows = delta.changes.filter(change => change.entity === 'plays').map(change => change.row);
    assert.deepEqual(new Set(rows.map(row => row.native_event_id)), new Set(events.map(event => event.eventId)));
    assert.ok(rows.every(row => row.native_device === 'mac'));
  } finally { f.db.close(); }
});

test('AP-only counts before OK; merge preserves AP evidence and upload retries cannot recreate it',async()=>{
 const {db,env}=fixture();
 const now=Math.floor(Date.now()/1000)-600;
 db.prepare("INSERT INTO tracks(id,title,artist,album,key_title,key_artist,key_album,duration_s) VALUES('TRAP','Song','Artist','Album','song','artist','album',240)").run();
 const event={eventId:'apple-music:0000000000000001:'+now+'000',trackId:'TRAP',title:'Song',artist:'Artist',album:'Album',startedAt:now-240,completedAt:now,duration:240,device:'ios'};
 assert.equal((await importNativePlays(env,{events:[event]})).inserted,1);
 const ap=db.prepare('SELECT * FROM plays').get();
 assert.equal(db.prepare("SELECT SUM(play_milli) n FROM effective_plays WHERE track_id='TRAP'").get().n,1000);
 const ok=await reconcilePlays(env,{action:'confirm',playIds:[ap.id],commandId:'test:ap-confirm-0001'});
 assert.equal(ok.ok,true);assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 const native={...event,eventId:'native-direct-test-ap-0001'};
 assert.equal((await importNativePlays(env,{events:[native]})).reconciled,1);
 const direct=db.prepare('SELECT * FROM plays WHERE native_event_id=?').get(native.eventId);
 assert.equal(direct.id,ap.id);assert.equal(direct.apple_music_event_id,event.eventId);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 assert.equal((await importNativePlays(env,{events:[event]})).duplicates,1);
 assert.equal(db.prepare('SELECT native_event_id FROM plays').get().native_event_id,native.eventId);
 const removed=await reconcilePlays(env,{action:'delete',playIds:[direct.id],commandId:'test:ap-delete-00001'});
 assert.equal(removed.ok,true);assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,0);
 assert.equal((await importNativePlays(env,{events:[event]})).duplicates,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,0);
});

test('Mac AP-only counts before OK; merge preserves AP evidence and upload retries cannot recreate it',async()=>{
 const {db,env}=fixture();
 const now=Math.floor(Date.now()/1000)-600;
 db.prepare("INSERT INTO tracks(id,title,artist,album,key_title,key_artist,key_album,duration_s) VALUES('TRAP','Song','Artist','Album','song','artist','album',240)").run();
 const event={eventId:'apple-music:0000000000000001:'+now+'000',trackId:'TRAP',title:'Song',artist:'Artist',album:'Album',startedAt:now-240,completedAt:now,duration:240,device:'mac'};
 assert.equal((await importNativePlays(env,{events:[event]})).inserted,1);
 const ap=db.prepare('SELECT * FROM plays').get();
 assert.equal(db.prepare("SELECT SUM(play_milli) n FROM effective_plays WHERE track_id='TRAP'").get().n,1000);
 const ok=await reconcilePlays(env,{action:'confirm',playIds:[ap.id],commandId:'test:ap-confirm-0001'});
 assert.equal(ok.ok,true);assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 const native={...event,eventId:'native-direct-test-ap-0001'};
 assert.equal((await importNativePlays(env,{events:[native]})).reconciled,1);
 const direct=db.prepare('SELECT * FROM plays WHERE native_event_id=?').get(native.eventId);
 assert.equal(direct.id,ap.id);assert.equal(direct.apple_music_event_id,event.eventId);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 assert.equal((await importNativePlays(env,{events:[event]})).duplicates,1);
 assert.equal(db.prepare('SELECT native_event_id FROM plays').get().native_event_id,native.eventId);
 const removed=await reconcilePlays(env,{action:'delete',playIds:[direct.id],commandId:'test:ap-delete-00001'});
 assert.equal(removed.ok,true);assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,0);
 assert.equal((await importNativePlays(env,{events:[event]})).duplicates,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,0);
});

for(const reversed of [false,true])test(`AP observations on multiple devices are one play, reverse=${reversed}`,async()=>{
 const {db,env}=fixture();const now=Math.floor(Date.now()/1000)-300;
 db.exec("INSERT INTO tracks(id,title,artist,album) VALUES('AP1','Song','Artist','Album'),('AP2','Other','Artist','Album')");
 const a={eventId:`apple-music:macpid:${now}000`,trackId:'AP1',title:'Song',artist:'Artist',album:'Album',device:'mac',startedAt:now-240,completedAt:now,duration:240};
 const b={...a,eventId:`apple-music:iphonepid:${now}989`,device:'ios',startedAt:now-239,completedAt:now+1};
 await importNativePlays(env,{events:reversed?[b,a]:[a,b]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_capture_aliases').get().n,2);
 assert.equal((await importNativePlays(env,{events:[a,b]})).duplicates,2);
 const native={...b,eventId:'direct-iphone-completion'};
 await importNativePlays(env,{events:[native]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 assert.equal(db.prepare('SELECT native_device d FROM plays').get().d,'ios');
 assert.ok(db.prepare('SELECT apple_music_event_id id FROM plays').get().id);
 await importNativePlays(env,{events:[{...a,eventId:`apple-music:macpid:${now+240}000`,completedAt:now+240,startedAt:now}]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,2,'later repeat remains separate');
 const id=db.prepare('SELECT id FROM plays WHERE native_event_id=?').get(native.eventId).id;
 await reconcilePlays(env,{action:'delete',playIds:[id],commandId:'test:delete-ap-aliases'});
 await importNativePlays(env,{events:[a,b]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1,'deleted aliases cannot reappear');
 db.close();
});

test('AP insertion atomic guard catches a second device and keeps different recordings',async()=>{
 const {db,env}=fixture();const now=Math.floor(Date.now()/1000)-300;
 db.exec("INSERT INTO tracks(id,title,artist,album) VALUES('AP1','Song','Artist','Album'),('AP2','Other','Artist','Album')");
 const event={eventId:`apple-music:macpid:${now}000`,trackId:'AP1',title:'Song',artist:'Artist',album:'Album',device:'mac',startedAt:now-240,completedAt:now,duration:240};
 await importNativePlays(env,{events:[event]});
 db.prepare(`INSERT INTO plays(source,played_at,play_date,title,artist,track_id,native_event_id,completed_at,native_device)
 VALUES('native',?,'2026-12-07','Song','Artist','AP1',?,?,'ios')`).run(now+1,`apple-music:secondpid:${now}999`,now+1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 await importNativePlays(env,{events:[{...event,trackId:'AP2',eventId:`apple-music:otherpid:${now}000`}]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,2);
 db.close();
});

test('manual AP/AP correction preserves aliases and removes only duplicate count',async()=>{
 const {db,env}=fixture();const now=Math.floor(Date.now()/1000)-300;
 db.exec("INSERT INTO tracks(id,title,artist,album) VALUES('AP1','Song','Artist','Album'); DROP TRIGGER apple_music_capture_dedupe;");
 const ins=db.prepare(`INSERT INTO plays(source,played_at,play_date,title,artist,track_id,native_event_id,completed_at,native_device) VALUES('native',?,'2026-12-07','Song','Artist','AP1',?,?,'mac')`);
 ins.run(now,`apple-music:macpid:${now}000`,now);ins.run(now+1,`apple-music:phonepid:${now}999`,now+1);
 const ids=db.prepare('SELECT id FROM plays ORDER BY id').all().map(r=>r.id);
 const result=await reconcilePlays(env,{action:'merge',playIds:ids,commandId:'test:merge-ap-observations'});
 assert.equal(result.ok,true);assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 assert.equal(db.prepare('SELECT COUNT(DISTINCT play_id) n FROM apple_music_capture_aliases').get().n,1);
 assert.equal(db.prepare("SELECT SUM(play_milli) n FROM effective_plays WHERE track_id='AP1'").get().n,1000);
 assert.equal((await reconcilePlays(env,{action:'merge',playIds:ids,commandId:'test:merge-ap-observations'})).replayed,true);
 db.close();
});

test('atomic insertion merges native/AP arrival races in both orders',()=>{
 for(const apFirst of [true,false]){
  const {db}=fixture();db.exec("INSERT INTO tracks(id,title,artist) VALUES('RACE','Song','Artist')");
  const put=db.prepare(`INSERT INTO plays(source,played_at,play_date,title,artist,track_id,native_event_id,completed_at,native_device) VALUES('native',1000,'2026-12-07','Song','Artist','RACE',?,1000,?)`);
  for(const ap of apFirst?[true,false]:[false,true])put.run(ap?'apple-music:pid:1796600000000':'native-direct-race',ap?'mac':'ios');
  const rows=db.prepare('SELECT * FROM plays').all();assert.equal(rows.length,1);assert.equal(rows[0].native_device,'ios');assert.equal(rows[0].native_event_id,'native-direct-race');assert.equal(rows[0].apple_music_event_id,'apple-music:pid:1796600000000');db.close();
 }
});

const countBuilt=await build({entryPoints:['src/appleMusicCounts.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {planAppleCountSlots}=await import('data:text/javascript;base64,'+Buffer.from(countBuilt.outputFiles[0].text).toString('base64'));
test('AP count coverage treats overlapping windows as constraints, not additive device counts',()=>{
 assert.deepEqual(planAppleCountSlots([{after:10,through:40,count:3},{after:20,through:40,count:2}], [40]),[40,40]);
 assert.deepEqual(planAppleCountSlots([{after:10,through:30,count:2},{after:20,through:40,count:2}], [30,40]),[30]);
 assert.deepEqual(planAppleCountSlots([{after:10,through:20,count:2},{after:20,through:30,count:2}], [20,30]),[20,30]);
});
function countFixture(){
 const f=fixture();
 f.db.exec("INSERT INTO tracks(id,title,artist,album,key_title,key_artist,key_album,duration_s) VALUES('TRCOUNT','Repeat','Artist','Album','repeat','artist','album',240)");
 const end=Math.floor(Date.now()/1000)-60;
 const base=end-3600;
 const ap=(device='ios',n=3,after=base)=>({eventId:`apple-music:${device==='ios'?'aaaa':'bbbb'}:${end*1000}:c:${n}:${after*1000}`,trackId:'TRCOUNT',title:'Repeat',artist:'Artist',album:'Album',duration:240,startedAt:end-240,completedAt:end,device});
 const native=(at,suffix)=>({eventId:`native-count-test-${suffix}`,trackId:'TRCOUNT',title:'Repeat',artist:'Artist',album:'Album',duration:240,startedAt:at-240,completedAt:at,device:'ios'});
 return {...f,end,base,ap,native};
}
test('AP delta 3 counts two unknown-time slots, retries and second device do not duplicate',async()=>{
 const {db,env,ap}=countFixture();try{
 await importNativePlays(env,{events:[ap()]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,3);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM plays WHERE native_event_id LIKE 'apple-music:count:%'").get().n,2);
 await importNativePlays(env,{events:[ap(),ap('mac')]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,3);
 }finally{db.close();}
});
test('native before or after AP delta covers count without duplicating',async()=>{
 for(const first of [true,false]){
 const {db,env,ap,native,end}=countFixture();try{
 if(first)await importNativePlays(env,{events:[native(end-600,'early')]});
 await importNativePlays(env,{events:[ap()]});
 if(!first)await importNativePlays(env,{events:[native(end-600,'early')]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,3);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM plays WHERE native_event_id LIKE 'apple-music:count:%'").get().n,1);
 await importNativePlays(env,{events:[native(end,'last'),native(end-1200,'middle')]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,3);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM plays WHERE native_event_id LIKE 'apple-music:count:%'").get().n,0);
 }finally{db.close();}}
});
test('count-only evidence remains durable for later exact observations',async()=>{
 const {db,env,ap}=countFixture();try{
 await importNativePlays(env,{events:[ap()]});
 assert.equal(db.prepare('SELECT count FROM apple_music_count_windows').get().count,3);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,3);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_count_slots').get().n,2);
 }finally{db.close();}
});
test('explicit count deletions survive SQLite numeric row ID reuse',async()=>{
 const {db,env,native,end}=countFixture();try{
 await importNativePlays(env,{events:[native(end-100,'deleted-first')]});
 const id=db.prepare('SELECT id FROM plays').get().id;
 assert.equal((await reconcilePlays(env,{action:'delete',playIds:[id],commandId:'count-delete-first'})).ok,true);
 await importNativePlays(env,{events:[native(end,'deleted-second')]});
 const nextId=db.prepare('SELECT id FROM plays').get().id;
 assert.equal(nextId,id);
 assert.equal((await reconcilePlays(env,{action:'delete',playIds:[nextId],commandId:'count-delete-second'})).ok,true);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_count_deleted').get().n,2);
 }finally{db.close();}
});

test('conflicting AP windows withdraw unsupported count slots',async()=>{
 const {db,env,ap,native,end}=countFixture();try{
 await importNativePlays(env,{events:[native(end+1,'observed'),ap('ios',4)]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,4);
 await importNativePlays(env,{events:[ap('mac',1)]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_count_windows').get().n,2);
 await importNativePlays(env,{events:[ap('ios',4),ap('mac',1)]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 }finally{db.close();}
});
test('AP conflict tolerates device baseline rounding but not different intervals',()=>{
 assert.deepEqual(planAppleCountSlots([{after:10,through:40,count:4},{after:11,through:40,count:1}],[41]),[]);
 assert.deepEqual(planAppleCountSlots([{after:10,through:40,count:3},{after:20,through:40,count:2}],[40]),[40,40]);
});
test('Hellfire: 3s completion lag and 1s start lag merge in both arrival orders',async()=>{
 for(const apFirst of [true,false]){
 const {db,env,ap,native,end}=countFixture();try{
 const a=ap('mac',1),n={...native(end+3,'hellfire'),startedAt:end-239};
 await importNativePlays(env,{events:[apFirst?a:n]});
 await importNativePlays(env,{events:[apFirst?n:a]});
 const rows=db.prepare('SELECT * FROM plays').all();assert.equal(rows.length,1);assert.equal(rows[0].native_event_id,n.eventId);assert.ok(rows[0].apple_music_event_id);
 }finally{db.close();}}
});
test('completion-near AP with a different start merges within120s',async()=>{
 const {db,env,ap,native,end}=countFixture();try{
 await importNativePlays(env,{events:[native(end+6,'different-start')]});
 await importNativePlays(env,{events:[{...ap('mac',1),startedAt:end-270}]});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM plays WHERE native_event_id NOT LIKE 'apple-music:count:%'").get().n,1);
 }finally{db.close();}
});

test('user AP thresholds: 120s inclusive, outside remains separate',async()=>{
 for(const [lag,startLag,merge] of [[5,30,true],[17,42,true],[120,120,true],[121,0,false]]){
  for(const apFirst of [true,false]){
   const {db,env,ap,native,end}=countFixture();try{
    const a=ap('mac',1),n={...native(end+lag,'boundary'),startedAt:end-240+startLag};
    await importNativePlays(env,{events:[apFirst?a:n]});
    await importNativePlays(env,{events:[apFirst?n:a]});
    const rows=db.prepare('SELECT * FROM plays').all();
    assert.equal(rows.length,merge?1:2,JSON.stringify({lag,startLag,apFirst}));
    if(merge){assert.equal(rows[0].native_event_id,n.eventId);assert.ok(rows[0].apple_music_event_id);}
   }finally{db.close();}
  }
 }
});

test('ten distinct AP completions after sleep retain exact times and retry idempotently',async()=>{
 const {db,env}=fixture();
 try {
  const end=Math.floor(Date.now()/1000)-100;
  const events=Array.from({length:10},(_,i)=>({eventId:`apple-music:${(4096+i).toString(16)}:${(end-i*300)*1000}`,
   title:`Sleep track ${i}`,artist:'Sleep artist',album:'Sleep album',device:'ios',
   startedAt:end-i*300-240,completedAt:end-i*300,duration:240}));
  await importNativePlays(env,{events});
  await importNativePlays(env,{events});
  const times=db.prepare('SELECT completed_at FROM plays ORDER BY completed_at DESC').all().map(r=>r.completed_at);
  assert.deepEqual(times,events.map(e=>e.completedAt));
 }finally{db.close();}
});

test('sleep A B A C counts four; late native fills unknown A without increasing total',async()=>{
 const {db,env,ap,native,end}=countFixture();try{
  const a=ap('ios',2);
  const b={eventId:`apple-music:cccc:${(end-300)*1000}`,title:'B',artist:'Artist',album:'Album',device:'ios',startedAt:end-540,completedAt:end-300,duration:240};
  const c={...b,eventId:`apple-music:dddd:${(end+300)*1000}`,title:'C',startedAt:end+60,completedAt:end+300};
  await importNativePlays(env,{events:[a,b,c]});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,4);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_count_slots').get().n,1);
  await importNativePlays(env,{events:[native(end-600,'first-A')]});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,4);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_count_slots').get().n,0);
  await importNativePlays(env,{events:[a,b,c,ap('mac',2)]});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,4);
 }finally{db.close();}
});


test('Ship of Doom: nested contradictory device windows cannot infer a third play',()=>{
 const windows=[{after:1796816067,through:1796816260,count:1},
  {after:1796816822,through:1796838518,count:2},
  {after:1796816260,through:1796838519,count:1}];
 for(const ordered of [windows,[...windows].reverse()])
  assert.deepEqual(planAppleCountSlots(ordered,[1796816260,1796838518]),[]);
});
test('nested conflict withdraws an existing slot and retries retain both real plays',async()=>{
 const {db,env,ap,native,end,base}=countFixture();try{
 const events=[native(base+300,'first'),native(end,'second')];
 await importNativePlays(env,{events});
 await importNativePlays(env,{events:[ap('mac',2,base+600)]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,3);
 const wider=ap('ios',1,base+300);
 await importNativePlays(env,{events:[wider]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,2);
 await importNativePlays(env,{events:[...events,ap('mac',2,base+600),wider]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,2);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_count_slots').get().n,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_count_windows').get().n,2);
 }finally{db.close();}
});

test('Come with Me: equal nested deltas conflict with confirmed earlier plays',()=>{
 const windows=[{after:1797419393,through:1797420272,count:3},
  {after:1797386301,through:1797420273,count:3}];
 for(const ordered of [windows,[...windows].reverse()])
  assert.deepEqual(planAppleCountSlots(ordered,[1797390373,1797419393,1797420272]),[]);
 assert.deepEqual(planAppleCountSlots([{...windows[1],count:5},windows[0]],
  [1797390373,1797419393,1797420272]),[1797420272,1797420272]);
});
test('equal nested count conflict withdraws extras, preserving completions on replay',async()=>{
 const {db,env,ap,native,end,base}=countFixture();try{
 const real=[native(base+300,'early'),native(base+900,'boundary'),native(end,'latest')];
 await importNativePlays(env,{events:real});
 const narrow=ap('mac',3,base+900),wide=ap('ios',3,base);
 await importNativePlays(env,{events:[narrow]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,5);
 await importNativePlays(env,{events:[wide]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,3);
 await importNativePlays(env,{events:[...real,narrow,wide]});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,3);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_count_slots').get().n,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM apple_music_count_windows').get().n,2);
 }finally{db.close();}
});

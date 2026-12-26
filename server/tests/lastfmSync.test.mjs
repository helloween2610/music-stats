import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['src/lastfm.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { lastfmLookbackDays, startOfLastfmWindowVN, syncLastfm } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64')
);

const at = Date.parse('2026-11-16T03:00:00Z'); // 10:00 Vietnam

const positional=(sql,values=[])=>{
  const args=[];
  const query=sql.replace(/\?(\d+)/g,(_,number)=>{args.push(values[Number(number)-1]);return '?';});
  return {query,args};
};

function sqliteFixture() {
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
  return {db,env:{LASTFM_FROM:'2024-12-02',LASTFM_USER:'listener',LASTFM_API_KEY:'key',
    DB:{prepare,async batch(statements){return Promise.all(statements.map(statement=>statement.run()));}}}};
}

test('Last.fm window starts at Vietnam midnight for two or seven calendar days', () => {
  assert.equal(new Date(startOfLastfmWindowVN(2, at) * 1000).toISOString(), '2026-11-14T17:00:00.000Z');
  assert.equal(new Date(startOfLastfmWindowVN(7, at) * 1000).toISOString(), '2026-11-09T17:00:00.000Z');
  assert.equal(startOfLastfmWindowVN(99, at), startOfLastfmWindowVN(7, at));
});

test('manual and the first scheduled sync of the day use seven days', () => {
  assert.equal(lastfmLookbackDays(false, '2026-11-16', '2026-11-16'), 2);
  assert.equal(lastfmLookbackDays(false, '2026-11-15', '2026-11-16'), 7);
  assert.equal(lastfmLookbackDays(false, null, '2026-11-16'), 7);
  assert.equal(lastfmLookbackDays(true, '2026-11-16', '2026-11-16'), 7);
});

test('sync sends the selected seven-day boundary to Last.fm and records its mode', async () => {
  let requestedFrom;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (raw) => {
    requestedFrom = Number(new URL(raw).searchParams.get('from'));
    return Response.json({ recenttracks: { track: [], '@attr': { totalPages: '1' } } });
  };
  const writes = [];
  const reads = [];
  const env = {
    LASTFM_FROM: '2024-12-02', LASTFM_USER: 'listener', LASTFM_API_KEY: 'key',
    DB: { prepare(sql) { reads.push(sql); return {
      async first() { return { uts: Math.floor(at / 1000) }; },
      bind(...args) { return { async run() { writes.push({ sql, args }); return { meta: { changes: 1 } }; } }; },
    }; } },
  };
  try {
    const result = await syncLastfm(env, { lookbackDays: 7, nowMs: at });
    assert.equal(requestedFrom, startOfLastfmWindowVN(7, at));
    assert.equal(result.lookbackDays, 7);
    assert.equal(result.complete, true);
    assert.equal(reads.some(sql=>sql.includes('MAX(lastfm_uts)')),false);
    assert.match(writes.at(-1).args[0], /"lookbackDays":7/);
  } finally { globalThis.fetch = originalFetch; }
});

test('Last.fm arriving after an inferred native event reconciles by native start without a duplicate',async()=>{
  const f=sqliteFixture();
  const originalFetch=globalThis.fetch;
  const now=Math.floor(Date.now()/1000);
  const startedAt=now-260;
  globalThis.fetch=async()=>Response.json({recenttracks:{track:[{
    name:'Inferred Song',artist:{'#text':'Artist'},album:{'#text':'Album'},date:{uts:String(startedAt)},
  }],'@attr':{totalPages:'1'}}});
  try {
    f.db.exec(`INSERT INTO tracks(id,title,artist,album,key_title,key_artist,key_album)
      VALUES('TR-INFERRED','Inferred Song','Artist','Album','inferred song','artist','album');
      INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id,native_event_id,native_started_at,completed_at,native_device)
      VALUES('native',${now},'2026-11-27','Inferred Song','Artist','Album','TR-INFERRED','native-library:pid:1:${startedAt}',${startedAt},${now},'apple-library-ios');`);
    const result=await syncLastfm(f.env,{lookbackDays:2,nowMs:Date.now()});
    assert.equal(result.reconciled,1);
    assert.equal(result.inserted,0);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,1);
    assert.deepEqual({...f.db.prepare('SELECT source,track_id,lastfm_uts,native_event_id,native_started_at FROM plays').get()},
      {source:'native',track_id:'TR-INFERRED',lastfm_uts:startedAt,
        native_event_id:`native-library:pid:1:${startedAt}`,native_started_at:startedAt});
  } finally {
    globalThis.fetch=originalFetch;
    f.db.close();
  }
});

test('native-first reconciliation accepts Last.fm at either endpoint of a 600-second play',async()=>{
  const originalFetch=globalThis.fetch;
  const now=Math.floor(Date.now()/1000);
  try {
    for (const [kind,lastfmAt] of [['start',now-600],['completion',now]]) {
      const f=sqliteFixture();
      try {
        globalThis.fetch=async()=>Response.json({recenttracks:{track:[{
          name:'Long Song',artist:{'#text':'Artist'},album:{'#text':'Album'},date:{uts:String(lastfmAt)},
        }],'@attr':{totalPages:'1'}}});
        f.db.exec(`INSERT INTO tracks(id,title,artist,album,key_title,key_artist,key_album)
          VALUES('TR-LONG','Long Song','Artist','Album','long song','artist','album');
          INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id,native_event_id,native_started_at,completed_at,native_device)
          VALUES('native',${now},'2026-11-27','Long Song','Artist','Album','TR-LONG','native-long-${kind}',${now-600},${now},'apple-library-ios');`);
        const result=await syncLastfm(f.env,{lookbackDays:2,nowMs:Date.now()});
        assert.equal(result.reconciled,1,kind);
        assert.equal(result.inserted,0,kind);
        assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,1);
        assert.deepEqual({...f.db.prepare('SELECT played_at,completed_at,native_started_at,lastfm_uts FROM plays').get()},
          {played_at:now,completed_at:now,native_started_at:now-600,lastfm_uts:lastfmAt});
      } finally { f.db.close(); }
    }
  } finally { globalThis.fetch=originalFetch; }
});

test('durable native Last.fm ownership survives a later cron outside the endpoint window',async()=>{
  const f=sqliteFixture();
  const originalFetch=globalThis.fetch;
  const now=Math.floor(Date.now()/1000);
  const lastfmAt=now-2_446;
  globalThis.fetch=async()=>Response.json({recenttracks:{track:[{
    name:'Artifacts of the Black Rain',artist:{'#text':'In Flames'},
    album:{'#text':'The Jester Race (Black Ash-Inheritance Version)'},date:{uts:String(lastfmAt)},
  }],'@attr':{totalPages:'1'}}});
  try {
    f.db.exec(`INSERT INTO tracks(id,title,artist,album_artist,album,key_title,key_artist,key_album_artist,key_album)
      VALUES('TR03158','Artifacts of the Black Rain','In Flames','In Flames','The Jester Race (Black Ash-Inheritance Version)',
        'artifacts of the black rain','in flames','in flames','the jester race (black ash-inheritance version)');
      INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id,lastfm_uts,native_event_id,completed_at,native_device)
      VALUES('native',${now},'2026-11-27','Artifacts of the Black Rain','In Flames','The Jester Race (Black Ash-Inheritance Version)',
        'TR03158',${lastfmAt},'e5eeec30-4fe5-447e-98d7-72bdf555e51b',${now},'ios');`);
    const first=await syncLastfm(f.env,{lookbackDays:2,nowMs:Date.now()});
    const retry=await syncLastfm(f.env,{lookbackDays:2,nowMs:Date.now()});
    assert.deepEqual([first.inserted,first.deleted,retry.inserted,retry.deleted],[0,0,0,0]);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,1);
    assert.equal(f.db.prepare("SELECT COUNT(*) count FROM plays WHERE source='lastfm'").get().count,0);
  } finally {
    globalThis.fetch=originalFetch;
    f.db.close();
  }
});

test('durable native ownership removes a reinserted fallback and emits its local-sync delete',async()=>{
  const f=sqliteFixture();
  const originalFetch=globalThis.fetch;
  const completedAt=1795781706;
  const lastfmAt=1795779260;
  globalThis.fetch=async()=>Response.json({recenttracks:{track:[{
    name:'Artifacts of the Black Rain',artist:{'#text':'In Flames'},
    album:{'#text':'The Jester Race (Black Ash-Inheritance Version)'},date:{uts:String(lastfmAt)},
  }],'@attr':{totalPages:'1'}}});
  try {
    f.db.exec(`INSERT INTO tracks(id,title,artist,album_artist,album,key_title,key_artist,key_album_artist,key_album)
      VALUES('TR03158','Artifacts of the Black Rain','In Flames','In Flames','The Jester Race (Black Ash-Inheritance Version)',
        'artifacts of the black rain','in flames','in flames','the jester race (black ash-inheritance version)');
      INSERT INTO plays(id,source,played_at,play_date,title,artist,album,track_id,lastfm_uts,native_event_id,completed_at,native_device)
      VALUES(17260,'native',${completedAt},'2026-11-27','Artifacts of the Black Rain','In Flames','The Jester Race (Black Ash-Inheritance Version)',
        'TR03158',${lastfmAt},'e5eeec30-4fe5-447e-98d7-72bdf555e51b',${completedAt},'ios');
      INSERT INTO plays(id,source,played_at,play_date,title,artist,album,track_id,lastfm_uts)
      VALUES(17276,'lastfm',${lastfmAt},'2026-11-27','Artifacts of the Black Rain','In Flames','The Jester Race (Black Ash-Inheritance Version)','TR03158',${lastfmAt});`);
    const before=Number(f.db.prepare('SELECT MAX(seq) seq FROM local_sync_changes').get().seq);
    const result=await syncLastfm(f.env,{lookbackDays:2,nowMs:Date.parse('2026-11-28T05:00:56Z')});
    assert.equal(result.inserted,0);
    assert.equal(result.deleted,1);
    assert.deepEqual(f.db.prepare('SELECT id,source,lastfm_uts FROM plays').all().map(row=>({...row})),[
      {id:17260,source:'native',lastfm_uts:lastfmAt},
    ]);
    assert.deepEqual(f.db.prepare("SELECT entity_key,operation FROM local_sync_changes WHERE seq>? ORDER BY seq").all(before).map(row=>({...row})),[
      {entity_key:'17276',operation:'delete'},
    ]);
    const retry=await syncLastfm(f.env,{lookbackDays:2,nowMs:Date.parse('2026-11-28T05:30:56Z')});
    assert.equal(retry.inserted,0);
    assert.equal(retry.deleted,0);
  } finally {
    globalThis.fetch=originalFetch;
    f.db.close();
  }
});

test('durable timestamp ownership never crosses album editions',async()=>{
  const f=sqliteFixture();
  const originalFetch=globalThis.fetch;
  const now=Math.floor(Date.now()/1000);
  const lastfmAt=now-2_446;
  globalThis.fetch=async()=>Response.json({recenttracks:{track:[{
    name:'Shared Song',artist:{'#text':'Artist'},album:{'#text':'Original'},date:{uts:String(lastfmAt)},
  }],'@attr':{totalPages:'1'}}});
  try {
    f.db.exec(`INSERT INTO tracks(id,title,artist,album,key_title,key_artist,key_album)
      VALUES('TR-REMASTER','Shared Song','Artist','Remaster','shared song','artist','remaster');
      INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id,lastfm_uts,native_event_id,completed_at,native_device)
      VALUES('native',${now},'2026-11-27','Shared Song','Artist','Remaster','TR-REMASTER',${lastfmAt},'edition-owner-01',${now},'ios');`);
    const result=await syncLastfm(f.env,{lookbackDays:2,nowMs:Date.now()});
    assert.equal(result.reconciled,0);
    assert.equal(result.inserted,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,2);
  } finally {
    globalThis.fetch=originalFetch;
    f.db.close();
  }
});

test('Last.fm reconciliation refuses a same-title native row from another album edition',async()=>{
  const f=sqliteFixture();
  const originalFetch=globalThis.fetch;
  const now=Math.floor(Date.now()/1000);
  const startedAt=now-180;
  globalThis.fetch=async()=>Response.json({recenttracks:{track:[{
    name:'Shared Song',artist:{'#text':'Artist'},album:{'#text':'Original'},date:{uts:String(startedAt)},
  }],'@attr':{totalPages:'1'}}});
  try {
    f.db.exec(`INSERT INTO tracks(id,title,artist,album,key_title,key_artist,key_album)
      VALUES('TR-REMASTER','Shared Song','Artist','Remaster','shared song','artist','remaster');
      INSERT INTO plays(source,played_at,play_date,title,artist,album,track_id,native_event_id,native_started_at,completed_at,native_device)
      VALUES('native',${now},'2026-11-27','Shared Song','Artist','Remaster','TR-REMASTER','edition-native-01',${startedAt},${now},'ios');`);
    const result=await syncLastfm(f.env,{lookbackDays:2,nowMs:Date.now()});
    assert.equal(result.reconciled,0);
    assert.equal(result.inserted,1);
    assert.equal(f.db.prepare('SELECT COUNT(*) count FROM plays').get().count,2);
  } finally {
    globalThis.fetch=originalFetch;
    f.db.close();
  }
});

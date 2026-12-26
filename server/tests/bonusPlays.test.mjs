import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const built = await build({stdin:{contents:`export * from './src/bonusPlays'; export * from './src/localSync'; export * from './src/charts'; export * from './src/alltime'; export * from './src/artistRank'; export * from './src/albumRank'; export * from './src/periodRank'; export * from './src/periodHistory'; export * from './src/overview'; export * from './src/newAdditions'; export * from './src/history';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'esm'});
const app = await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

function fixture(maxMigration=9999){
  const db=new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for(const file of fs.readdirSync('migrations').filter(x=>x.endsWith('.sql')&&Number(x.slice(0,4))<=maxMigration).sort())db.exec(fs.readFileSync('migrations/'+file,'utf8'));
  const prepare=sql=>{
    const execute=values=>({
      async all(){return {results:db.prepare(sql).all(...values)}},
      async first(){return db.prepare(sql).get(...values)??null},
      async run(){if(/^\s*(SELECT|WITH|PRAGMA)\b/i.test(sql))return {success:true,results:db.prepare(sql).all(...values),meta:{changes:0}};const value=db.prepare(sql).run(...values);return {success:true,meta:{changes:value.changes}}},
    });
    return {...execute([]),bind(...values){return execute(values)}};
  };
  const DB={prepare,async batch(statements){db.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.run());db.exec('COMMIT');return out}catch(error){db.exec('ROLLBACK');throw error}}};
  return {db,env:{DB,LASTFM_FROM:'2024-12-02'}};
}

test('inactivity toggle preserves history, excludes deduction and restores it idempotently',async()=>{
  const {db,env}=fixture();try{
    db.exec("INSERT INTO tracks(id,title,artist,duration_s,date_added,plays_to_12_2024) VALUES('DECAY','Inactive','Band',240,'2020-01-01',95)");
    const before=await app.bonusTrackProjection(env,'DECAY');
    assert.equal((await app.bonusSettings(env)).inactivity,true);
    const command={commandId:'inactivity-toggle-test-0001',ruleType:'inactivity',enabled:false};
    assert.equal((await app.saveBonusSettings(env,command)).ok,true);
    assert.equal((await app.saveBonusSettings(env,command)).replayed,true);
    const off=await app.bonusTrackProjection(env,'DECAY');
    assert.equal(off.inactivityPlays,0);assert.equal(off.inactivityDurationMs,0);
    assert.equal(off.deductionEvents.length,before.deductionEvents.length);
    assert.equal(off.rawPlays,before.rawPlays);
    assert.equal((await app.bonusSettings(env)).inactivity,false);
    await app.saveBonusSettings(env,{...command,commandId:'inactivity-toggle-test-0002',enabled:true});
    assert.equal((await app.bonusTrackProjection(env,'DECAY')).inactivityPlays,before.inactivityPlays);
    assert.ok(db.prepare("SELECT 1 FROM local_sync_changes WHERE entity='settings' AND entity_key='inactivity_enabled_v1'").get());
  }finally{db.close();}
});
test('inactivity revoke is idempotent, synced across devices, and leaves raw plays untouched',async()=>{
  const {db,env}=fixture();
  try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,date_added,plays_to_12_2024) VALUES('DECAY','Inactive','Band',240,'2020-01-01',95)`);
    const before=await app.bonusTrackProjection(env,'DECAY');
    assert.ok(before.deductionEvents.length>=1);
    const event=before.deductionEvents.at(-1),commandId='test:inactivity-revoke:0001';
    const first=await app.revokeBonusEvent(env,event.eventId,'manual_revoke',{commandId});
    assert.equal(first.ok,true);
    const replay=await app.revokeBonusEvent(env,event.eventId,'manual_revoke',{commandId});
    assert.equal(replay.replayed,true);
    const after=await app.bonusTrackProjection(env,'DECAY');
    assert.equal(after.rawPlays,before.rawPlays);
    assert.equal(after.inactivityPlays,before.inactivityPlays-0.5);
    assert.ok(after.deductionEvents.find(e=>e.eventId===event.eventId).revokedAt);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n,0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM settings WHERE key=?").get(event.eventId).n,1);
    assert.ok(db.prepare("SELECT 1 FROM local_sync_changes WHERE entity='settings' AND entity_key=?").get(event.eventId));
  }finally{db.close();}
});

function play(db,{id,track='T1',at,reason=null,intent=null,pos=null,event=`native:${id}`}={}){
  const day=new Date((at+7*3600)*1000).toISOString().slice(0,10);
  db.prepare(`INSERT INTO plays(id,source,played_at,play_date,title,artist,track_id,native_event_id,completed_at,start_reason,start_intent_id,source_position)
    VALUES(?, 'native', ?, ?, 'Song','Artist', ?, ?, ?, ?, ?, ?)`).run(id,at,day,track,event,at,reason,intent,pos);
}
function enable(db,rule,at=1){
  db.prepare('UPDATE bonus_rule_settings SET enabled=1 WHERE rule_type=?').run(rule);
  db.prepare('INSERT INTO bonus_rule_epochs(epoch_id,rule_type,enabled_from,config_json,config_version) VALUES(?,?,?,?,1)').run(`${rule}:e1`,rule,at,'{}');
}

test('fixed milli awards use factual start evidence and disabled rules stay audit-only',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,date_added) VALUES('T1','Song','Artist',200,'2026-01-01');`);
    enable(db,'intentional_start');
    play(db,{id:1,at:1795700000,reason:'selected_play',intent:'tap:1',pos:0});
    play(db,{id:2,at:1795700300,reason:'queue_tail',intent:'tap:1',pos:1});
    assert.deepEqual(await app.evaluateBonusForPlayIds(env,[1,2]),{evaluated:2,awarded:1});
    const award=db.prepare('SELECT bonus_milli_plays,bonus_duration_ms FROM bonus_events').get();
    assert.deepEqual({...award},{bonus_milli_plays:500,bonus_duration_ms:100000});
    let projection=await app.bonusTrackProjection(env,'T1');
    assert.equal(projection.rawMilliPlays,2000);assert.equal(projection.bonusMilliPlays,500);assert.equal(projection.effectiveMilliPlays,2500);
    db.exec("UPDATE bonus_rule_settings SET enabled=0 WHERE rule_type='intentional_start'");
    projection=await app.bonusTrackProjection(env,'T1');
    assert.equal(projection.rawMilliPlays,2000);assert.equal(projection.bonusMilliPlays,500);assert.equal(projection.effectiveMilliPlays,2000);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM bonus_events').get().n,1,'audit row stays');
  }finally{db.close()}
});

test('period checkpoints expose cumulative bonus metrics and song audit keeps revoked stable events',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,album_artist,duration_s,date_added,no_rating) VALUES('T1','Song','Artist','Artist',200,'2026-01-01',0)`);
    enable(db,'intentional_start');
    const first=Math.floor(Date.parse('2026-11-01T01:00:00Z')/1000),second=Math.floor(Date.parse('2026-11-02T01:00:00Z')/1000);
    play(db,{id:1,at:first,reason:'selected_play',intent:'tap:1',pos:0});
    play(db,{id:2,at:second});
    await app.evaluateBonusForPlayIds(env,[1,2]);
    const history=await app.periodRankHistory(env,'2026-11','2026-11-02','songs','plays',25);
    const row=history.rows.find(value=>value.id==='T1');
    assert.deepEqual(row.checkpoints.map(point=>point&&[point.date,point.rawPlays,point.bonusPlays,point.effectivePlays]),[
      ['2026-11-01',1,0.5,1.5],['2026-11-02',2,0.5,2.5],
    ]);
    const eventId=db.prepare('SELECT event_id FROM bonus_events').get().event_id;
    await app.revokeBonusEvent(env,eventId,'user');
    const detail=await app.bonusTrackProjection(env,'T1');
    assert.equal(detail.events.length,1);
    assert.equal(detail.events[0].eventId,eventId);
    assert.equal(detail.events[0].bonusMilliPlays,500);
    assert.equal(detail.events[0].bonusDurationMs,100000);
    assert.ok(detail.events[0].awardCompletedAt);
    assert.ok(detail.events[0].revokedAt);
  }finally{db.close()}
});

test('bounded bonus audit rows do not truncate period track totals',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,album,duration_s) VALUES('T1','Song','Artist','Album',200);
      UPDATE bonus_rule_settings SET enabled=1 WHERE rule_type='intentional_start';
      INSERT INTO bonus_rule_epochs(epoch_id,rule_type,enabled_from,config_json,config_version)
      VALUES('intentional:e1','intentional_start',1,'{}',1)`);
    const insert=db.prepare(`INSERT INTO bonus_events(event_id,rule_type,epoch_id,award_key,track_id,award_completed_at,award_local_date,bonus_milli_plays,bonus_duration_ms,evidence_json)
      VALUES(?,'intentional_start','intentional:e1',?,'T1',?,'2026-11-28',500,100000,'{}')`);
    for(let index=0;index<501;index++)insert.run(`bonus:${index}`,`play:${index}`,1795840000+index);
    const result=await app.bonusEvents(env,new URL('https://example.test/bonus/events?from=2026-11-01&to=2026-11-30&limit=100'));
    assert.equal(result.rows.length,100,'audit list remains bounded');
    assert.equal(result.trackTotals.length,1);
    assert.equal(result.trackTotals[0].bonusPlays,250.5);
    assert.equal(result.trackTotals[0].effectivePlays,250.5);
    assert.equal(result.trackTotals[0].bonusDurationMs,50_100_000);
    assert.equal(result.trackTotals[0].effectiveDurationMs,50_100_000);
  }finally{db.close()}
});

test('consecutive and mutually exclusive VN-day streak rules award integer snapshots',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,date_added) VALUES('T1','Song','Artist',100,'2026-01-01'),('NEW','New','Artist',50,'2026-11-20');`);
    for(const rule of ['consecutive_replay','daily_loyalty','discovery_streak'])enable(db,rule);
    const day=1796035000;
    play(db,{id:1,at:day});play(db,{id:2,at:day+200});play(db,{id:3,at:day+86400, event:'native:3'});
    play(db,{id:4,track:'NEW',at:day,event:'native:4'});play(db,{id:5,track:'NEW',at:day+86400,event:'native:5'});
    await app.evaluateBonusForPlayIds(env,[1,2,3,4,5]);
    const rows=db.prepare('SELECT rule_type,bonus_milli_plays,bonus_duration_ms FROM bonus_events ORDER BY rule_type,event_id').all();
    assert.equal(rows.some(x=>x.rule_type==='consecutive_replay'&&x.bonus_milli_plays===300),true);
    assert.equal(rows.some(x=>x.rule_type==='daily_loyalty'&&x.bonus_milli_plays===100),true);
    assert.equal(rows.some(x=>x.rule_type==='discovery_streak'&&x.bonus_milli_plays===200),true);
    assert.equal(rows.some(x=>x.rule_type==='daily_loyalty'&&x.bonus_duration_ms===5000),false,'new track never gets loyalty');
  }finally{db.close()}
});

test('consecutive replay awards zero, then 0.3x, 0.2x and 0.1x for later repeats',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s) VALUES('T1','Song','Artist',100)`);enable(db,'consecutive_replay');
    const start=1796035000;
    for(let id=1;id<=4;id++)play(db,{id,at:start+(id-1)*120});
    await app.evaluateBonusForPlayIds(env,[1,2,3,4]);
    const rows=db.prepare("SELECT award_key,bonus_milli_plays,bonus_duration_ms,evidence_json FROM bonus_events WHERE rule_type='consecutive_replay' ORDER BY award_completed_at").all();
    assert.deepEqual(rows.map(row=>[row.award_key,row.bonus_milli_plays,row.bonus_duration_ms]),[
      ['play:2',300,30000],['play:3',200,20000],['play:4',100,10000],
    ]);
  }finally{db.close()}
});

test('revoked/deleted trigger tombstone prevents deterministic regeneration',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s) VALUES('T1','Song','Artist',120)`);enable(db,'intentional_start');
    play(db,{id:1,at:1795700000,reason:'selected_play',intent:'tap',pos:0});
    await app.evaluateBonusForPlayIds(env,[1]);
    const id=db.prepare('SELECT event_id FROM bonus_events').get().event_id;
    await app.revokeBonusEvent(env,id,'user');
    await app.evaluateBonusForPlayIds(env,[1]);
    assert.equal(db.prepare('SELECT revoked_at IS NOT NULL yes FROM bonus_events').get().yes,1);
    db.prepare('DELETE FROM plays WHERE id=1').run();
    assert.equal(db.prepare('SELECT COUNT(*) n FROM bonus_award_tombstones WHERE event_id=?').get(id).n,1);
  }finally{db.close()}
});

test('local-sync defaults to schema1 and schema2 adds bonus rows without cursor stalls',async()=>{
  const {db,env}=fixture();try{
    const u=q=>new URL('https://example.test/local-sync/'+q);
    const v1=await app.localSyncManifest(env,u('manifest'));
    const v2=await app.localSyncManifest(env,u('manifest?schema=2'));
    assert.equal(v1.schemaVersion,1);assert.equal(v1.tables.some(x=>x.entity==='bonus_events'),false);
    assert.equal(v2.schemaVersion,2);assert.equal(v2.tables.find(x=>x.entity==='bonus_rule_settings').rows,5);
    const snap=await app.localSyncSnapshot(env,u('snapshot?schema=2&table=bonus_rule_settings'));
    assert.equal(snap.rows.length,5);
  }finally{db.close()}
});

test('settings commands are idempotent across devices and never backfill disabled intervals',async()=>{
  const {db,env}=fixture();try{
    const command={commandId:'bonus-setting-device-a-0001',ruleType:'intentional_start',enabled:true};
    const first=await app.saveBonusSettings(env,command);
    const replay=await app.saveBonusSettings(env,command);
    assert.equal(first.ok,true);assert.equal(replay.replayed,true);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM bonus_rule_epochs WHERE rule_type='intentional_start'").get().n,1);
    const conflict=await app.saveBonusSettings(env,{...command,enabled:false});
    assert.equal(conflict.error,'command_conflict');
  }finally{db.close()}
});

test('late insertion recomputes the following adjacency award without regenerating tombstones',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s) VALUES('T1','One','Artist',100),('T2','Two','Artist',100)`);enable(db,'consecutive_replay');
    play(db,{id:1,at:1796035000});play(db,{id:2,at:1796035200,event:'native:2'});
    await app.evaluateBonusForPlayIds(env,[1,2]);
    assert.equal(db.prepare("SELECT bonus_milli_plays FROM bonus_events WHERE rule_type='consecutive_replay' AND award_key='play:2'").get().bonus_milli_plays,300);
    play(db,{id:3,track:'T2',at:1796035100,event:'native:3'});
    await app.evaluateBonusForPlayIds(env,[3]);
    assert.equal(db.prepare("SELECT revoked_at IS NOT NULL yes FROM bonus_events WHERE rule_type='consecutive_replay' AND award_key='play:2'").get().yes,1);
    db.prepare('DELETE FROM plays WHERE id=3').run();
    await app.evaluateBonusForPlayIds(env,[1]);
    assert.equal(db.prepare("SELECT revoked_at IS NULL yes FROM bonus_events WHERE rule_type='consecutive_replay' AND award_key='play:2'").get().yes,1);
  }finally{db.close()}
});

test('rank and overview routes keep legacy plays raw while exposing effective bonus projections',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,album_artist,album,album_id,duration_s,date_added,plays_to_12_2024)
      VALUES('T1','Song','Artist','Artist','Album','A1',3600,'2026-01-01',3)`);
    enable(db,'intentional_start');
    play(db,{id:1,at:1795700000,reason:'selected_play',intent:'tap',pos:0});
    await app.evaluateBonusForPlayIds(env,[1]);
    const check=(row,raw,effective)=>{
      assert.equal(row.plays,raw,'legacy plays stays raw');
      assert.equal(row.rawPlays,raw);assert.equal(row.bonusPlays,.5);assert.equal(row.effectivePlays,effective);
      assert.equal(row.effectiveDurationMs,row.rawDurationMs+row.bonusDurationMs);
    };
    check((await app.songChart(env,'7d','2026-11-27',10))[0],1,1.5);
    check((await app.allTimeChart(env,'at','2026-11-27',10))[0],4,4.5);
    check((await app.periodSongRank(env,'week','2026-11-23','2026-11-29',10))[0],1,1.5);
    check((await app.artistChart(env,'at','2026-11-27','2026-11-27',10))[0],4,4.5);
    check((await app.artistChart(env,'month','2026-11-30','2026-11-01',10))[0],1,1.5);
    check((await app.albumChart(env,'2026-11-27',10))[0],4,4.5);
    const monthCheckpoint=(await app.periodRankHistory(env,'2026-11','2026-11-27','artists','plays',10)).rows[0].checkpoints.at(-1);
    check(monthCheckpoint,1,1.5);
    const yearCheckpoint=(await app.periodRankHistory(env,'2026','2026-11-27','songs','plays',10)).rows[0].checkpoints.at(-1);
    check(yearCheckpoint,1,1.5);
    const overview=await app.overview(env,'2026','2026-11-27',10);
    check(overview.totals,1,1.5);
    check(overview.songs[0],1,1.5);
    check(overview.artists[0],1,1.5);
    check(overview.albums[0],1,1.5);
    check(overview.monthArtists[0],1,1.5);
    assert.equal(overview.artists[0].spark.at(-1),1.5,'artist overview spark uses effective duration');
    const additions=await app.newAdditions(env,'2026','2026-11-27',10);
    check(additions.songs[0],1,1.5);
    check(additions.artists[0],1,1.5);
    db.exec("UPDATE bonus_rule_settings SET enabled=0 WHERE rule_type='intentional_start'");
    const disabled=(await app.songChart(env,'7d','2026-11-27',10))[0];
    assert.equal(disabled.plays,1);assert.equal(disabled.bonusPlays,.5,'audit bonus stays visible');assert.equal(disabled.effectivePlays,1);
    assert.equal(disabled.bonusDurationMs,1_800_000,'award-time duration snapshot stays visible');
    assert.equal(disabled.effectiveDurationMs,disabled.rawDurationMs,'disabled bonus is excluded from effective duration');
  }finally{db.close()}
});

test('fractional bonus rolls up and reorders song album and artist rankings while raw stays auditable',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,album_artist,album,album_id,duration_s,date_added,plays_to_12_2024)
      VALUES('T1','Bonus song','Bonus Artist','Bonus Artist','Bonus Album','A1',1000,'2026-01-01',10),
            ('T2','Raw song','Raw Artist','Raw Artist','Raw Album','A2',1000,'2026-01-01',10)`);
    enable(db,'intentional_start');
    play(db,{id:1,track:'T1',at:1795700000,reason:'selected_play',intent:'tap',pos:0,event:'native:bonus'});
    play(db,{id:2,track:'T2',at:1795700100,event:'native:raw'});
    await app.evaluateBonusForPlayIds(env,[1,2]);
    const song=(await app.songChart(env,'7d','2026-11-27',10))[0];
    const album=(await app.albumChart(env,'2026-11-27',10))[0];
    const artist=(await app.artistChart(env,'month','2026-11-30','2026-11-01',10))[0];
    for(const row of [song,artist]){
      assert.equal(row.plays,1,'legacy aggregate remains raw');
      assert.equal(row.rawPlays,1);assert.equal(row.bonusPlays,.5);assert.equal(row.effectivePlays,1.5);
      assert.equal(row.effectiveDurationMs,row.rawDurationMs+row.bonusDurationMs);
    }
    assert.equal(album.plays,11);assert.equal(album.rawPlays,11);assert.equal(album.bonusPlays,.5);assert.equal(album.effectivePlays,11.5);
    assert.equal(album.effectiveDurationMs,album.rawDurationMs+album.bonusDurationMs);
    assert.equal(song.track_id,'T1');assert.equal(album.album,'Bonus Album');assert.equal(artist.artist,'Bonus Artist');
  }finally{db.close()}
});

test('VN day age boundary is discovery at 29 days and loyalty at 30 without overlap',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,date_added) VALUES('T1','Song','Artist',100,'2026-10-29')`);
    enable(db,'daily_loyalty');enable(db,'discovery_streak');
    const at=(day)=>Math.floor(Date.parse(`${day}T12:00:00+07:00`)/1000);
    play(db,{id:1,at:at('2026-11-25')});play(db,{id:2,at:at('2026-11-26'),event:'native:2'});
    play(db,{id:3,at:at('2026-11-27'),event:'native:3'});play(db,{id:4,at:at('2026-11-28'),event:'native:4'});
    await app.evaluateBonusForPlayIds(env,[1,2,3,4]);
    const rows=db.prepare(`SELECT rule_type,award_local_date FROM bonus_events
      WHERE award_local_date IN ('2026-11-27','2026-11-28') AND revoked_at IS NULL ORDER BY award_local_date`).all();
    assert.deepEqual(rows.map(x=>[x.rule_type,x.award_local_date]),[
      ['discovery_streak','2026-11-27'],['daily_loyalty','2026-11-28']]);
  }finally{db.close()}
});

test('duplicate native callbacks and Last.fm-to-native promotion retain one stable award',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s) VALUES('T1','Song','Artist',120)`);enable(db,'intentional_start');
    play(db,{id:1,at:1795700000,reason:'selected_play',intent:'tap',pos:0,event:'lastfm:1'});
    db.prepare("UPDATE plays SET source='lastfm',native_event_id=NULL,lastfm_uts=1795700000").run();
    await app.evaluateBonusForPlayIds(env,[1]);
    const before=db.prepare('SELECT event_id FROM bonus_events').get().event_id;
    db.prepare("UPDATE plays SET source='native',native_event_id='native:promoted' WHERE id=1").run();
    await app.evaluateBonusForNativeEventIds(env,['native:promoted','native:promoted']);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM bonus_events').get().n,1);
    assert.equal(db.prepare('SELECT event_id FROM bonus_events').get().event_id,before);
  }finally{db.close()}
});

test('award, revoke, delete and rule toggle invalidate bonus-dependent caches',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s) VALUES('T1','Song','Artist',120)`);enable(db,'intentional_start');
    const revision=(domain,period='*')=>Number(db.prepare('SELECT revision FROM cache_revisions WHERE domain=? AND period=?').get(domain,period)?.revision??0);
    const start=revision('bonus');play(db,{id:1,at:1795700000,reason:'selected_play',intent:'tap',pos:0});
    await app.evaluateBonusForPlayIds(env,[1]);assert.ok(revision('bonus')>start);assert.ok(revision('bonus-month','2026-11')>0);
    const event=db.prepare('SELECT event_id FROM bonus_events').get().event_id,beforeRevoke=revision('bonus');
    await app.revokeBonusEvent(env,event,'user');assert.ok(revision('bonus')>beforeRevoke);
    const beforeRule=revision('bonus-rules');await app.saveBonusSettings(env,{commandId:'bonus-setting-toggle-0001',ruleType:'intentional_start',enabled:false});
    assert.ok(revision('bonus-rules')>beforeRule);
    const beforeDelete=revision('bonus');db.prepare('DELETE FROM bonus_event_triggers WHERE bonus_event_id=?').run(event);db.prepare('DELETE FROM bonus_events WHERE event_id=?').run(event);assert.ok(revision('bonus')>beforeDelete);
  }finally{db.close()}
});

test('song history recomputes bonus months instead of trusting a stale rank snapshot',async()=>{
  const {db,env}=fixture();try{
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,date_added,plays_to_12_2024) VALUES('T1','Song','Artist',120,'2025-01-01',3)`);
    enable(db,'intentional_start');play(db,{id:1,at:1795700000,reason:'selected_play',intent:'tap',pos:0});await app.evaluateBonusForPlayIds(env,[1]);
    db.exec(`INSERT INTO rank_snapshots(kind,period,rank,entity_id,label,source) VALUES('song','T11/26',99,'T1','Song','fixture')`);
    const result=await app.scopedSongHistory(env,['T1'],12,'2026-12-01');
    assert.equal(result.rows[0].history.find(point=>point.period==='T11/26')?.rank,1);
  }finally{db.close()}
});

test('default and scoped history keep production-sized track sets within the D1 100-bind limit',async()=>{
  const {db,env}=fixture();try{
    const values=[];
    for(let i=1;i<=120;i++)values.push(`('T${String(i).padStart(3,'0')}','Song ${i}','Artist',120,${220-i})`);
    db.exec(`INSERT INTO tracks(id,title,artist,duration_s,plays_to_12_2024) VALUES ${values.join(',')}`);
    const strictDB={...env.DB,prepare(sql){
      const statement=env.DB.prepare(sql);
      return {...statement,bind(...args){assert.ok(args.length<=100,`D1 bind limit exceeded: ${args.length}`);return statement.bind(...args)}};
    }};
    const result=await app.songHistory({...env,DB:strictDB},'2026-11-28',100,3);
    assert.equal(result.rows.length,100);
    const scoped=await app.scopedSongHistory({...env,DB:strictDB},values.map((_,i)=>`T${String(i+1).padStart(3,'0')}`),3,'2026-11-28');
    assert.equal(scoped.rows.length,80,'scoped history preserves its documented bounded visible set');
  }finally{db.close()}
});

test('daily replay rewards separated repeats once and never overlaps consecutive replay',async()=>{
 const {db,env}=fixture();try{
  db.exec("INSERT INTO tracks(id,title,artist,duration_s) VALUES('T1','A','Artist',200),('T2','B','Artist',200)");
  enable(db,'daily_replay');enable(db,'consecutive_replay');
  const at=Date.parse('2026-12-05T10:00:00+07:00')/1000;
  for(const [i,track] of ['T1','T2','T1','T1','T2','T1'].entries())play(db,{id:i+1,track,at:at+i*240});
  await app.evaluateBonusForPlayIds(env,[1,2,3,4,5,6]);
  const awards=db.prepare("SELECT award_key,bonus_milli_plays,bonus_duration_ms FROM bonus_events WHERE rule_type='daily_replay' ORDER BY award_key").all();
  assert.deepEqual(awards.map(x=>({...x})),[3,5,6].map(i=>({award_key:'play:'+i,bonus_milli_plays:100,bonus_duration_ms:20000})));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM bonus_events WHERE rule_type='consecutive_replay'").get().n,1);
  await app.evaluateBonusForPlayIds(env,[1,2,3,4,5,6]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bonus_events').get().n,4);
 }finally{db.close()}
});
test('daily replay uses completion day in Vietnam and handles late intervening plays',async()=>{
 const {db,env}=fixture();try{
  db.exec("INSERT INTO tracks(id,title,artist,duration_s) VALUES('T1','A','Artist',200),('T2','B','Artist',200)");enable(db,'daily_replay');
  const midnight=Date.parse('2026-12-06T00:00:00+07:00')/1000;
  play(db,{id:1,at:midnight-300});play(db,{id:2,track:'T2',at:midnight-100});play(db,{id:3,at:midnight+200});
  await app.evaluateBonusForPlayIds(env,[1,2,3]);assert.equal(db.prepare('SELECT COUNT(*) n FROM bonus_events').get().n,0);
  play(db,{id:5,at:midnight+800});await app.evaluateBonusForPlayIds(env,[5]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bonus_events').get().n,0);
  play(db,{id:4,track:'T2',at:midnight+500});await app.evaluateBonusForPlayIds(env,[4]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM bonus_events WHERE award_key='play:5' AND revoked_at IS NULL").get().n,1);
 }finally{db.close()}
});
test('registry migration preserves existing enabled epochs and awards with foreign keys on',async()=>{
 const {db,env}=fixture(45);try{
  db.exec("INSERT INTO tracks(id,title,artist,duration_s) VALUES('T1','A','Artist',200)");enable(db,'intentional_start');
  play(db,{id:1,at:1795700000,reason:'selected_play',intent:'tap:1'});await app.evaluateBonusForPlayIds(env,[1]);
  const before=db.prepare('SELECT * FROM bonus_events').all();
  db.exec('BEGIN');db.exec(fs.readFileSync('migrations/0046_daily_replay_bonus.sql','utf8'));db.exec('COMMIT');
  assert.deepEqual(db.prepare('SELECT * FROM bonus_events').all(),before);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bonus_rule_epochs').get().n,1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(db.prepare("SELECT enabled FROM bonus_rule_settings WHERE rule_type='daily_replay'").get().enabled,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM effective_plays').get().n,2);
 }finally{db.close()}
});

test('track breakdown does not count pre-import history twice with Apple baseline',async()=>{
 const {db,env}=fixture();
 db.exec("INSERT INTO tracks(id,title,artist,duration_s,plays_to_12_2024) VALUES('T1','Song','Artist',528,58)");
 for(let i=0;i<4;i++)play(db,{id:i+1,at:Date.parse('2024-11-01T00:00:00Z')/1000+i});
 for(let i=0;i<4;i++)play(db,{id:i+5,at:Date.parse('2025-01-01T00:00:00Z')/1000+i});
 const result=await app.bonusTrackProjection(env,'T1');
 assert.equal(result.rawPlays,62);assert.equal(result.effectivePlays*.75,46.5);
 assert.equal(result.rawDurationMs,62*528000);
 assert.equal(db.prepare('SELECT count(*) n FROM plays').get().n,8);
 db.close();
});

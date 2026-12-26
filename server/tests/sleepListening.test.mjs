import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const b=await build({stdin:{contents:`export * from './src/nativePlays';export * from './src/alltime';export * from './src/bonusPlays';export * from './src/sleepListening';export * from './src/playReconciliation';export * from '../shared/sleep-listening';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'esm'});
const app=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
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

const now=Math.floor(Date.now()/1000)-100;
const day=new Date((now+7*3600)*1000).toISOString().slice(0,10);
const context={sessionId:'sleep:12345678-abcd',queueCount:3,activatedAt:now-1000};
function track(f){f.env.LASTFM_FROM='2024-12-02';f.db.exec(`INSERT INTO tracks(id,title,artist,album,duration_s,plays_to_12_2024) VALUES('T','Song','Artist','Album',240,10)`);}
const event=(id='sleep-native-0001',extra={})=>({eventId:id,trackId:'T',title:'Song',artist:'Artist',album:'Album',startedAt:now-240,completedAt:now,duration:240,device:'ios',sleepContext:context,...extra});
const ledger=f=>f.db.prepare("SELECT value FROM settings WHERE key LIKE 'sleep-play:v1:%'").all().map(r=>JSON.parse(r.value));
test('rounding, minimum and invalid queue counts',()=>{
 for(const [n,w] of [[1,1000],[2,500],[3,300],[4,300],[6,200],[7,100],[10,100],[11,100],[10000,100]])assert.equal(app.sleepCreditMilli(n),w);
 for(const n of [0,-1,1.5,NaN])assert.throws(()=>app.sleepCreditMilli(n));
 assert.equal(app.normalizeSleepContext({...context,queueCount:0}),null);
});
test('raw +1, ranking +0.3, retry and missing metadata do not duplicate or erase deduction',async()=>{
 const f=fixture();try{track(f);
 await app.importNativePlays(f.env,{events:[event()]});
 await app.importNativePlays(f.env,{events:[event()]});
 await app.importNativePlays(f.env,{events:[event(undefined,{sleepContext:undefined})]});
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);assert.equal(ledger(f).length,1);
 const row=await f.env.DB.prepare(app.allTimeSql('at')).bind(day,'2024-12-02').first();
 assert.equal(row.plays,11);assert.equal(row.rankingPlays,10.3);assert.equal(row.sleepPlays,.7);
 const detail=await app.bonusTrackProjection(f.env,'T');assert.equal(detail.sleepPlays,.7);assert.equal(detail.sleepEvents[0].queueCount,3);
 }finally{f.db.close();}
});
test('AP-first and native-first reconcile into one sleep-adjusted play',async()=>{
 for(const apFirst of [true,false]){const f=fixture();try{track(f);
 const ap=event('apple-music:test-sleep-001',{sleepContext:undefined,device:'mac'});
 for(const e of apFirst?[ap,event()]:[event(),ap])await app.importNativePlays(f.env,{events:[e]});
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);assert.equal(ledger(f).length,1);assert.equal(ledger(f)[0].creditMilli,300);
 }finally{f.db.close();}}
});
test('Mac observed completion preserves context; AP-only claims cannot acquire sleep metadata',async()=>{
 const f=fixture();try{track(f);
 await app.importNativePlays(f.env,{events:[event('native-library:macos13-abcdef123456:'+now*1000,{device:'mac'})]});assert.equal(ledger(f).length,1);
 await app.importNativePlays(f.env,{events:[event('apple-music:test-later-001',{startedAt:now+60,completedAt:now+300})]});assert.equal(ledger(f).length,1);
 }finally{f.db.close();}
});
test('delete removes adjustment before SQLite reuses a play id',async()=>{
 const f=fixture();try{track(f);await app.importNativePlays(f.env,{events:[event()]});f.db.exec('DELETE FROM plays');assert.equal(ledger(f).length,0);
 await app.importNativePlays(f.env,{events:[event('ordinary-later-001',{sleepContext:undefined})]});assert.equal(ledger(f).length,0);
 }finally{f.db.close();}
});
test('different queue snapshot on retry cannot rewrite historical sleep credit',async()=>{
 const f=fixture();try{track(f);await app.importNativePlays(f.env,{events:[event()]});
 await app.importNativePlays(f.env,{events:[event(undefined,{sleepContext:{...context,queueCount:10}})]});assert.equal(ledger(f)[0].creditMilli,300);
 }finally{f.db.close();}
});
test('two real completions receive separate deductions; same-batch AP dedupe retains sleep context',async()=>{
 const f=fixture();try{track(f);
 const ap=event('apple-music:sleep-batch-001',{device:'mac',sleepContext:undefined});
 await app.importNativePlays(f.env,{events:[ap,event()]});
 await app.importNativePlays(f.env,{events:[event('sleep-native-repeat-002',{startedAt:now+1,completedAt:now+241})]});
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM plays').get().n,2);assert.equal(ledger(f).length,2);
 const row=await f.env.DB.prepare(app.allTimeSql('at')).bind(day,'2024-12-02').first();
 assert.ok(Math.abs(row.rankingPlays-10.6)<1e-9);assert.equal(row.plays,12);
 }finally{f.db.close();}
});
test('sleep completion cannot stack bonus; late sleep metadata withdraws an earlier award',async()=>{
 const f=fixture();try{track(f);
 f.db.exec(`UPDATE bonus_rule_settings SET enabled=1 WHERE rule_type='intentional_start';
 INSERT INTO bonus_rule_epochs(epoch_id,rule_type,enabled_from,config_json,config_version) VALUES('intentional_start:e1','intentional_start',1,'{}',1)`);
 const normal=event('selected-sleep-001',{sleepContext:undefined,startReason:'selected_play',startIntentId:'intent:sleep-001',sourcePosition:0});
 await app.importNativePlays(f.env,{events:[normal]});
 const id=f.db.prepare('SELECT id FROM plays').get().id;
 await app.evaluateBonusForPlayIds(f.env,[id]);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM bonus_events WHERE revoked_at IS NULL').get().n,1);
 await app.importNativePlays(f.env,{events:[{...normal,sleepContext:context}]});await app.evaluateBonusForPlayIds(f.env,[id]);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM bonus_events WHERE revoked_at IS NULL').get().n,0);
 assert.equal((await app.bonusTrackProjection(f.env,'T')).sleepPlays,.7);
 }finally{f.db.close();}
});
test('manual reconciliation moves sleep annotation before deleting the donor play',async()=>{
 const f=fixture();try{track(f);
 await app.importNativePlays(f.env,{events:[event('manual-native-001',{sleepContext:undefined})]});
 const keep=f.db.prepare('SELECT id FROM plays').get().id;
 // Separate Last.fm evidence intentionally outside the automatic matching window.
 f.db.prepare("INSERT INTO plays(source,title,artist,track_id,played_at,play_date,lastfm_uts) VALUES('lastfm','Song','Artist','T',?,?,?)").run(now-400,day,now-400);
 const donor=f.db.prepare("SELECT id FROM plays WHERE source='lastfm'").get().id;
 await app.attachSleepPlay(f.env,donor,context,'old-native-evidence');
 await app.reconcilePlays(f.env,{action:'merge',playIds:[keep,donor],commandId:'sleep-manual-merge-001'});
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 assert.equal(ledger(f).length,1);assert.ok(f.db.prepare('SELECT value FROM settings WHERE key=?').get('sleep-play:v1:'+keep));
 }finally{f.db.close();}
});
test('sleep setting toggles deductions without erasing audit; revoke remains revoked after re-enable and retry',async()=>{
 const f=fixture();try{track(f);await app.importNativePlays(f.env,{events:[event()]});
 const rank=async()=>(await f.env.DB.prepare(app.allTimeSql('at')).bind(day,'2024-12-02').first()).rankingPlays;
 assert.equal((await app.bonusSettings(f.env)).sleep,true);
 await app.saveBonusSettings(f.env,{ruleType:'sleep',enabled:false,commandId:'sleep-setting-off-001'});
 assert.equal((await app.bonusSettings(f.env)).sleep,false);assert.equal(await rank(),11);
 const off=await app.bonusTrackProjection(f.env,'T');assert.equal(off.sleepPlays,0);assert.equal(off.sleepEvents.length,1);assert.equal(off.sleepEvents[0].deductionMilliPlays,700);
 await app.saveBonusSettings(f.env,{ruleType:'sleep',enabled:true,commandId:'sleep-setting-on-0001'});assert.equal(await rank(),10.3);
 const id=off.sleepEvents[0].eventId;
 const revoke={commandId:'sleep-revoke-test-001'};
 assert.equal((await app.revokeBonusEvent(f.env,id,'manual_revoke',revoke)).ok,true);
 const first=(await app.bonusTrackProjection(f.env,'T')).sleepEvents[0];assert.ok(first.revokedAt);
 assert.equal((await app.revokeBonusEvent(f.env,id,'manual_revoke',revoke)).replayed,true);
 await app.importNativePlays(f.env,{events:[event()]});
 await app.saveBonusSettings(f.env,{ruleType:'sleep',enabled:false});await app.saveBonusSettings(f.env,{ruleType:'sleep',enabled:true});
 assert.equal(await rank(),11);const after=await app.bonusTrackProjection(f.env,'T');assert.equal(after.sleepPlays,0);assert.equal(after.sleepEvents[0].revokedAt,first.revokedAt);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 assert.equal((await app.revokeBonusEvent(f.env,'sleep-native:not-present','manual_revoke')).error,'event_not_found');
 }finally{f.db.close();}
});

test('iPhone single AP completion with durable sleep context updates an existing play idempotently',async()=>{
 const f=fixture();try{track(f);
 const e=event(`apple-music:0000000000d31dd9:${now*1000}:c:1:${(now-86400)*1000}`,{persistentId:'0000000000d31dd9'});
 await app.importNativePlays(f.env,{events:[{...e,sleepContext:undefined}]});
 await app.importNativePlays(f.env,{events:[e]});
 await app.importNativePlays(f.env,{events:[e]});
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM plays').get().n,1);
 assert.equal(ledger(f).length,1);assert.equal((await app.bonusTrackProjection(f.env,'T')).sleepPlays,.7);
 }finally{f.db.close();}
});
test('AP sleep recovery rejects multi-count, other device and mismatched completion evidence',async()=>{
 for(const extra of [{device:'mac'},{completedAt:now+20},{persistentId:'0000000000000001'},{eventId:`apple-music:0000000000d31dd9:${now*1000}:c:2:${(now-86400)*1000}`}]){
 const f=fixture();try{track(f);
 await app.importNativePlays(f.env,{events:[event(`apple-music:0000000000d31dd9:${now*1000}:c:1:${(now-86400)*1000}`,{persistentId:'0000000000d31dd9',...extra})]});
 assert.equal(ledger(f).length,0);
 }finally{f.db.close();}}
});

test('Sleep revoke spans tracks and delayed imports, isolating equal-size sessions',async()=>{
 const f=fixture();
 try{
  track(f);
  f.db.exec("INSERT INTO tracks(id,title,artist,album,duration_s) VALUES('U','Second','Artist','Album',240)");
  const second={trackId:'U',title:'Second'};
  const earlier=(offset)=>({startedAt:now-offset-240,completedAt:now-offset});
  await app.importNativePlays(f.env,{events:[
   event('session-song-0001',earlier(750)),
   event('session-song-0002',{...second,...earlier(500)}),
   event('session-song-0003',{...earlier(250),sleepContext:{...context,sessionId:'sleep:other-12345678'}})
  ]});
  assert.equal(ledger(f).length,3);
  const key='sleep-native:session-song-0001';
  const cmd={commandId:'session-revoke-0001'};
  assert.equal((await app.revokeBonusEvent(f.env,key,'manual_revoke',cmd)).ok,true);
  assert.equal((await app.bonusTrackProjection(f.env,'U')).sleepPlays,0);
  assert.equal((await app.bonusTrackProjection(f.env,'T')).sleepPlays,0.7);
  await app.importNativePlays(f.env,{events:[event('session-song-0004',second)]});
  assert.equal((await app.revokeBonusEvent(f.env,key,'manual_revoke',cmd)).replayed,true);
  assert.equal(ledger(f).filter(row=>row.revokedAt).length,3);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM plays').get().n,4);
 }finally{f.db.close();}
});

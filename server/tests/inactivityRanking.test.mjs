import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const built=await build({stdin:{contents:`export {inactivityCTEs} from '../shared/inactivity-ranking'; export {DEFAULT_ALL_TIME_RANKING_FORMULA as formula} from './src/alltimeRankingSettings'; export {inactivityProjectionSql} from './src/inactivityRanking'; export {allTimeSql} from './src/alltime';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
function fixture({plays=95,duration=240,start='2026-06-01',end='2026-12-07'}={}){
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE decay_tracks(track_id TEXT,dur REAL,weight REAL,baseline REAL,start_day TEXT,end_day TEXT);
    CREATE TABLE decay_activity(track_id TEXT,day TEXT,milli REAL,duration_ms REAL,is_play INTEGER);`);
  db.prepare('INSERT INTO decay_tracks VALUES(?,?,?,?,?,?)').run('t',duration,1,plays,start,end);
  return {db,rows:()=>db.prepare(`WITH RECURSIVE ${api.inactivityCTEs(api.formula)} SELECT * FROM decay_ledger WHERE seq>0`).all(),
    play:(day)=>db.prepare('INSERT INTO decay_activity VALUES(?,?,?,?,1)').run('t',day,1000,duration*1000)};
}
test('every requested tier has its exact monthly rate; lower levels do not lose points',()=>{
  for(const [plays,rate] of [[35,0],[45,100],[55,100],[65,100],[75,200],[85,300],[95,500],[105,700],[125,1000],[155,1000]]){
    const f=fixture({plays,end:'2026-07-01'});assert.equal(f.rows()[0].amount_milli,rate);f.db.close();
  }
});
test('six months accumulate, no retroactive deductions before June, raw baseline unchanged',()=>{
  const f=fixture();const rows=f.rows();assert.equal(rows.length,6);assert.equal(rows[0].day,'2026-07-01');assert.equal(rows.at(-1).total_milli,3000);
  assert.equal(f.db.prepare('SELECT baseline FROM decay_tracks').get().baseline,95);f.db.close();
});
test('replay resets calendar but retains previous deductions; due-day replay prevents that debit',()=>{
  const f=fixture();f.play('2026-08-01');f.play('2026-09-15');
  assert.deepEqual(f.rows().map(r=>r.day),['2026-07-01','2026-09-01','2026-10-15','2026-11-15']);
  assert.equal(f.rows().at(-1).total_milli,2000);f.db.close();
});
test('month-end anniversaries clamp independently and leap years work',()=>{
  const f=fixture({start:'2028-01-31',end:'2028-04-30'});
  assert.deepEqual(f.rows().map(r=>r.day),['2028-02-29','2028-03-31','2028-04-30']);f.db.close();
});
test('long songs use hours for level but debit fractional plays times duration',()=>{
  const f=fixture({plays:61,duration:540,end:'2026-07-01'});const row=f.rows()[0];
  assert.equal(row.level,10);assert.equal(row.amount_milli,500);assert.equal(row.total_ms,270000);f.db.close();
});
test('falling below a level boundary reduces the next monthly debit',()=>{
  const f=fixture({plays:90,end:'2026-08-01'});assert.deepEqual(f.rows().map(r=>[r.level,r.amount_milli]),[[10,500],[9,300]]);f.db.close();
});
test('level 9 drops to level 8 after debit and uses 0.2 plays the following month',()=>{
  const f=fixture({plays:80,end:'2026-09-01'});
  assert.deepEqual(f.rows().map(r=>[r.level,r.amount_milli,r.total_milli]),[[9,300,300],[8,200,500],[8,200,700]]);
  f.db.close();
});
test('revocation survives replay and repeated projections without duplicate debit',()=>{
  const f=fixture({end:'2026-08-01'});f.db.prepare('INSERT INTO settings VALUES(?,?)').run('inactivity:v1:t:2026-07-01','{}');
  const rows=f.rows();assert.equal(rows[0].assessed_milli,500);assert.equal(rows[0].amount_milli,0);assert.equal(rows[1].total_milli,500);
  assert.deepEqual(f.rows(),rows);f.db.close();
});
test('bonus contributions do not reset inactivity clock',()=>{
  const f=fixture({end:'2026-07-01'});f.db.prepare('INSERT INTO decay_activity VALUES(?,?,?,?,0)').run('t','2026-06-20',500,120000);
  assert.equal(f.rows()[0].day,'2026-07-01');f.db.close();
});
test('server all-time query integrates penalty without rewriting effective or raw counts',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE tracks(id,title,artist,album_artist,album,comments,no_rating,genre,duration_s,date_added,stop_rating_at,plays_to_12_2024,rank_weight_override,rank_weight_custom,rank_weight);
    INSERT INTO tracks VALUES('t','Test','Artist',NULL,'Album','',0,'METAL',240,'2020-01-01',NULL,95,NULL,NULL,1);
    CREATE TABLE plays(id,track_id,play_date,played_at);
    CREATE TABLE effective_plays(id,track_id,play_milli,play_date,source,audit_bonus_milli,contribution_duration_ms,audit_bonus_duration_ms,played_at);`);
  const sql=api.allTimeSql('at');const row=db.prepare(sql).get('2026-12-07','2024-12-02');
  assert.equal(row.plays,95);assert.equal(row.effectivePlays,95);assert.equal(row.inactivityPlays,3);assert.equal(row.rankingPlays,92);
  const events=db.prepare(api.inactivityProjectionSql(api.formula)).all('2026-12-07','2024-12-02','t');
  assert.equal(events.length,6);assert.equal(events[0].deductionMilliPlays,500);db.close();
});

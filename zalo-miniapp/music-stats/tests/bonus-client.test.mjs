import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {build} from 'esbuild';

globalThis.window={location:{pathname:'/',search:''},localStorage:{getItem:()=>null,setItem:()=>{}},addEventListener:()=>{},removeEventListener:()=>{}};
const compiled=await build({
  stdin:{contents:`export {artistShortcut,bonusIntentForShortcut,songShortcut} from './src/components/shortcuts'; export {bonusEventRows,normalizeBonusSettings,normalizeBonusTotals,sortBonusRows,BONUS_RULES} from './src/lib/bonus';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
});
const app=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('explicit Play and Play-from-here preserve original duplicate occurrence identity',()=>{
  const direct=app.bonusIntentForShortcut(app.songShortcut({tid:'TR1',applePid:'AA',title:'A',artist:'B'}),'play');
  assert.equal(direct.action,'play');
  assert.ok(Number.isSafeInteger(direct.createdAt)&&Math.abs(direct.createdAt-Math.floor(Date.now()/1000))<=1,'native TTL uses epoch seconds');
  assert.deepEqual(direct.source,{kind:'song',id:'TR1',sourceIndex:0,occurrenceKey:'song:TR1'});

  const first=app.songShortcut({tid:'TR1',applePid:'AA',title:'A',artist:'B',bonusSource:{kind:'playlist',id:'P1',generation:'g7',sourceIndex:0,occurrenceKey:'playlist:P1:0'}});
  const duplicate=app.songShortcut({tid:'TR1',applePid:'AA',title:'A',artist:'B',bonusSource:{kind:'playlist',id:'P1',generation:'g7',sourceIndex:3,occurrenceKey:'playlist:P1:3'}});
  assert.equal(app.bonusIntentForShortcut(first,'play-from-here'),undefined,'the original first occurrence is not intentional');
  const intent=app.bonusIntentForShortcut(duplicate,'play-from-here');
  assert.equal(intent.action,'play-from-here');
  assert.equal(intent.source.sourceIndex,3);
  assert.equal(intent.source.occurrenceKey,'playlist:P1:3');
  assert.equal(intent.source.generation,'g7');
  assert.ok(Number.isSafeInteger(intent.createdAt)&&Math.abs(intent.createdAt-Math.floor(Date.now()/1000))<=1);
  assert.notEqual(intent.intentId,direct.intentId);
});

test('bonus rules stay independent and disabled by default',()=>{
  assert.deepEqual(app.normalizeBonusSettings(null),Object.fromEntries(app.BONUS_RULES.map(rule=>[rule.id,false])));
  const settings=app.normalizeBonusSettings({rules:[{rule_type:'daily_loyalty',enabled:true},{rule_type:'intentional_start',enabled:false}]});
  assert.equal(settings.daily_loyalty,true);
  assert.equal(settings.intentional_start,false);
  assert.equal(settings.consecutive_replay,false);
  assert.equal(settings.discovery_streak,false);
});

test('bonus totals preserve raw meaning and stable bonus ordering',()=>{
  assert.deepEqual(app.normalizeBonusTotals({rawPlays:4,bonusPlays:.5,rawDurationMs:10,bonusDurationMs:2}),{rawPlays:4,bonusPlays:.5,effectivePlays:4.5,rawDurationMs:10,bonusDurationMs:2,effectiveDurationMs:12});
  const rows=[
    {trackId:'B',bonusDurationMs:100,bonusPlays:.25,latestAwardedAt:'2026-01-01'},
    {trackId:'A',bonusDurationMs:100,bonusPlays:.25,latestAwardedAt:'2026-01-01'},
    {trackId:'C',bonusDurationMs:200,bonusPlays:.1,latestAwardedAt:'2025-01-01'},
  ];
  assert.deepEqual(app.sortBonusRows(rows).map(row=>row.trackId),['C','A','B']);
});

test('artist shortcut preserves fractional effective aggregate totals in its nested card',()=>{
  const entity=app.artistShortcut({name:'In Flames',allTimeMetric:'1.027 lượt',allTimeListening:'63h',rawPlays:1027,effectivePlays:1027.5,rawDurationMs:226_800_000,effectiveDurationMs:226_912_500});
  assert.equal(entity.plays,'1,027.5x');
  assert.equal(entity.listening,'2d 15h 2m');
});

test('disabled rules remain auditable but stop contributing to effective totals',()=>{
  const rows=app.bonusEventRows({
    settings:{intentional_start:false,consecutive_replay:true,daily_loyalty:false,discovery_streak:false},
    rows:[
      {eventId:'E1',trackId:'TR1',title:'Track',artist:'Artist',ruleType:'intentional_start',awardCompletedAt:'2026-11-28T01:00:00Z',bonusMilliPlays:250,bonusDurationMs:1000},
      {eventId:'E2',trackId:'TR1',title:'Track',artist:'Artist',ruleType:'consecutive_replay',awardCompletedAt:'2026-11-28T02:00:00Z',bonusMilliPlays:500,bonusDurationMs:2000},
      {eventId:'E3',trackId:'TR2',ruleType:'consecutive_replay',bonusMilliPlays:999,bonusDurationMs:9999,revokedAt:'2026-11-28T04:00:00Z'},
    ],
  });
  assert.equal(rows.length,1);
  assert.equal(rows[0].events.length,2);
  assert.equal(rows[0].bonusPlays,.75,'historical awarded total remains visible');
  assert.equal(rows[0].effectivePlays,.5,'only enabled rules contribute to effective ranking');
  assert.equal(rows[0].events.find(event=>event.id==='E1').enabledContribution,false);
});

test('client routes bonus reads to native SQLite and exposes all four Vietnamese settings',()=>{
  const local=readFileSync(new URL('../src/lib/local-stats-read.ts',import.meta.url),'utf8');
  const detail=readFileSync(new URL('../src/screens/detail.tsx',import.meta.url),'utf8');
  const bonus=readFileSync(new URL('../src/lib/bonus.ts',import.meta.url),'utf8');
  assert.match(local,/pathname === '\/bonus\/events'/);
  assert.match(local,/pathname === '\/bonus\/track'/);
  assert.match(detail,/BonusSettingsPanel/);
  for(const label of ['Chủ động bắt đầu','Nghe lại liên tiếp','Tình yêu bền vững','Khám phá thành công'])assert.match(bonus,new RegExp(label));
});

test('explicit Play catalog fallback retries the same timestamp instead of creating a new intent',()=>{
  const shortcuts=readFileSync(new URL('../src/components/shortcuts.tsx',import.meta.url),'utf8');
  assert.match(shortcuts,/action==='play'\?retryBonusIntent\(reward\):undefined/);
  assert.doesNotMatch(shortcuts,/storeId\)ok=await playTrackInNativeApp[^\n]+bonusIntentForShortcut\(e,'play'\)/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const built=await build({stdin:{contents:`export {findStarUpCandidates,applyStarUpPlaylists} from '../../shared/star-up';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('Star Up uses age and duration-specific thresholds, current Apple rating, and excludes ignored songs',()=>{
  const rows=[
    {track_id:'LONG',title:'Long song',artist:'Band',album:'Album',duration_s:3375,date_added:'2025-01-01',current_stars:2,baseline_plays:0,lastfm_plays:8,lastfm_hours:7.5,comments:''},
    {track_id:'SHORT',title:'Short song',artist:'Band',album:'Album',duration_s:200,date_added:'2026-10-20',current_stars:1,baseline_plays:0,lastfm_plays:30,lastfm_hours:30*200/3600,comments:''},
    {track_id:'APPLE',title:'Apple only',artist:'Band',album:'Album',duration_s:200,date_added:'2025-01-01',current_stars:0,baseline_plays:0,lastfm_plays:0,lastfm_hours:0,comments:''},
    {track_id:'STOP',title:'Do not rate',artist:'Band',album:'Album',duration_s:600,date_added:'2025-01-01',current_stars:0,baseline_plays:0,lastfm_plays:1,lastfm_hours:1/6,comments:'Stop rating'},
    {track_id:'ARCH',title:'Archived',artist:'Band',album:'Archive album',duration_s:600,date_added:'2025-01-01',current_stars:0,baseline_plays:0,lastfm_plays:1,lastfm_hours:1/6,comments:'',archive:true},
  ];
  const result=api.findStarUpCandidates(rows,'2026-10-30');
  assert.deepEqual(result.map(r=>[r.track_id,r.current_stars,r.target_stars]),[['LONG',2,4],['SHORT',1,3]]);
  assert.equal(result[0].lastfm_plays,8);
  assert.equal(result[0].lastfm_hours,7.5);
});

test('Dead Eternity reaches three stars with baseline 7 plus 23 Last.fm plays, without changing either source',()=>{
  const input={track_id:'TR03165',title:'Dead Eternity',artist:'In Flames',album:'The Jester Race',duration_s:302,date_added:'2026-10-03',current_stars:2,baseline_plays:7,lastfm_plays:23,lastfm_hours:23*302/3600,comments:''};
  const [row]=api.findStarUpCandidates([input],'2026-10-30');
  assert.deepEqual([row.current_stars,row.target_stars,row.baseline_plays,row.lastfm_plays,row.total_plays],[2,3,7,23,30]);
  assert.ok(Math.abs(row.total_hours-30*302/3600)<1e-10);
  assert.ok(Math.abs(row.lastfm_hours-23*302/3600)<1e-10);
  assert.equal(api.findStarUpCandidates([{...input,baseline_plays:6}],'2026-10-30').length,0);
  assert.equal(api.findStarUpCandidates([{...input,current_stars:3}],'2026-10-30').length,0);
});

test('long-song tiers and ordering use combined listening time while zero baseline keeps Last.fm behavior',()=>{
  const base={track_id:'LONG',title:'Long song',artist:'Band',album:'Album',duration_s:3600,date_added:'2025-01-01',current_stars:3,lastfm_plays:2,lastfm_hours:2,baseline_plays:5};
  const rows=api.findStarUpCandidates([base,{...base,track_id:'LF',lastfm_plays:8,lastfm_hours:7.5,baseline_plays:0}], '2026-10-30');
  assert.deepEqual(rows.map(row=>[row.track_id,row.target_stars,row.total_hours]),[['LF',4,7.5],['LONG',4,7]]);
  assert.equal(rows[1].lastfm_hours,2);
  assert.equal(api.findStarUpCandidates([{...base,baseline_plays:0}],'2026-10-30').length,0);
});

const fixture=(overrides={})=>({track_id:'T',title:'Song',artist:'Band',album:'Album',duration_s:600,date_added:'2025-01-01',current_stars:2,lastfm_plays:38,lastfm_hours:7.6,...overrides});
const candidates=(overrides={})=>api.findStarUpCandidates([fixture(overrides)],'2026-10-30');

test('Best Songs uses separate bounded tiers: Storm and other reported false positives are removed',()=>{
  for(const [artist,hours,current] of [['Wintersun',11+59/60,4],['Wintersun',11+40/60,4],['MONO',10.4,4],['MONO',8.1,3],['Wintersun',7.75,3],['MONO',5.65,2],['No Clear Mind',5.4,2]])
    assert.equal(candidates({artist,lastfm_hours:hours,current_stars:current}).length,0,`${artist} ${hours}h ${current} stars`);
  assert.equal(candidates({artist:'Wintersun',lastfm_hours:12,current_stars:4})[0].target_stars,5);
  assert.equal(candidates({artist:'Wintersun',lastfm_hours:15,current_stars:4}).length,0);
  assert.equal(candidates({artist:'Wintersun',lastfm_hours:6.2,current_stars:2})[0].target_stars,3);
});

test('Suggest Less, Best songs and Downgrade lv2 route to Best Songs, not the ordinary tiers',()=>{
  for(const flag of ['suggest_less','best_songs','downgrade_lv2']){
    assert.equal(candidates({[flag]:true,lastfm_hours:7.6,current_stars:3}).length,0);
    assert.equal(candidates({[flag]:true,lastfm_hours:9.5,current_stars:3})[0].target_stars,4);
  }
  assert.equal(candidates({library_metadata:'{"disliked":true}',lastfm_hours:7.6,current_stars:3}).length,0);
  assert.equal(candidates({library_metadata:'{"loved":true}',lastfm_hours:7.6,current_stars:3})[0].target_stars,4);
});

test('playlist exclusions use persistent IDs, handle duplicate playlist names and never match titles alone',()=>{
  const snapshot={playlists:[{name:'Rating: STOP RATING',items:['1']},{name:'Rating: STOP RATING',items:['2']},{name:'ARCHIVE',items:['3']}],tracks:{1:{persistentId:'P1'},2:{persistentId:'P2'},3:{persistentId:'P3'}}};
  const rows=api.applyStarUpPlaylists(['P1','P2','P3','P4'].map(pid=>fixture({track_id:pid,apple_pid:pid})),snapshot);
  assert.deepEqual(api.findStarUpCandidates(rows,'2026-10-30').map(row=>row.track_id),['P4']);
});

test('ordinary tiers have upper bounds and do not turn a gap into an upgrade',()=>{
  for(const hours of [6,8,9,15]) assert.equal(candidates({lastfm_hours:hours,current_stars:2}).length,0,`${hours}h`);
  assert.equal(candidates({lastfm_hours:7.6,current_stars:3})[0].target_stars,4);
  assert.equal(candidates({duration_s:200,lastfm_plays:80,current_stars:3}).length,0);
  assert.equal(candidates({duration_s:200,lastfm_plays:78,current_stars:3})[0].target_stars,4);
});

test('age gates use calendar months and four weeks; old and upgrade comments follow their own branch',()=>{
  assert.equal(candidates({date_added:'2026-09-01',lastfm_hours:5.5,current_stars:2}).length,0);
  assert.equal(candidates({date_added:'2026-09-01',lastfm_hours:4.5,current_stars:2})[0].target_stars,3);
  assert.equal(candidates({date_added:'2026-10-02',lastfm_hours:4.5,current_stars:2})[0].target_stars,3);
  assert.equal(candidates({date_added:'2026-09-30',lastfm_hours:3.5,current_stars:2}).length,0);
  assert.equal(candidates({date_added:'2026-10-01',lastfm_hours:5.5,current_stars:2,comments:'old'})[0].target_stars,3);
  assert.equal(candidates({lastfm_hours:4.5,current_stars:2,comments:'upgrade'})[0].target_stars,3);
});

test('short and long thresholds advance with age but never recommend lowering a rating',()=>{
  const base={track_id:'T',title:'Song',artist:'Band',album:null,duration_s:200,date_added:'2026-10-01',current_stars:0,lastfm_plays:50,lastfm_hours:0,comments:''};
  const short=api.findStarUpCandidates([base],'2026-10-30');
  assert.equal(short[0].target_stars,4);
  const mature=api.findStarUpCandidates([{...base,duration_s:600,date_added:'2025-01-01',lastfm_hours:8,current_stars:4}],'2026-10-30');
  assert.equal(mature.length,0);
});

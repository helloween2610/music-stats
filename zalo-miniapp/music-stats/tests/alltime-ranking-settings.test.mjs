import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const built=await build({stdin:{contents:`export {allTimeSql} from './server/src/alltime'; export {DEFAULT_ALL_TIME_RANKING_FORMULA,normalizeAllTimeRankingFormula} from './server/src/allTimeRankingSettings';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('Top 100 defaults preserve the established ranking formula',()=>{
  const sql=api.allTimeSql('at');
  assert.match(sql,/dur < 360/);
  assert.match(sql,/rank_pc >= 150/);
  assert.match(sql,/rank_ts >= 900/);
  assert.match(sql,/pc >= 3/);
  assert.doesNotMatch(sql,/No Clear Mind|Nights of Wonder/);
  assert.match(sql,/lv \* 10000/);
  assert.match(sql,/ROW_NUMBER\(\) OVER \(ORDER BY score DESC, rank_ts_log DESC, pc DESC, dur DESC\)/);
  assert.doesNotMatch(sql,/SELECT RANK\(\) OVER \(ORDER BY score/);
});

test('Top 100 editable values are normalized and used in SQL',()=>{
  const formula=api.normalizeAllTimeRankingFormula({shortMinutes:8,eligibilityPlays:5,shortLevelStepPlays:12,longLevelStepMinutes:75,shortLevel12:110,shortLevel15:140,shortLevel20:180,longLevel12Minutes:700,longLevel15Minutes:850,longLevel20Minutes:1000,levelScoreBase:20000});
  const sql=api.allTimeSql('at',formula);
  assert.match(sql,/dur < 480/);
  assert.match(sql,/rank_pc >= 180/);
  assert.match(sql,/rank_ts >= 1000/);
  assert.match(sql,/pc >= 5/);
  assert.doesNotMatch(sql,/No Clear Mind|Nights of Wonder/);
  assert.match(sql,/lv \* 20000/);
  const ordered=api.normalizeAllTimeRankingFormula({shortLevel12:100,shortLevel15:50,shortLevel20:20});
  assert.ok(ordered.shortLevel12<ordered.shortLevel15&&ordered.shortLevel15<ordered.shortLevel20);
});

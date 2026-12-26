import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const b=await build({entryPoints:['src/lib/star-up-eligibility.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {canSuggestStarUpgrade:eligible}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
test('reduced weights cannot recommend a star upgrade, including native and override fields',()=>{
  for(const key of ['rank_weight_override','rank_weight_custom','rankWeight','rank_weight'])for(const value of [0,.25,.5,.75])assert.equal(eligible({[key]:value}),false);
  assert.equal(eligible({rank_weight_override:.5,rank_weight:1}),false);
  assert.equal(eligible({rank_weight_override:1,rank_weight:.5}),true);
  assert.equal(eligible({rankWeight:1}),true);
});
test('stopped and no-rating tracks remain excluded',()=>{
  for(const row of [{no_rating:1},{stop_rating_at:'2026-12-07'},{stopRating:true},{comments:'Stop rating'}])assert.equal(eligible(row),false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const result=await build({
  stdin:{contents:`export {dailyThisWeek} from './server/src/today';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
});
const {dailyThisWeek}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));

test('weekday average uses only historical days with at least three linked plays',async()=>{
  let query='';
  const env={DB:{prepare(sql){query=sql;return {bind(){return this;},async all(){return {results:[
    {wd:1,record:7,historical_plays:12,historical_days:2,historical_listening_seconds:7200,plays:0,last_week:0},
    {wd:2,record:9,historical_plays:9,historical_days:1,historical_listening_seconds:5400,plays:0,last_week:0},
  ]};}};}}};
  const days=await dailyThisWeek(env,'2026-10-29');
  assert.match(query,/n >= 3/);
  assert.match(query,/historical_days/);
  assert.equal(days[0].average,6);
  assert.equal(days[0].averageListeningSeconds,3600);
  assert.equal(days[1].average,9);
  assert.equal(days[1].averageListeningSeconds,5400);
  assert.equal(days[2].average,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const built=await build({stdin:{contents:`export {analyzeSongRanks} from './src/lib/rank-analytics';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser'});
const app=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('rank analytics indexes current and historical holders without duplicates',()=>{
  const data=app.analyzeSongRanks([
    {track_id:'A',title:'Alpha',artist:'One',rank:2,history:[{period:'T08/26',rank:5},{period:'T09/26',rank:2}]},
    {track_id:'B',title:'Beta',artist:'Two',rank:5,history:[{period:'T08/26',rank:7},{period:'T09/26',rank:5}]},
    {track_id:'C',title:'Gamma',artist:'Three',rank:9,history:[{period:'T08/26',rank:5},{period:'T09/26',rank:8}]},
  ]);
  assert.equal(data.rankedSongs,3);
  assert.equal(data.recordedPeriods,2);
  assert.deepEqual([data.worstCurrent.rank,data.worstCurrent.title],[9,'Gamma']);
  assert.deepEqual([data.mostVisited.rank,data.mostVisited.count],[5,3]);
  assert.deepEqual([data.biggestClimb.trackId,data.biggestClimb.from,data.biggestClimb.to,data.biggestClimb.gain],['A',5,2,3]);
  assert.deepEqual(data.rankDrops.map(row=>[row.trackId,row.bestRank,row.currentRank,row.drop]),[['C',5,9,4]]);
  assert.deepEqual(data.holdersByRank['5'].map(row=>row.trackId),['A','B','C']);
  assert.deepEqual(data.holdersByRank['5'].find(row=>row.trackId==='B').periods,['T09/26','Hiện tại']);
  assert.deepEqual([data.holdersByRank['5'].find(row=>row.trackId==='A').bestRank,data.holdersByRank['5'].find(row=>row.trackId==='A').bestPeriod],[5,'T08/26']);
});

test('rank analytics reports the largest rise from a recorded low to current rank',()=>{
  const data=app.analyzeSongRanks([
    {track_id:'A',title:'Alpha',artist:'One',rank:10,history:[{period:'T08/26',rank:80}]},
    {track_id:'B',title:'Beta',artist:'Two',rank:5,history:[{period:'T08/26',rank:25}]},
  ]);
  assert.deepEqual({trackId:data.biggestClimb.trackId,from:data.biggestClimb.from,to:data.biggestClimb.to,gain:data.biggestClimb.gain},{trackId:'A',from:80,to:10,gain:70});
});

test('rank climbs count the largest single jump instead of cumulative improvement',()=>{
  const data=app.analyzeSongRanks([
    {track_id:'A',title:'Alpha',artist:'One',rank:10,history:[{period:'T08/26',rank:100},{period:'T09/26',rank:80},{period:'T10/26',rank:70}]},
    {track_id:'B',title:'Beta',artist:'Two',rank:30,history:[{period:'T08/26',rank:90},{period:'T09/26',rank:20}]},
  ]);
  assert.deepEqual([data.biggestClimb.trackId,data.biggestClimb.from,data.biggestClimb.to,data.biggestClimb.gain],['B',90,20,70]);
  assert.deepEqual(data.rankClimbs.map(row=>[row.trackId,row.from,row.to,row.gain]),[['B',90,20,70],['A',70,10,60]]);
});

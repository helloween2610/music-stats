import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const load=async path=>{const r=await build({entryPoints:[path],bundle:true,write:false,format:'esm',platform:'node'});return import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));};
const now=Date.parse('2026-12-10T12:00:00Z')/1000;
const client=await load('src/lib/playlist-usage-days.ts'),server=await load('../../server/src/playlistUsageDays.ts');
for(const [name,api] of [['client',client],['server',server]]){
 test(name+': union daily identities and conservatively retain old counts',()=>{
  const keys=api.mergeUsageTrackKeys([{'2026-12-10':['A','B']},{'2026-12-10':['B','C','D']}]);
  assert.deepEqual(keys,{'2026-12-10':['A','B','C','D']});
  assert.deepEqual(api.dailyUsageCounts({'2026-12-10':3},keys),{'2026-12-10':4});
  assert.deepEqual(api.dailyUsageCounts({'2026-12-10':7},keys),{'2026-12-10':7});
 });
 test(name+': independent daily decay precedes absolute score conversion',()=>{
  const score=n=>api.playlistUsagePoints({'2026-12-10':n},[],now).score;
  assert.ok(Math.abs(score(5)-1)<1e-10);
  assert.ok(score(3)-score(2)>score(20)-score(19));
  const result=api.playlistUsagePoints({'2026-11-25':5,'2026-12-10':5},[],now);
  assert.equal(result.baseScore,2);assert.equal(result.units,1.5);assert.ok(Math.abs(result.score-1.5)<1e-10);
  assert.equal(api.playlistUsagePoints({'2026-11-10':100},[now],now).score,0);
  const many=Object.fromEntries(Array.from({length:30},(_,i)=>[new Date((now-i*86400)*1000).toISOString().slice(0,10),100]));
  assert.ok(api.playlistUsagePoints(many,[],now).score>50);
 });
 test(name+': new listening never restores older units',()=>{
  const old={'2026-11-25':20},before=api.playlistUsagePoints(old,[],now);
  const resumed=api.playlistUsagePoints({...old,'2026-12-10':5},[now],now);
  assert.ok(Math.abs(resumed.units-before.units-1)<1e-10);
  assert.deepEqual(api.playlistUsagePoints(old,[now],now),before);
 });
 test(name+': midnight split may have one song from a qualifying session; invalid/future evidence rejected',()=>{
  assert.ok(api.playlistUsagePoints({},[],now,{'2026-12-10':['A']}).score>0);
  assert.deepEqual(api.qualifiedUsageTrackKeys({'2026-02-30':['A'],'2026-12-10':['A','A',null]}),{'2026-12-10':['A']});
  assert.equal(api.playlistUsagePoints({'2026-12-11':50},[],now).score,0);
 });
}
test('client/server agree across expiry boundary',()=>{
 for(const days of [0,1,15,29,30,45])assert.deepEqual(client.playlistUsagePoints({'2026-12-10':5},[],now+days*86400),server.playlistUsagePoints({'2026-12-10':5},[],now+days*86400));
});

test('consecutive days ramp gently from 1.0 to 1.5, reset on gaps, and retain expired streak evidence',()=>{
 const streakFactor=s=>1+0.5*Math.min(Math.max(s-1,0),6)/6;
 const counts=Object.fromEntries(Array.from({length:11},(_,i)=>[new Date(Date.UTC(2026,10,30+i)).toISOString().slice(0,10),5]));
 const result=client.playlistUsagePoints(counts,[],now);
 const expected=Array.from({length:11},(_,i)=>streakFactor(i+1)*(1-(10-i)/30)).reduce((a,b)=>a+b,0);
 assert.ok(Math.abs(result.score-expected)<1e-10);
 const reset=client.playlistUsagePoints({...counts,'2026-12-12':5},[],now+2*86400);
 const older=client.playlistUsagePoints(counts,[],now+2*86400);
 assert.ok(Math.abs(reset.score-older.score-1)<1e-10);
 const long=Object.fromEntries(Array.from({length:40},(_,i)=>[new Date((now-i*86400)*1000).toISOString().slice(0,10),5]));
 assert.ok(Math.abs(client.playlistUsagePoints(long,[],now).score-Array.from({length:30},(_,age)=>streakFactor(40-age)*(1-age/30)).reduce((a,b)=>a+b,0))<1e-10);
 assert.deepEqual(client.playlistUsagePoints(long,[],now),server.playlistUsagePoints(long,[],now));
});


test('day seven reaches the 1.5x cap and day eight stays at 1.5x',()=>{
 const streakFactor=s=>1+0.5*Math.min(Math.max(s-1,0),6)/6;
 for(const api of [client,server])for(const length of [1,4,7,8,15]){
  const counts=Object.fromEntries(Array.from({length},(_,i)=>[new Date((now-(length-1-i)*86400)*1000).toISOString().slice(0,10),5]));
  const withoutToday={...counts};delete withoutToday['2026-12-10'];
  const contribution=api.playlistUsagePoints(counts,[],now).score-api.playlistUsagePoints(withoutToday,[],now).score;
  assert.ok(Math.abs(contribution-streakFactor(length))<1e-10);
 }
});

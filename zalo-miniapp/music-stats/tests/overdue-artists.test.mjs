import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/overdue-artists.ts'],bundle:true,write:false,format:'esm'});
const {currentOverdueArtist,loadCurrentOverdueArtists,overdueArtistMetrics,overdueDaysTone}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('current overdue artists do not depend on a notification today and clear after listening again',()=>{
 const history={logged:{first:'2026-10-01',last:'2026-11-10',days:5}};
 assert.deepEqual(currentOverdueArtist('One',history,'2026-12-15'),{name:'One',average:10,days:35});
 assert.equal(currentOverdueArtist('One',{logged:{first:'2026-10-01',last:'2026-12-15',days:6}},'2026-12-15'),undefined);
 assert.equal(currentOverdueArtist('One',{logged:{first:'2026-10-01',last:'2026-11-10',days:2}},'2026-12-15'),undefined);
 assert.equal(currentOverdueArtist('One',{},'2026-12-15'),undefined);
});
test('loads overdue artists only within Top 30, deduplicates and skips recent listens',async()=>{
 const calls=[];
 const rows=await loadCurrentOverdueArtists(async path=>{
  calls.push(path);
  if(path.startsWith('/artists/alltime'))return {rows:[{artist:'One',rank:30},{artist:'One',rank:30},{artist:'Excluded',rank:31},{artist:'Recent',rank:1,lastPlayed:'2026-12-15'}]};
  return {logged:{first:'2026-10-01',last:'2026-11-10',days:5}};
 },'2026-12-15');
 assert.deepEqual(rows,[{name:'One',average:10,days:35}]);
 assert.equal(calls.length,2);
 assert.equal(calls[0],'/artists/alltime?sort=hours&limit=30');
 assert.equal(overdueArtistMetrics(rows[0]).text,'ø 10d · ◷ 35d');
});

test('overdue colour changes at fifty percent, missing and nonoverdue remain gray',()=>{
 for(const [average,days,tone] of [[20,20,'gray'],[20,29,'gold'],[20,30,'red'],[13.8,29,'red'],[5.5,8,'gold'],[undefined,8,'gray'],[0,8,'gray']])
  assert.equal(overdueDaysTone({name:'Artist',average,days}),tone);
});

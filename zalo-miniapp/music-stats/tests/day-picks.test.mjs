import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/day-picks.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {matchesDayPick,dayPickDay,dayPickLabel,dayPickGroups,DAY_PICK_TAGS}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const row=(folder,name='Band Plt',count=3)=>({name,folder,description:folder,items:Array(count).fill('song')});
test('Vietnam weekday boundary switches Saturday to Sunday at local midnight',()=>{
 assert.equal(dayPickLabel(new Date('2026-12-12T16:59:59Z')),'INSTRU. DAY');
 assert.equal(dayPickDay(new Date('2026-12-12T17:00:00Z')),0);
 assert.equal(dayPickLabel(new Date('2026-12-12T17:00:00Z')),'BEST DAY');
});
test('all seven folder rules, count boundary, title includes and exclusions',()=>{
 for(let offset=0;offset<7;offset++){
  const now=new Date(`2026-12-${13+offset}T05:00:00Z`),folder=DAY_PICK_TAGS[offset];
  for(const title of ['Band Plt','Band Spl','Best Band','Instrumental Collect','01.2 Piano','MONO .1'])assert.equal(matchesDayPick(row(folder,title),now),true);
  assert.equal(matchesDayPick(row(folder,'Band Plt',2),now),false);
  assert.equal(matchesDayPick(row(folder,'Band Live Plt'),now),false);
  assert.equal(matchesDayPick(row(folder,'Unknown'),now),false);
  assert.equal(matchesDayPick(row('unrelated'),now),false);
 }
});
test('Sunday requires collection folder, excludes all time and accepts nested folder path',()=>{
 const now=new Date('2026-12-13T05:00:00Z');
 assert.equal(matchesDayPick(row('00_COLLECTION','Best All Time'),now),false);
 assert.equal(matchesDayPick(row('00_COLLECTION_ARCHIVE'),now),false);
 assert.equal(matchesDayPick({...row('child'),path:'00_COLLECTION / child'},now),true);
 assert.equal(matchesDayPick(row('BEST DAY'),now),false);
});

test('weekday tags are description-only and groups combine with ANY',()=>{
 const now=new Date('2026-12-12T05:00:00Z');
 assert.equal(matchesDayPick({...row('INSTRU. DAY'),description:''},now),false);
 for(const name of ['05 INSTRU Collect','07.2 Piano','Guitar Plt']){
  assert.equal(matchesDayPick({...row('Apple Music',name),description:'Work - instru. day 1'},now),true);
 }
 assert.deepEqual(dayPickGroups(row('Apple Music','01.1 Best Collect')),['Collections','Playlists','Bands']);
 assert.equal(matchesDayPick({...row('Apple Music','01.2 Piano'),description:'FOLK DAY'},now),false);
});

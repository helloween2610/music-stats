import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['src/lib/listening-plan-played.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {latestPlanPlayback,planWasPlayed,autoClearSavedAlbum}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const save='2026-12-09T01:00:00Z',played='2026-12-09T02:00:00Z',now=Date.parse('2026-12-09T03:00:00Z');
test('only strictly newer confirmed playback clears a saved item',()=>{
 for(const date of [undefined,'invalid',save,'2026-12-08T00:00:00Z'])assert.equal(planWasPlayed(save,Date.parse(date),now),false);
 assert.equal(planWasPlayed(save,Date.parse(played),now),true);
 assert.equal(planWasPlayed(undefined,Date.parse(played),now),false);
 assert.equal(planWasPlayed(save,now+1,now),false);
});
test('song identity and album grouping avoid unrelated tracks; playlist requires its own playback',()=>{
 const tracks=[{apple_pid:'AB',title:'Song',artist:'Guest',album_artist:'Band',album:'Album',last_played:played}];
 assert.equal(latestPlanPlayback({kind:'song',title:'Song',applePid:'ab'},tracks,[]),Date.parse(played));
 assert.equal(latestPlanPlayback({kind:'song',title:'Song',applePid:'cd'},tracks,[]),0);
 assert.equal(latestPlanPlayback({kind:'album',title:'Album',artist:'Band'},tracks,[]),Date.parse(played));
 assert.equal(latestPlanPlayback({kind:'playlist',title:'List',id:'p'},tracks,[{id:'p',items:['AB']}]),0);
 assert.equal(latestPlanPlayback({kind:'playlist',title:'List',id:'p'},tracks,[{id:'p',usageLastPlayedAt:Date.parse(played)/1000}]),Date.parse(played));
});
test('release-origin albums are retained',()=>{
 for(const source of ['recent','upcoming','recommend','playlistRecommend'])assert.equal(autoClearSavedAlbum(source),false);
 assert.equal(autoClearSavedAlbum('other'),true);assert.equal(autoClearSavedAlbum(undefined),true);
});

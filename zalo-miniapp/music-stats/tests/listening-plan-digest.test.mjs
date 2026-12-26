import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/listening-plan-digest.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {listeningPlanDigest}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const items=[{kind:'song',title:'Song',applePid:'A'},{kind:'playlist',id:'P',title:'List'},{kind:'album',title:'Album',artist:'Band'}];
test('daily digest follows existing noon Vietnam event time and excludes empty plans',()=>{
 assert.equal(listeningPlanDigest(items,[],new Date('2026-12-09T04:59:59Z')),null);
 assert.equal(listeningPlanDigest([],[],new Date('2026-12-09T05:00:00Z')),null);
 const result=listeningPlanDigest(items,[],new Date('2026-12-09T05:00:00Z'));
 assert.equal(result.day,'2026-12-09');assert.equal(result.total,3);
});
test('deduplicates saved albums and omits release-origin saves from plan digest',()=>{
 const result=listeningPlanDigest(items,[{title:'Album',artist:'Band',savedSource:'other'},{title:'Release',artist:'Band',savedSource:'recent'},{title:'Future',artist:'Band',savedSource:'upcoming'}],new Date('2026-12-09T06:00:00Z'));
 assert.deepEqual(result.counts,{songs:1,albums:1,playlists:1});assert.equal(result.items.length,3);
});

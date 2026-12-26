import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transform} from 'esbuild';
const {code}=await transform(readFileSync('src/lib/song-streak.ts','utf8'),{loader:'ts',format:'esm'});
const {attachCurrentStreaks,compactStreakRange}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('compact streak date range keeps year context',()=>{
 assert.equal(compactStreakRange('2025-01-31','2025-02-16'),'31/1-16/2/25');
 assert.equal(compactStreakRange('2025-12-30','2026-01-02'),'30/12/25-2/1/26');
 assert.equal(compactStreakRange('2026-12-19','2026-12-19'),'19/12-19/12/26');
});

test('current badge enrichment separates song, album and artist and clears expired runs',()=>{
 const view={top5:[{tid:'s',streakDays:20}],weekTable:[{name:'A'}],albums:[{ak:'A\u001fB'}],album:{artist:'A',title:'B',songs:[{tid:'s'}]}};
 const rows=[{kind:'song',entity_key:'s',streakDays:3},{kind:'artist',entity_key:'A',streakDays:7},{kind:'album',entity_key:'A\u001fB',streakDays:8}];
 attachCurrentStreaks(view,{rows});
 assert.equal(view.top5[0].currentStreakDays,3);assert.equal(view.top5[0].streakDays,20);
 assert.equal(view.weekTable[0].currentStreakDays,7);assert.equal(view.albums[0].currentStreakDays,8);
 assert.equal(view.album.currentStreakDays,8);assert.equal(view.album.songs[0].currentStreakDays,3);
 attachCurrentStreaks(view,{rows:[]});assert.equal(view.top5[0].currentStreakDays,0);assert.equal(view.weekTable[0].currentStreakDays,0);
});

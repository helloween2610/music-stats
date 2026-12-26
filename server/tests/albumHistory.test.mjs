import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const compiled=await build({entryPoints:['src/albumRank.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {albumHistoryFromRows}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('album history combines approved editions and ranks with the track-count advantage',()=>{
  const tracks=[
    {id:'A',artist:'In Flames',album:'The Jester Race',duration_s:1800,plays_to_12_2024:4,genre:''},
    {id:'B',artist:'In Flames',album:'The Jester Race (Black Ash-Inheritance Version)',duration_s:1800,plays_to_12_2024:4,genre:''},
    {id:'C',artist:'Other',album:'One Track',duration_s:3600,plays_to_12_2024:8,genre:''},
  ];
  const plays=[
    {track_id:'A',month:'2025-01',plays:2},
    {track_id:'B',month:'2025-01',plays:2},
    {track_id:'C',month:'2025-02',plays:2},
  ];
  const result=albumHistoryFromRows(tracks,plays,'In Flames','The Jester Race','2025-01','2025-02',12);
  assert.deepEqual(result.rows.map(row=>[row.period,row.hours,row.rank]),[
    ['2025-01',2,1],
    ['2025-02',0,2],
  ]);
  assert.equal(result.currentRank,2);
});

test('album history keeps unranked months as gaps and excludes archive albums',()=>{
  const tracks=[{id:'A',artist:'Band',album:'Archive',duration_s:3600,plays_to_12_2024:100,genre:''}];
  const result=albumHistoryFromRows(tracks,[], 'Band','Archive','2025-01','2025-01',12);
  assert.deepEqual(result.rows,[{period:'2025-01',hours:0,rank:null}]);
  assert.equal(result.currentRank,null);
});

test('album history groups an approved remaster without deduplicating track ids or plays',()=>{
  const groups=[{artist:'Aephanemer',target:'Memento Mori',editions:['Memento Mori 2026 Remaster']}];
  const tracks=[
    {id:'ORIGINAL',artist:'Aephanemer',album:'Memento Mori',duration_s:1800,plays_to_12_2024:1,genre:''},
    {id:'REMASTER',artist:'Aephanemer',album:'Memento Mori 2026 Remaster',duration_s:1800,plays_to_12_2024:1,genre:''},
  ];
  const plays=[{track_id:'ORIGINAL',month:'2025-01',plays:1},{track_id:'REMASTER',month:'2025-01',plays:1}];
  const result=albumHistoryFromRows(tracks,plays,'Aephanemer','Memento Mori','2025-01','2025-01',12,groups);
  assert.deepEqual(result.rows,[{period:'2025-01',hours:1,rank:1}]);
});

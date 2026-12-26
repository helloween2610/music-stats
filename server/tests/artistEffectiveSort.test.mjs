import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const built=await build({entryPoints:['src/artists.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {sortArtistAllTimeRows}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('artist All time play and hour sorts use effective totals while legacy fields stay raw',()=>{
  const active=[
    {artist:'In Flames',plays:1027,rawPlays:1027,bonusPlays:.5,effectivePlays:1027.5,hours:63,rawDurationMs:226_800_000,bonusDurationMs:112_500,effectiveDurationMs:226_912_500},
    {artist:'Raw Leader',plays:1028,rawPlays:1028,bonusPlays:0,effectivePlays:1028,hours:62,rawDurationMs:223_200_000,bonusDurationMs:0,effectiveDurationMs:223_200_000},
    {artist:'Bonus Leader',plays:1026,rawPlays:1026,bonusPlays:3,effectivePlays:1029,hours:61,rawDurationMs:219_600_000,bonusDurationMs:14_400_000,effectiveDurationMs:234_000_000},
  ];
  assert.deepEqual(sortArtistAllTimeRows([...active],'plays').map(row=>row.artist),['Bonus Leader','Raw Leader','In Flames']);
  assert.deepEqual(sortArtistAllTimeRows([...active],'hours').map(row=>row.artist),['Bonus Leader','In Flames','Raw Leader']);
  assert.deepEqual(active.find(row=>row.artist==='In Flames'),{
    artist:'In Flames',plays:1027,rawPlays:1027,bonusPlays:.5,effectivePlays:1027.5,hours:63,rawDurationMs:226_800_000,bonusDurationMs:112_500,effectiveDurationMs:226_912_500,
  },'sorting never rewrites legacy raw audit fields');
});

test('disabled or revoked audit awards do not affect artist ordering',()=>{
  const rows=[
    {artist:'Audit only',plays:1027,bonusPlays:10,effectivePlays:1027,hours:63,effectiveDurationMs:226_800_000},
    {artist:'Enabled total',plays:1028,bonusPlays:0,effectivePlays:1028,hours:63,effectiveDurationMs:226_800_001},
  ];
  assert.deepEqual(sortArtistAllTimeRows([...rows],'plays').map(row=>row.artist),['Enabled total','Audit only']);
  assert.deepEqual(sortArtistAllTimeRows([...rows],'hours').map(row=>row.artist),['Enabled total','Audit only']);
});

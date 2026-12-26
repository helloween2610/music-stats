import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle=await build({
  entryPoints:['src/lib/native-player-presentation.ts'],
  bundle:true,
  write:false,
  format:'esm',
  platform:'node',
});
const bundleURL='data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64');
const player=await import(bundleURL);

test('persisted semantics can initialize before the rest of the module',async()=>{
  const originalWindow=globalThis.window;
  globalThis.window={
    localStorage:{
      getItem:key=>key==='stats:native-player-semantics:v1'
        ? JSON.stringify([{persistentId:'0000AA',title:'Persisted'}])
        : null,
    },
  };
  try{
    const persisted=await import(`${bundleURL}#persisted-semantics`);
    assert.equal(persisted.nativePlayerSemanticSnapshot().tracks[0].persistentId,'0000AA');
  }finally{
    if(originalWindow===undefined)delete globalThis.window;
    else globalThis.window=originalWindow;
  }
});

test('mini player queue label uses the absolute one-based position in the full queue',()=>{
  assert.deepEqual(player.nativeMiniQueuePosition(23,0),{current:1,total:23});
  assert.deepEqual(player.nativeMiniQueuePosition(23,1),{current:2,total:23});
  assert.deepEqual(player.nativeMiniQueuePosition(23,4),{current:5,total:23});
  assert.deepEqual(player.nativeMiniQueuePosition(9,-1),{current:1,total:9});
  assert.equal(player.nativeMiniQueuePosition(0,-1),null);
});

test('mini player uses the shared semantic tones when available',()=>{
  const tones=player.nativePlayerTones(
    {year:'2026',duration:421,inLibrary:true},
    {track:{my_rating:0},allTime:{minutes:0}},
    {titleTone:'white',artistTone:'cyan',albumTone:'sage',yearTone:'green',durationTone:'blue'},
  );
  assert.deepEqual(tones,{song:'white',artist:'cyan',album:'sage',year:'green',duration:'blue'});
});

test('mini player falls back to the system rules before shared metadata is ready',()=>{
  assert.deepEqual(
    player.nativePlayerTones({year:'2026',duration:421,inLibrary:true},{track:{auto_stars:2},allTime:{minutes:180}}),
    {song:'white',artist:'gray',album:'gray',year:'green',duration:'blue'},
  );
  assert.equal(player.nativePlayerTones({year:'2026',duration:421,inLibrary:false},{track:{my_rating:100}}).song,'outside-library');
});

test('semantic tracks resolve by persistent ID before text identity',()=>{
  const rows=[
    {persistentId:'00000000000000AA',title:'Song',artist:'Artist',album:'Album',titleTone:'cyan'},
    {persistentId:'BB',title:'Song',artist:'Artist',album:'Other',titleTone:'gold'},
  ];
  assert.equal(player.findNativePlayerSemanticTrack({persistentID:'AA',title:'Song',subtitle:'Artist',album:'Other'},rows).titleTone,'cyan');
  assert.equal(player.findNativePlayerSemanticTrack({title:'Song',subtitle:'Artist',album:'Other'},rows).titleTone,'gold');
});

test('semantic tracks fall back to title and artist when Music uses another album identity',()=>{
  const rows=[
    {persistentId:'NATIVE-OLD',title:'Moonshield',artist:'In Flames',album:'The Jester Race (Black-Ash Inheritance)',lastPlayed:'2026-11-18T15:27:37Z'},
    {persistentId:'SERVER',title:'Moonshield',artist:'In Flames',album:'The Jester Race',lastPlayed:'2026-11-24T15:52:00Z'},
  ];
  const match=player.findNativePlayerSemanticTrack({persistentID:'NATIVE',title:'Moonshield',subtitle:'In Flames',album:'The Jester Race (Black-Ash Inheritance)'},rows);
  assert.equal(match.lastPlayed,'2026-11-24T15:52:00Z');
});

test('semantic tracks retain All time rank badges for the Mac queue',()=>{
  const rows=[{
    persistentId:'AA',
    title:'Song',
    artist:'Artist',
    album:'Album',
    allTimeRank:185,
    allTimeChange:-6,
    allTimeComparison:'2026-10',
    lastPlayed:'2026-11-25T01:00:00Z',
  }];
  player.publishNativePlayerSemanticTracks(rows);
  const stored=player.nativePlayerSemanticSnapshot().tracks[0];
  assert.equal(stored.allTimeRank,185);
  assert.equal(stored.allTimeChange,-6);
  assert.equal(stored.allTimeComparison,'2026-10');
  assert.equal(stored.lastPlayed,'2026-11-25T01:00:00Z');
});

test('semantic last played survives later page publications and never moves backward',()=>{
  player.publishNativePlayerSemanticTracks([{persistentId:'CC',title:'Album row',artist:'Artist',lastPlayed:'2026-11-25T02:00:00Z'}]);
  player.publishNativePlayerSemanticTracks([{persistentId:'DD',title:'Home row',artist:'Other'}]);
  player.publishNativePlayerSemanticTracks([{persistentId:'CC',title:'Album row',artist:'Artist',lastPlayed:'2026-11-24T02:00:00Z'}]);
  const stored=player.findNativePlayerSemanticTrack({persistentID:'CC'},player.nativePlayerSemanticSnapshot().tracks);
  assert.equal(stored.lastPlayed,'2026-11-25T02:00:00Z');
});

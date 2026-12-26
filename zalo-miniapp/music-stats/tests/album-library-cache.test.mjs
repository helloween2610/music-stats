import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
const storage=new Map();
globalThis.window={localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},addEventListener(){},removeEventListener(){},dispatchEvent(){},setTimeout,clearTimeout};
const source=await readFile('src/vm.ts','utf8');
const {outputFiles}=await build({stdin:{contents:source+'\nexport {enrichMetadata as testEnrich};',resolveDir:process.cwd()+'/src',loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
const {testEnrich}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const context={screen:'album',id:'A',p:{},go(){},set(){},ptoast(){}};
function data(){return {metadataRows:[{id:'fixture-1',title:'Fixture',artist:'Fixture artist',album_artist:'Fixture artist',album:'A',in_library:1,duration_s:240,last_played:'2026-12-01T00:00:00Z'}],metadataStats:{rows:[{track_id:'fixture-1',plays:10}]},aw:{tracks:{},albums:{},artists:{}},currentSongRanks:{rows:[]},recent:{rows:[]}};}
function render(D,c=context){const o={currentSongRanks:{'fixture-1':8},currentSongChanges:{},currentSongComparisons:{}};testEnrich(o,D,c,true);return o;}
test('album chart replies reuse the library projection until a real library input changes',()=>{
 const D=data(),first=render(D);
 for(let i=0;i<100;i++)assert.equal(render({...D,albumChart:{rows:[i]}}).nowPlayingLibrary,first.nowPlayingLibrary);
 const next=render({...D,metadataStats:{rows:[{track_id:'fixture-1',plays:11}]}});
 assert.notEqual(next.nowPlayingLibrary,first.nowPlayingLibrary);
 assert.equal(next.nowPlayingLibrary[0].allPlays,11);
 assert.equal(first.nowPlayingLibrary[0].allPlays,10);
});
test('album history overlays do not mutate the shared catalog or a previous view',()=>{
 const D=data(),first=render(D);
 const recent=render({...D,detailSongHistory:{rows:[{track_id:'fixture-1',lastPlayedAt:'2026-12-07T00:00:00Z'}]}});
 assert.equal(recent.nowPlayingLibrary[0].lastPlayed,'2026-12-07T00:00:00Z');
 assert.equal(first.nowPlayingLibrary[0].lastPlayed,'2026-12-01T00:00:00Z');
 assert.equal(D.metadataRows[0].last_played,'2026-12-01T00:00:00Z');
 const other=render(D,{...context,id:'B'});
 assert.equal(other.nowPlayingLibrary[0].lastPlayed,'2026-12-01T00:00:00Z');
 const updated=render({...D,metadataRows:[{...D.metadataRows[0],title:'Renamed'}]});
 assert.equal(updated.nowPlayingLibrary[0].title,'Renamed');
});

const albumSource=await readFile('src/lib/albums.ts','utf8');
const albumBundle=await build({stdin:{contents:albumSource+'\nexport {albumMetadataIndex as testIndex};',resolveDir:process.cwd()+'/src/lib',loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
const {testIndex}=await import('data:text/javascript;base64,'+Buffer.from(albumBundle.outputFiles[0].text).toString('base64'));
test('album catalog index is bounded to the latest immutable inputs and invalidates real changes',()=>{
 const D=data(),supplemental={};
 const a=testIndex(D.metadataRows,D.metadataStats,supplemental);
 for(let i=0;i<100;i++)assert.equal(testIndex(D.metadataRows,D.metadataStats,supplemental),a);
 const newStats={rows:[{track_id:'fixture-1',plays:12}]};
 const b=testIndex(D.metadataRows,newStats,supplemental);
 assert.notEqual(a,b);assert.equal(b.tracks['fixture-1'].allPlays,12);assert.equal(a.tracks['fixture-1'].allPlays,10);
 const c=testIndex([{...D.metadataRows[0],title:'New title'}],newStats,supplemental);
 assert.equal(c.tracks['fixture-1'].title,'New title');
 assert.notEqual(testIndex(D.metadataRows,D.metadataStats,supplemental),a,'obsolete snapshots are not retained in a per-album cache');
});

test('synced play timestamp wins over stale Apple metadata for album tiles',()=>{
 const D=data();D.metadataStats={rows:[{track_id:'fixture-1',plays:11,lastPlayedAt:1797408766}]};
 const index=testIndex(D.metadataRows,D.metadataStats,{});
 assert.equal(index.tracks['fixture-1'].last_played,1797408766);
 assert.equal(index.albums['Fixture artist\u001fA'].lastPlayed,1797408766);
});

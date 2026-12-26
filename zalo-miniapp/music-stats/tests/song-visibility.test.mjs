import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['src/lib/song-visibility.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {compareArtistSongs,sortArtistSongs,isArchivedSong,isDislikedSong,isHiddenSong,nativeDislikeState,dislikedPersistentIds,mergePersistentIdExclusions,persistentIdKey,visibleSongs,hideArchivedSongRows,toggleSongHidden}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('Suggest Less and Disliked flags hide a song regardless of metadata shape',()=>{
  assert.equal(isDislikedSong({suggestLess:true}),true);
  assert.equal(isDislikedSong({comments:'Suggest Less'}),true);
  assert.equal(isDislikedSong({library_metadata:JSON.stringify({disliked:true})}),true);
  assert.equal(isDislikedSong({libraryMetadata:{suggested_less:1}}),true);
  assert.equal(isDislikedSong({title:'Keep me',comments:'Loved'}),false);
});

test('queue exclusions return unique persistent IDs only for disliked tracks',()=>{
  const values=new Map();
  globalThis.window={localStorage:{getItem:key=>values.get(key)||null,setItem:(key,next)=>{values.set(key,next);}}};
  values.set('music-stats:hidden-songs:v1',JSON.stringify([{id:'TR-hidden'}]));
  assert.deepEqual(dislikedPersistentIds([
    {persistentId:'101',disliked:true},
    {apple_pid:'202',suggest_less:true},
    {id:'TR-hidden',persistentId:'303'},
    {persistentId:'101'},
    {disliked:true},
  ]),['65','CA','12F']);
  assert.equal(persistentIdKey('0x0000000000000065'),'65');
  assert.deepEqual(mergePersistentIdExclusions(['78CD69E996CC899A'],['8704730106755320218','78cd69e996cc899a'],['127B87D1C498EFB5']),['78CD69E996CC899A','127B87D1C498EFB5']);
});

test('iOS keeps metadata dislike when the native library cannot report the flag',()=>{
  assert.equal(nativeDislikeState({}, {disliked:true}),true);
  assert.equal(nativeDislikeState({}, {library_metadata:JSON.stringify({disliked:true})}),true);
  assert.equal(nativeDislikeState({disliked:false}, {disliked:true}),false);
  assert.equal(nativeDislikeState({disliked:true}, {disliked:false}),true);
});

test('JSON metadata respects false dislike values',()=>{
  const song={id:'META-SONG',artist:'Band',album:'Album',title:'Song'};
  assert.equal(isDislikedSong({...song,library_metadata:JSON.stringify({disliked:false})}),false);
  assert.equal(isDislikedSong({...song,library_metadata:JSON.stringify({suggestLess:false})}),false);
  assert.equal(isDislikedSong({...song,library_metadata:JSON.stringify({disliked:true})}),true);
  assert.equal(isDislikedSong({...song,library_metadata:'Suggest Less'}),true);
});

test('bundled dislike identity applies even when a screen row has no flags',()=>{
  assert.equal(isDislikedSong({artist:'In Flames',album:'Lunar Strain',title:'Lunar Strain'}),true);
  assert.equal(isDislikedSong({artist:'Atavistia',album:'Old Gods Awaken',title:'Old Gods Awaken'}),true);
  assert.equal(isDislikedSong({artist:'In Flames',album:'The Jester Race (Black Ash-Inheritance Version)',title:'Lord Hypnos'}),true);
  assert.equal(isDislikedSong({artist:'In Flames',album:'The Jester Race (Black Ash-Inheritance Version)',title:'Lord Hypnos 1.1'}),false);
  assert.equal(isDislikedSong({artist:'In Flames',album:'The Jester Race',title:'Moonshield'}),false);
});

test('hidden song rules match stable ids and metadata fallbacks',()=>{
  const rules=[{id:'TR1',artist:'In Flames',title:'Ever Dying',album:'Subterranean'},{artist:'Mono',title:'Track',album:'Album'}];
  assert.equal(isHiddenSong({tid:'TR1',artist:'Other',title:'Other'},rules),true);
  assert.equal(isHiddenSong({artist:'Mono',title:'Track',album:'Album'},rules),true);
  assert.equal(isHiddenSong({tid:'TR2',artist:'In Flames',title:'Ever Dying',album:'Subterranean'},rules),true);
  assert.equal(isHiddenSong({tid:'TR2',artist:'In Flames',title:'Keep',album:'Subterranean'},rules),false);
});

test('manual hidden songs behave like muted dislikes outside Artist and toggle back',()=>{
  const values=new Map();
  globalThis.window={localStorage:{getItem:key=>values.get(key)||null,setItem:(key,next)=>{values.set(key,next);}}};
  const song={tid:'TR1',artist:'In Flames',title:'Only for the Weak',album:'Clayman'};
  assert.equal(toggleSongHidden(song),true);
  assert.equal(isHiddenSong(song),true);
  assert.equal(isDislikedSong(song),true);
  const view={recent:[song],artist:{allSongs:[song]},album:{songs:[song]}};
  hideArchivedSongRows(view);
  assert.equal(view.recent.length,1);
  assert.equal(view.artist.allSongs.length,1);
  assert.equal(view.album.songs.length,1);
  assert.equal(toggleSongHidden(song),false);
  assert.equal(isHiddenSong(song),false);
  assert.equal(isDislikedSong(song),false);
  delete globalThis.window;
});

test('restoring a disliked song clears its effective dislike and toggles back to hidden',()=>{
  const values=new Map();
  globalThis.window={localStorage:{getItem:key=>values.get(key)||null,setItem:(key,next)=>{values.set(key,next);}}};
  const song={tid:'TR2',artist:'In Flames',title:'Embody the Invisible',album:'Colony',disliked:true};
  assert.equal(isDislikedSong(song),true);
  assert.equal(toggleSongHidden(song),false);
  assert.equal(isHiddenSong(song),false);
  assert.equal(isDislikedSong(song),false);
  assert.equal(toggleSongHidden(song),true);
  assert.equal(isHiddenSong(song),true);
  assert.equal(isDislikedSong(song),true);
  delete globalThis.window;
});

test('artist sorting keeps an album together before sorting its tracks',()=>{
  const rows=[
    {album:'The Jester Race',albumYear:1995,year:1996,trackNumber:3,title:'Later metadata'},
    {album:'Whoracle',albumYear:1995,year:1995,trackNumber:3,title:'Whoracle track'},
    {album:'The Jester Race',albumYear:1995,year:1995,trackNumber:2,title:'Track two'},
    {album:'The Jester Race',albumYear:1995,year:1995,trackNumber:1,title:'Track one'},
  ].sort(compareArtistSongs);
  assert.deepEqual(rows.map(row=>[row.album,row.trackNumber]),[
    ['The Jester Race',1],['The Jester Race',2],['The Jester Race',3],['Whoracle',3],
  ]);
});

test('artist sorting uses album title before track number when years match',()=>{
  const rows=[
    {album:'Later alphabetically',albumYear:1994,releaseDate:'1994-11-01',trackNumber:1,title:'Later'},
    {album:'Earlier alphabetically',albumYear:1994,releaseDate:'1994-03-01',trackNumber:2,title:'Earlier'},
  ].sort(compareArtistSongs);
  assert.deepEqual(rows.map(row=>row.album),['Earlier alphabetically','Later alphabetically']);
});

test('artist sorting keeps inconsistent track years in one album block',()=>{
  const rows=sortArtistSongs([
    {album:'The Jester Race',albumYear:1996,year:1996,trackNumber:1,title:'First'},
    {album:'The Jester Race',albumYear:1995,year:1995,trackNumber:2,title:'Second'},
    {album:'Whoracle',albumYear:1997,year:1997,trackNumber:1,title:'Other'},
  ]);
  assert.deepEqual(rows.map(row=>[row.album,row.trackNumber]),[
    ['The Jester Race',1],['The Jester Race',2],['Whoracle',1],
  ]);
});

test('Archive matches either title or original album, case-insensitively',()=>{
  for(const row of [{title:'Com(2)_archive'},{title:'Song',album:'MONO Archive_'},{title:'ARCHIVE Song'},{originalAlbum:'old ArChIvE'}])assert.equal(isArchivedSong(row),true);
  for(const row of [{title:'Com(2)',album:'One Step More and You Die'},{title:'Song',artist:'Archive'},null,{}])assert.equal(isArchivedSong(row),false);
});

test('filtering preserves data, order and identity of visible songs',()=>{
  const rows=[{title:'Song',id:'1'},{title:'Archive',id:'2'},{title:'Song two',id:'3'}];
  const filtered=visibleSongs(rows);
  assert.deepEqual(filtered.map(row=>row.id),['1','3']);
  assert.equal(filtered[1],rows[2]);
  assert.equal(rows.length,3);
});

test('all shared song collections hide library album matches even when the display album was canonicalized',()=>{
  const library=[{id:'hidden',title:'Song',album:'MONO Archive_'},{id:'keep',title:'Song two',album:'Album'}];
  const rows=[{tid:'hidden',title:'Song',album:'MONO'},{tid:'keep',title:'Song two'}];
  const view={recent:rows,top100Rows:rows,results:rows,artist:{songs:rows,allSongs:rows},album:{songs:rows},monthSummary:{newSongs:rows}};
  hideArchivedSongRows(view,library);
  for(const list of [view.recent,view.top100Rows,view.results,view.artist.songs,view.artist.allSongs,view.album.songs,view.monthSummary.newSongs])assert.deepEqual(list.map(row=>row.tid),['keep']);
  assert.equal(rows.length,2);
  assert.equal(library.length,2);
});

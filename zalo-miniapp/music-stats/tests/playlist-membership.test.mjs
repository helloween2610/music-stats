import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';

globalThis.window={
  localStorage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},
  dispatchEvent:()=>{},addEventListener:()=>{},removeEventListener:()=>{},
};

async function bundled(entry){
  const output=await build({entryPoints:[entry],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
  return import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
}

const membership=await bundled('src/lib/playlist-membership.ts');
const display=await bundled('src/lib/list-display.ts');
const mainSource=await readFile('src/screens/main.tsx','utf8');
const discoverySource=await readFile('src/screens/discovery.tsx','utf8');
const appStyles=await readFile('src/css/app.scss','utf8');

const year={title:'Năm phát hành',text:'1996',tone:'gold'};
const added={title:'Thêm vào thư viện',text:'+1y',tone:'green'};
const lastPlayed={title:'Lần nghe cuối',text:'▷2h',tone:'gray'};
const duration={title:'Độ dài bài hát',text:'5:02',tone:'gray'};

test('playlist count follows last played, otherwise date added, and disappears at zero',()=>{
  assert.deepEqual(
    membership.mergePlaylistCountMetadata([year,added,lastPlayed,duration],3).map(item=>item.title),
    ['Năm phát hành','Thêm vào thư viện','Lần nghe cuối','Playlist chứa bài','Độ dài bài hát'],
  );
  assert.deepEqual(
    membership.mergePlaylistCountMetadata([year,added,duration],2).map(item=>item.title),
    ['Năm phát hành','Thêm vào thư viện','Playlist chứa bài','Độ dài bài hát'],
  );
  assert.deepEqual(
    membership.mergePlaylistCountMetadata([year,{title:'Playlist chứa bài',text:'9pl',tone:'gray'}],0),
    [year],
  );
});

test('playlist count uses the requested five-step color scale',()=>{
  assert.deepEqual([1,2,3,4,5,12].map(count=>membership.playlistCountMetadata(count)?.tone),
    ['gray','white','cyan','sage','gold','gold']);
});

test('song temporal ordering keeps playlist count after the preferred temporal anchor',()=>{
  const count={title:'Playlist chứa bài',text:'3pl',tone:'gray'};
  assert.deepEqual(
    display.orderSongTemporalMetadata([duration,count,lastPlayed,year,added]).map(item=>item.title),
    ['Độ dài bài hát','Năm phát hành','Thêm vào thư viện','Lần nghe cuối','Playlist chứa bài'],
  );
  assert.deepEqual(
    display.orderSongTemporalMetadata([duration,count,year,added]).map(item=>item.title),
    ['Độ dài bài hát','Năm phát hành','Thêm vào thư viện','Playlist chứa bài'],
  );
  assert.match(mainSource,/if\(item\.title==='Playlist chứa bài'\)return key===\(configuredHasLastPlayed\?'lastPlayed':'added'\)/);
});

test('Loved playlist generated footer moves one pixel closer to the bottom',()=>{
  assert.match(appStyles,/today-custom-section\[data-today-section="playlists"\][^\n]*overview-playlist-tile\.has-generated-artwork \{ padding-bottom:4px; \}/);
  assert.match(appStyles,/today-custom-section\[data-today-section="playlists"\][^\n]*overview-playlist-tile\.has-generated-artwork \.playlist-rank-meta \{ transform:translateY\(-1px\); \}/);
});

test('missing album artwork uses the title-only centered placeholder treatment',()=>{
  assert.match(discoverySource,/!album\.image&&<span className="new-album-cover-copy is-placeholder">/);
  assert.match(discoverySource,/!image&&<span className="new-album-cover-copy is-placeholder">/);
  assert.doesNotMatch(discoverySource,/album\.image\?<span>\{album\.artist\}/);
  assert.match(appStyles,/\.new-album-cover-copy\.is-placeholder strong \{[^}]*font-size:12px;[^}]*font-weight:500;/);
});

test('Songs To Play rows include a standard left artwork slot',()=>{
  assert.match(discoverySource,/nativePlayerArtworkUrl\(track\.persistentId \|\| ''\)/);
  assert.match(discoverySource,/className="song-artwork"><Thumb ini=\{ini\(track\.title\)\} label="" img=\{image\} size=\{46\}/);
  assert.match(appStyles,/\.new-song-row \{[^}]*grid-template-columns:46px minmax\(0,1fr\);[^}]*gap:10px;/);
});


test('playlist detail exclusion survives shared SongListRow metadata enrichment',async()=>{
 const playlistSource=await readFile('src/screens/playlists.tsx','utf8');
 const hookSource=await readFile('src/lib/playlist-membership.ts','utf8');
 assert.match(playlistSource,/membershipExcludePlaylistId:playlistId/);
 assert.match(mainSource,/},r\.membershipExcludePlaylistId\)/);
 assert.match(hookSource,/playlistMetadataInclusionCounts\(peekPlaylistSnapshot\(\),\[track\],currentPlaylistId\)/);
 assert.deepEqual(membership.mergePlaylistCountMetadata([{title:'Playlist chứa bài',text:'1pl'}],0),[]);
});

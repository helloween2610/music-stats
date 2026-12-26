import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

const bundle=await build({stdin:{contents:`export {playlistAlbums} from './src/lib/playlist-albums'; export {findBestAlbumPlaylist,playlistAddTargets} from './src/lib/playlists'; export {PlaylistAlbumCovers,shelfCoverSafety,shelfRowStyle} from './src/components/playlist-album-covers'; export {createElement} from 'react'; export {renderToStaticMarkup} from 'react-dom/server';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const playlist=(name,items=[])=>({id:name,name,items,path:'',folder:''});
test('uses the exact requested playlist or the actual __Best albums alias, not recommendations',()=>{
  const actual=playlist('__Best albums');
  const exact=playlist('_Best album');
  assert.equal(app.findBestAlbumPlaylist([actual,exact]),exact);
  assert.equal(app.findBestAlbumPlaylist([actual]),actual);
  assert.equal(app.findBestAlbumPlaylist([playlist('A_Recommend albums')]),undefined);
});
test('deduplicates album identity, retains playlist order, resolves artwork and skips missing metadata',()=>{
  const tracks={a:{title:'Song A',artist:'Guest',albumArtist:'Band',album:'First',persistentId:'AA'},b:{title:'Song B',artist:'Band',album:'First'},c:{title:'Song C',artist:'Other',album:'First'},d:{title:'No album',artist:'Band'},e:{title:'Missing',artist:'Band',album:'Gone',missing:true}};
  const snapshot={playlists:[],tracks,bestAlbumPlaylist:playlist('__Best albums',Object.keys(tracks))};
  const result=app.playlistAlbums(snapshot,[{id:'T1',in_library:1,apple_pid:'AA',title:'Song A',artist:'Guest',album_artist:'Band',album:'First'}],{tracks:{T1:'/track.jpg'},albums:{'Other\u001fFirst':'/album.jpg'}});
  assert.equal(result.found,true);
  assert.deepEqual(result.albums.map(row=>[row.artist,row.title,row.img]),[['Band','First','/track.jpg'],['Other','First','/album.jpg']]);
  assert.deepEqual(app.playlistAlbums(null),{found:false,albums:[]});
});
test('cover pages contain nine albums with full fallback titles and optional ranks, without metadata',()=>{
  const albums=Array.from({length:25},(_,i)=>({ak:String(i),title:'Album '+i,artist:'Artist',ini:'AL',img:'/cover.jpg'}));
  const html=app.renderToStaticMarkup(app.createElement(app.PlaylistAlbumCovers,{albums,open:()=>{}}));
  assert.equal((html.match(/class="playlist-album-page"/g)||[]).length,3);
  assert.equal((html.match(/class="playlist-album-cover /g)||[]).length,25);
  assert.doesNotMatch(html,/artwork-rank|music-metadata|album-title/);
  assert.match(html,/Trang 3 \/ 3/);
  const ranked=app.renderToStaticMarkup(app.createElement(app.PlaylistAlbumCovers,{albums:[{...albums[0],allTimeRank:4,allTimeChange:1}],open:()=>{}}));
  assert.match(ranked,/artwork-rank/);
  assert.match(ranked,/>Album 0</);
});

test('Best album page uses one continuous vertical grid',()=>{
  const albums=Array.from({length:12},(_,i)=>({ak:String(i),title:'Album '+i,artist:'Artist',ini:'AL'}));
  const html=app.renderToStaticMarkup(app.createElement(app.PlaylistAlbumCovers,{albums,continuous:true,shelf:true,open:()=>{}}));
  assert.match(html,/playlist-album-pages is-continuous is-shelf/);
  assert.equal((html.match(/class="playlist-album-page is-shelf-page"/g)||[]).length,1);
  assert.equal((html.match(/class="playlist-album-shelf-row"/g)||[]).length,4);
  assert.equal((html.match(/data-cover-count="3"/g)||[]).length,4);
  assert.equal(new Set(Array.from(html.matchAll(/data-shelf-variant="(\d)"/g),match=>match[1])).size,4,'successive shelves receive deterministic nonidentical light variants');
  assert.equal((html.match(/class="playlist-album-cover /g)||[]).length,12);
  assert.match(html,/12 album/);
  const home=app.renderToStaticMarkup(app.createElement(app.PlaylistAlbumCovers,{albums:albums.slice(0,9),open:()=>{}}));
  assert.doesNotMatch(home,/is-shelf|playlist-album-shelf-row/,'Today carousel markup must remain unchanged');
  const css=readFileSync('src/css/app.scss','utf8');
  const shelfCss=css.slice(css.indexOf('.best-albums-screen .playlist-album-pages.is-shelf'),css.indexOf('.shortcut-add-playlist'));
  assert.match(shelfCss,/\.playlist-album-shelf-row::before/,'the shelf has one plank');
  const contactShadowBase=shelfCss.match(/\.playlist-album-shelf-row::after \{([^}]*)\}/)?.[1]||'';
  assert.match(contactShadowBase,/pointer-events:none/,'the shelf exposes a noninteractive contact-shadow layer');
  assert.doesNotMatch(contactShadowBase,/background:/,'the contact-shadow layer has no blanket fill over empty plank spans');
  assert.match(shelfCss,/data-cover-count="1"[^}]*radial-gradient[^}]*16\.4%/,'a partial final row shadows only its occupied slot');
  assert.match(shelfCss,/data-cover-count="3"[^}]*16\.4%[^}]*50\.2%[^}]*83\.1%/,'a full row casts three soft contact shadows');
  assert.match(shelfCss,/repeating-linear-gradient\(0deg/,'wood grain runs horizontally');
  assert.match(shelfCss,/\.playlist-album-pages\.is-shelf \.artwork-rank \{ display:none; \}/,'rank badges are hidden only on the shelf page');
  for(let column=0;column<3;column++){
    const safety=app.shelfCoverSafety(118,column);
    assert.ok(safety.lipOverlap>=1&&safety.lipOverlap<=2,`column ${column+1} overlaps the front lip by 1–2px without floating`);
    assert.ok(safety.sideClearance>=1,`column ${column+1} stays inside the shelf bounds`);
    assert.ok(safety.projectedHeight>115&&safety.projectedHeight<118,`column ${column+1} has visible but restrained 3D foreshortening`);
    assert.ok(safety.shelfClearance>=18,`column ${column+1} leaves safe transformed clearance before the next shelf`);
    assert.ok(safety.bounds.top<0&&safety.bounds.bottom>1,`column ${column+1} projects all four corners around the bottom shelf origin`);
  }
  assert.match(shelfCss,/margin:0 0 14px/,'shelf rows use the reduced but safe vertical rhythm');
  assert.match(shelfCss,/transform:perspective\(600px\) translate\(var\(--shelf-cover-x\),var\(--shelf-cover-y\)\) rotate\(var\(--shelf-cover-angle\)\) rotateX\(var\(--shelf-cover-lean\)\)/,'visual variation adds a readable bottom-anchored wall lean while the button hitbox stays fixed');
  assert.match(shelfCss,/transform-origin:50% 100%/,'the physical lean remains anchored to the shelf lip');
  assert.match(shelfCss,/linear-gradient\(var\(--shelf-light-angle,105deg\),rgba\(255,233,191,var\(--shelf-light-alpha,.14\)\)[^;]+rgba\(30,14,7,.1\) 100%\)/,'directional light continues across the wood lip with deterministic row variation');
  assert.match(shelfCss,/filter:brightness\(var\(--shelf-cover-light,1\)\) saturate\(\.99\)/,'cover lighting uses a soft continuous exposure shift');
  assert.match(shelfCss,/--shelf-cover-light:1\.025[\s\S]+--shelf-cover-light:1\.008[\s\S]+--shelf-cover-light:\.985/,'cover light falls gently across the row');
  const thickness=shelfCss.match(/\.album-cover::after \{([^}]*)\}/)?.[1]||'';
  assert.match(thickness,/border-left:2px solid rgba\(255,244,219,.09\)/,'the lit side exposes a restrained two-pixel thickness');
  assert.match(thickness,/border-right:1px solid rgba\(22,12,7,.18\)/,'the shaded side returns to a one-pixel depth cue');
  assert.match(thickness,/border-bottom:2px/,'the cover exposes a restrained bottom thickness behind the lip');
  assert.doesNotMatch(thickness,/background:/,'the thickness cue must not become a plastic artwork overlay');
  assert.deepEqual(app.shelfRowStyle(0),app.shelfRowStyle(4),'row variation repeats deterministically for arbitrary shelf counts');
  assert.notDeepEqual(app.shelfRowStyle(0),app.shelfRowStyle(1),'adjacent shelves do not repeat the same wood/contact pattern');
});

test('sorts by the latest play across all tracks in each album, not only playlist songs',()=>{
  const snapshot={playlists:[playlist('_Best album',['a','b','c'])],tracks:{a:{title:'A',artist:'Band',album:'Older'},b:{title:'B',artist:'Band',album:'Newer'},c:{title:'C',artist:'Band',album:'Never'}}};
  const library=[{title:'A',artist:'Band',album:'Older',last_played:'2026-10-20'}, {title:'Different song',artist:'Band',album:'Newer',last_played:'2026-10-25'}];
  const result=app.playlistAlbums(snapshot,library,undefined,{'Band\u001fNewer':{allTimeRank:5,allTimeChange:-2,allTimeComparison:'T09/26'}});
  assert.deepEqual(result.albums.map(a=>a.title),['Newer','Older','Never']);
  assert.equal(result.albums[0].allTimeRank,5);
  assert.equal(result.albums[0].allTimeChange,-2);
});

test('derives Album Rank totals from the now-playing library shape',()=>{
  const snapshot={playlists:[playlist('_Best album',['a'])],tracks:{a:{title:'A',artist:'Band',album:'Record'}}};
  const library=[
    {title:'A',artist:'Band',album:'Record',plays:10,duration_s:360,year:2020,date_added:'2024-03-10',trackCount:2,disc:1},
    {title:'B',artist:'Band',album:'Record',plays:5,duration_s:720,year:2020,date_added:'2024-03-11',trackCount:2,disc:1},
  ];
  const [album]=app.playlistAlbums(snapshot,library).albums;
  assert.equal(album.allTimeMetric,'15 lượt');
  assert.equal(album.allTimeListening,'2h');
  assert.deepEqual(album.metadata.map(item=>[item.title,item.text]).slice(0,3),[
    ['Số bài trong thư viện / tổng số track của album','2/2♪'],
    ['Nghệ sĩ','Band'],
    ['Năm phát hành','2020'],
  ]);
  assert.equal(album.metadata[3].title,'Thêm vào thư viện');
});

test('hidden Best albums is available once in the add-song picker without changing browse playlists',()=>{
  const best=playlist('__Best albums'),normal=playlist('Normal');
  const snapshot={playlists:[normal],bestAlbumPlaylist:best};
  assert.deepEqual(app.playlistAddTargets(snapshot),[best,normal]);
  assert.deepEqual(snapshot.playlists,[normal]);
  assert.deepEqual(app.playlistAddTargets({playlists:[best,normal],bestAlbumPlaylist:best}),[best,normal]);
});

test('Best album excludes every album name containing archive regardless of case',()=>{
  const tracks=Object.fromEntries(['Wintersun Archive_','ARCHIVE collection','My archive','Normal'].map((album,i)=>[String(i),{album,title:'Song',artist:'Artist'}]));
  const snapshot={tracks,playlists:[playlist('_Best album',Object.keys(tracks))]};
  assert.deepEqual(app.playlistAlbums(snapshot).albums.map(row=>row.title),['Normal']);
});

test('Best album keeps albums represented by a single library track',()=>{
  const snapshot={playlists:[playlist('_Best album',['fragment','single'])],tracks:{
    fragment:{title:'Legends',artist:'Sabaton',album:'Legends'},
    single:{title:'Only',artist:'Solo',album:'One Track'},
  }};
  const library=[
    {id:'fragment',title:'Legends',artist:'Sabaton',album:'Legends',in_library:1,trackCount:11,disc:1},
    {id:'single',title:'Only',artist:'Solo',album:'One Track',in_library:1,trackCount:1,disc:1},
  ];
  assert.deepEqual(app.playlistAlbums(snapshot,library).albums.map(row=>row.title),['Legends','One Track']);
});
test('album badge joins native title casing without changing album identity',()=>{
 const snapshot={playlists:[playlist('_Best album',['song'])],tracks:{song:{title:'Song',artist:'Estatic Fear',album:'A sombre dance'}}};
 const badges={'Estatic Fear\u001fA Sombre Dance':{allTimeRank:29,allTimeChange:-9,allTimeComparison:'T12/24'}};
 const row=app.playlistAlbums(snapshot,[],undefined,badges).albums[0];
 assert.equal(row.allTimeRank,29);assert.equal(row.allTimeChange,-9);assert.equal(row.title,'A sombre dance');
});

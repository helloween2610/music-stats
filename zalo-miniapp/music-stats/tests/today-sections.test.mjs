import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

globalThis.window={location:{pathname:'/',search:''},localStorage:{getItem:()=>null,setItem:()=>{}}};
const bundle=await build({
  stdin:{contents:`export {buildVM} from './src/vm'; export {BASE} from './src/state'; export {invalidate} from './src/lib/api'; export {TodayScreen,ArtistListRow,SongListRow} from './src/screens/main'; export {songShortcut,canFindSongInTop100} from './src/components/shortcuts'; export {LastfmMetricValues} from './src/components/lastfm-track-metrics'; export {artistsThisWeek} from './server/src/artists'; export {createElement} from 'react'; export {renderToStaticMarkup} from 'react-dom/server';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const mainSource=readFileSync(new URL('../src/screens/main.tsx',import.meta.url),'utf8');
const detailSource=readFileSync(new URL('../src/screens/detail.tsx',import.meta.url),'utf8');

test('Find in Top 100 only appears for library songs with a confirmed current Top 100 rank',()=>{
  const song=app.songShortcut({title:'Song',artist:'Artist'});
  for(const rank of [1,82,100])assert.equal(app.canFindSongInTop100(song,{track:{in_library:1},allTime:{rank}}),true);
  for(const rank of [undefined,null,0,-1,101,397,1.5])assert.equal(app.canFindSongInTop100(song,{track:{in_library:1},allTime:{rank}}),false);
  assert.equal(app.canFindSongInTop100(song,null),false);
  assert.equal(app.canFindSongInTop100(song,{track:{in_library:0},allTime:{rank:5}}),false);
  assert.equal(app.canFindSongInTop100({...song,outsideLibrary:true},{track:{in_library:1},allTime:{rank:5}}),false);
});

test('only released outside-library songs offer the library menu action',()=>{
  const song={title:'Song',artist:'Artist',album:'Album'};
  for(const flag of [{outsideLibrary:true},{gone:true},{unmatched:true},{in_library:0}]){
    assert.deepEqual(app.songShortcut({...song,...flag}).addToLibrary,{kind:'song',...song,releaseId:undefined,trackId:undefined});
  }
  assert.equal(app.songShortcut(song).addToLibrary,undefined);
  assert.equal(app.songShortcut({...song,outsideLibrary:true,titleTone:'unreleased'}).addToLibrary,undefined);
  assert.deepEqual(app.songShortcut({...song,tid:'1641291671',releaseId:'itunes:vn:1641291670',outsideLibrary:true}).addToLibrary,{
    kind:'song',...song,releaseId:'itunes:vn:1641291670',trackId:'1641291671',
  });
});

test('disliked song rows expose one muted state for title and all secondary metadata',()=>{
  const html=app.renderToStaticMarkup(app.createElement(app.SongListRow,{r:{
    title:'Hidden song',artist:'Artist',album:'Album',disliked:true,
    titleTone:'cyan',artistTone:'purple',albumTone:'sage',
    metadata:[{text:'2024',title:'Năm phát hành',tone:'green'}],
  }}));
  assert.match(html,/song-row[^\"]*song-disliked/);
  assert.match(html,/title15 ell tone-muted/);
});

test('Today two-line song rows put title first and artist beside metadata',()=>{
  const html=app.renderToStaticMarkup(app.createElement(app.SongListRow,{twoLine:true,r:{
    title:'Moonshield',artist:'In Flames',album:'The Jester Race',
    metadata:[
      {text:'5:02',title:'Độ dài bài hát',tone:'gray'},
      {text:'1996',title:'Năm phát hành',tone:'gold'},
      {text:'▷13h',title:'Lần nghe cuối',tone:'gray'},
    ],
  }}));
  assert.match(html,/song-copy song-copy-two-line/);
  assert.ok(html.indexOf('song-title-line')<html.indexOf('song-inline-artist'));
  assert.match(html,/song-inline-artist[^>]*[^<]*In Flames/);
  assert.doesNotMatch(html,/The Jester Race/);
});

test('Top sections retain template metadata while recent rows hide duplicate last played metadata',()=>{
  assert.match(mainSource,/topSongs\.map\(\(r: Any, k: number\) => <SongListRow key=\{k\} r=\{\{\.\.\.r,listIndex:k\+1\}\} twoLine \/>/);
  assert.match(mainSource,/<RecentSongs rows=\{recentSongs\} twoLine hideLastPlayed \/>/);
  assert.match(mainSource,/<RecentSongs rows=\{vm\.recent\} twoLine hideLastPlayed\/>/);
  assert.match(mainSource,/hideLastPlayed=\{hideLastPlayed\}/);
});

test('configured title keeps duration adjacent and linked lists share presentation overrides',()=>{
  assert.match(mainSource,/const durationInSameRow=keys\.includes\('duration'\)/);
  assert.match(mainSource,/if\(keys\.includes\('title'\)&&zone!==['"]right['"]\)return \[\]/);
  assert.match(detailSource,/key===['"]today\.topSongs['"]\|\|key===['"]overview\.songs['"]\|\|key===['"]rankings\.periodTop['"]/);
  assert.match(detailSource,/for\(const target of linkedSectionKeys\(key\)\)sectionOverrides\[target\]/);
});

test('Artist template exposes album track number and Ranking does not reuse its external metric block as LP',()=>{
  assert.match(mainSource,/if\(key===['"]trackNumber['"]\)/);
  assert.match(mainSource,/key===['"]lastPlayed['"]&&right&&songVariant!==['"]4['"]/);
});

test('month top songs use the shared two-line layout and artist album tiles omit the current artist',()=>{
  assert.match(mainSource,/songRows\.map\(\(r: Any, k: number\) => <SongListRow key=\{k\} r=\{\{\.\.\.r,listIndex:k\+1\}\} twoLine \/>/);
  assert.match(detailSource,/<AlbumGrid albums=\{a\.albums\} hideArtist\/>/);
});

test('Today list alignment and artwork sizes use the shared 50px song-row standard',()=>{
  const css=readFileSync(new URL('../src\/css\/app.scss',import.meta.url),'utf8');
  assert.match(css,/\.recent-time \{[^}]*justify-self:end; text-align:right;/);
  const recentTargets=String.raw`:is\(\.today-custom-section:is\(\[data-today-section="topSongs"\],\[data-today-section="recent"\]\),\.screen-recent \.screen-foreground > \.song-list,\.period-home-song-list\)`;
  assert.match(css,new RegExp(`${recentTargets} \\.song-row \\{ grid-template-columns:44px[^}]*height:50px!important; min-height:50px!important; padding-block:0!important; \\}`));
  assert.match(css,new RegExp(`${recentTargets} :is\\(\\.song-artwork,\\.song-artwork > \\.thumb\\) \\{ width:44px!important; min-width:44px!important; max-width:44px!important; height:44px!important; min-height:44px!important; max-height:44px!important; \\}`));
  assert.match(css,new RegExp(`${recentTargets} \\.song-copy \\{ min-height:46px !important; \\}`));
  assert.match(css,/\.album-grid\.list-display-grid \{ column-gap:10px !important;/);
});

test('all real song lists and queue rows share 52px rows, 46px covers and 3px vertical breathing room',()=>{
  const css=readFileSync(new URL('../src\/css\/app.scss',import.meta.url),'utf8');
  const desktop=readFileSync(new URL('../src\/css\/desktop.scss',import.meta.url),'utf8');
  assert.match(css,/\.song-row \{[^}]*height:52px!important; min-height:52px!important;/);
  assert.match(css,/\.song-row \.song-artwork, \.song-row \.song-artwork > \.thumb \{ width:46px!important; min-width:46px!important; max-width:46px!important; height:46px!important;/);
  assert.match(css,/\.artist-song-list \.song-row, \.playlist-song-list \.song-row, \.album-tracks \.song-row \{[^}]*height:52px!important; min-height:52px!important;/);
  assert.match(css,/\.artist-all-songs \.song-row \{[^}]*height:52px!important; min-height:52px!important;/);
  assert.match(css,/\.new-song-strip \{[^}]*grid-template-rows:repeat\(3,52px\);/);
  assert.match(css,/\.native-queue-row \{[^}]*height:52px!important; min-height:52px!important;/);
  assert.match(css,/\.native-queue-play \{[^}]*height:52px!important; min-height:52px!important;/);
  assert.match(css,/body\[data-interface-version="3"\] \.list-display-song \{ min-height:52px!important; height:52px!important; margin-bottom:0!important; \}/);
  assert.match(desktop,/\.mac-now-playing-pane \.native-queue-play \{ height:52px!important; min-height:52px!important;/);
  assert.match(desktop,/\.native-queue-upcoming-rows \{\s*display:grid; grid-template-rows:repeat\(3,52px\);/);
  assert.match(desktop,/\.screen-top100 \.web-song-grid \{[^}]*row-gap:0;/);
  assert.doesNotMatch(`${css}\n${desktop}`,/(?:song-artwork|native-queue-art)[^\n]*(?:width|height):(44|45|48|50|52)px/);
  assert.doesNotMatch(css,/data-interface-density="(?:compact|relaxed)"[^\n]*(?:song-row|native-queue-row|native-queue-play)/);
});

test('playlist song card has square outer corners so its first cover is not clipped',()=>{
  const css=readFileSync(new URL('../src\/css\/app.scss',import.meta.url),'utf8');
  assert.match(css,/\.card\.song-list \{ border-radius:0; \}/);
  assert.match(css,/\.card\.playlist-song-list \{ border-radius:0; \}/);
  assert.match(css,/Album\/song covers are always square/);
  assert.match(css,/\.thumb:not\(\.round\),[\s\S]*\.native-player-cover,[\s\S]*\.native-queue-art[\s\S]*\) \{ border-radius:0!important; \}/);
  assert.match(css,/\) img \{ border-radius:0!important; \}/);
  assert.match(css,/body\[data-interface-version="3"\] \.playlist-song-list \.song-copy \{\s*width:100%; display:flex!important; flex-direction:column; justify-content:center; align-items:stretch!important; justify-self:stretch!important; text-align:left;/);
  assert.match(css,/\.playlist-song-list \.song-copy > \.song-title-line \{\s*width:100%; display:flex!important;[^}]*justify-content:flex-start!important; gap:7px;/);
  assert.match(css,/\.playlist-song-list \.song-copy > \.song-title-line > \.title15 \{ flex:0 1 auto; width:auto; text-align:left!important; \}/);
  assert.match(css,/body\[data-interface-version="3"\] \.song-copy-two-line \{\s*width:100%; display:flex!important; flex-direction:column; justify-content:center; align-items:stretch!important; justify-self:stretch!important; text-align:left;/);
  assert.match(css,/\.song-copy-two-line > \.song-title-line \{\s*width:100%; display:flex!important;[^}]*justify-content:flex-start!important; gap:7px;/);
});

test('album song card has square outer corners so first and last covers are not clipped',()=>{
  const css=readFileSync(new URL('../src\/css\/app.scss',import.meta.url),'utf8');
  assert.match(css,/\.album-tracks \.card\.song-list \{ border-radius:0; \}/);
});

test('every outside-library marker uses the distinct title tone while dislike keeps priority',()=>{
  const base={title:'Outside song',artist:'Artist',album:'Album',titleTone:'cyan'};
  for(const marker of [{outsideLibrary:true},{gone:true},{unmatched:true},{in_library:0}]) {
    const html=app.renderToStaticMarkup(app.createElement(app.SongListRow,{r:{...base,...marker}}));
    assert.match(html,/title15 ell tone-outside-library/);
  }
  const disliked=app.renderToStaticMarkup(app.createElement(app.SongListRow,{r:{...base,unmatched:true,disliked:true}}));
  assert.match(disliked,/title15 ell tone-muted/);
  assert.doesNotMatch(disliked,/title15 ell tone-outside-library/);
});

test('outside-library metrics no longer render an inline add button',()=>{
  const html=app.renderToStaticMarkup(app.createElement(app.LastfmMetricValues,{scrobbles:100,listeners:20,outsideLibrary:true,addToLibrary:{kind:'song',title:'Song',artist:'Artist'}}));
  assert.doesNotMatch(html,/outside-library-add|role="button"|<button/);
  assert.match(html,/class="lastfm-scrobble-value"[^>]*>100</);
});

test('shared list scrobble values and song durations use the compact 10px size',()=>{
  const css=readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');
  assert.match(css,/\.lastfm-scrobble-value,\s*\.lastfm-listen-ratio \{ font-size:10px!important; \}/);
  assert.match(css,/\.song-duration \{[^}]*font-size:10px!important;/);
  assert.match(css,/body\[data-interface-version="3"\] \.list-display-song \.song-duration,[\s\S]*?\.lastfm-scrobble-value,[\s\S]*?\.lastfm-listen-ratio \{ font-size:10px!important; \}/);
});

test('artist overview hides list positions while full rankings retain them',()=>{
  const r={name:'Artist',rank:2,allTimeRank:15,allTimeChange:-3};
  const overview=app.renderToStaticMarkup(app.createElement(app.ArtistListRow,{r,showListRank:false}));
  const full=app.renderToStaticMarkup(app.createElement(app.ArtistListRow,{r}));
  assert.doesNotMatch(overview,/tile-rank/);
  assert.match(full,/class="tile-rank">2\./);
  for(const html of [overview,full])assert.match(html,/Hạng All time hiện tại: 15; giảm 3 bậc/);
});

test('collection and ordinary song right metrics share the tap-or-hold queue gesture without a separate icon',()=>{
  const r={title:'Song',artist:'Artist',applePid:'AA',metric:'12x',listening:'40m'};
  const right=app.createElement('div',{className:'song-metrics playlist-last-played'},'▷2d');
  const enabled=app.renderToStaticMarkup(app.createElement(app.SongListRow,{r,showPlayNext:true,right}));
  const ordinary=app.renderToStaticMarkup(app.createElement(app.SongListRow,{r}));
  assert.match(enabled,/song-play-next-metric/);
  assert.match(enabled,/aria-label="Phát kế tiếp: Song; nhấn giữ để Phát sau cùng"/);
  assert.match(enabled,/data-shortcut-action="true"/);
  assert.match(enabled,/song-play-next-metric/);
  assert.doesNotMatch(enabled,/class="song-play-next"/);
  assert.match(ordinary,/song-play-next-metric/);
});

test('shared song rows do not render archived tracks',()=>{
  for(const r of [{title:'Com(2)_ARCHIVE'},{title:'Song',album:'MONO Archive_'},{title:'Song',originalAlbum:'archive'}]){
    assert.equal(app.renderToStaticMarkup(app.createElement(app.SongListRow,{r})), '');
  }
});

test('artist full song list uses track artwork then album fallback and excludes archived songs',async()=>{
  app.invalidate(()=>true);
  const tracks=[
    {id:'cover',title:'Song 2',artist:'MONO',album_artist:'MONO',album:'Album',year:1994,in_library:1,library_metadata:JSON.stringify({disc:1,trackNumber:2})},
    {id:'fallback',title:'Song 1',artist:'MONO',album_artist:'MONO',album:'Album',in_library:1,library_metadata:JSON.stringify({disc:1,trackNumber:1})},
    {id:'newer',title:'Newer',artist:'MONO',album:'Newer album',year:2000,in_library:1},
    {id:'hidden',title:'Com(2)_archive',artist:'MONO',album:'Album',in_library:1},
    {id:'hiddenAlbum',title:'Song',artist:'MONO',album:'MONO Archive_',in_library:1},
  ];
  globalThis.fetch=async url=>{
    const u=new URL(url);let body={rows:[]};
    if(u.pathname==='/artist/MONO')body={artist:'MONO',asOf:'2026-10-24',ranks:{at:1},library:{tracks:4,albums:2},allTime:{plays:20,hours:2},logged:{days:3},months:[],weeks:[],topSongs:[]};
    else if(u.pathname==='/library/generation')body={generation:'cover-test'};
    else if(u.pathname==='/library/metadata')body={generation:'cover-test',rows:tracks};
    else if(u.pathname==='/charts/songs')body={rows:[{track_id:'cover',rank:54,plays:3}]};
    else if(u.pathname==='/artwork')body={artists:{'Artist A':'https://example.test/artist.jpg'},tracks:{cover:'https://example.test/track.jpg'},albums:{'MONO\u001fAlbum':'https://example.test/album.jpg','Artist A\u001fAlbum A':'https://example.test/album.jpg'}};
    return Response.json(body);
  };
  const c={p:{...app.BASE},screen:'artist',id:'MONO',set:()=>{},go:()=>{},goTab:()=>{},later:()=>{},ptoast:()=>{}};
  for(let i=0;i<8;i++){app.buildVM(c);await new Promise(setImmediate);}
  const vm=app.buildVM(c);
  assert.deepEqual(vm.artist.allSongs.map(row=>[row.tid,row.img]),[['fallback','https://example.test/album.jpg'],['cover','https://example.test/track.jpg'],['newer','']]);
  assert.equal(vm.artist.trackCount,3);
  assert.deepEqual(vm.artist.allSongs.map(row=>row.year),[1994,1994,2000]);
  assert.equal(vm.artist.allSongs[0].metadata.find(item=>item.title==='Năm phát hành').text,'1994');
  assert.equal(vm.artist.allSongs[1].allTimeRank,54);
  assert.equal(vm.artist.allSongs[0].allTimeRank,undefined);
  const html=app.renderToStaticMarkup(app.createElement(app.SongListRow,{r:vm.artist.allSongs[1]}));
  assert.match(html,/Hạng All time hiện tại: 54/);
});

test('Today retains period statistics but displays Best album after Loved playlists',async()=>{
  app.invalidate(()=>true);
  const date='2026-10-24',paths=[],navigation=[];
  const tracks=[
    ...Array.from({length:4},(_,i)=>({id:`a${i}`,title:`Song ${i}`,artist:'Artist A',album_artist:'Artist A',album:'Album A',duration_s:60})),
    {id:'b',title:'Long song',artist:'Artist B',album_artist:'Artist B',album:'Album B',duration_s:1200},
    {id:'c',title:'Third',artist:'Artist C',album_artist:'Artist C',album:'Album C',duration_s:180},
    {id:'d',title:'Fourth',artist:'Artist D',album_artist:'Artist D',album:'Album D',duration_s:120},
  ];
  const songs=tracks.map(t=>({track_id:t.id,title:t.title,artist:t.artist,plays:t.id.startsWith('a')?10:1,effectivePlays:t.id==='a0'?10.5:(t.id.startsWith('a')?10:1)}));
  const totals={plays:43,effectivePlays:43.5,tracks:7,artists:4,change:0,progressChange:0};
  globalThis.fetch=async url=>{
    const u=new URL(url);paths.push(u.pathname+u.search);
    let body={rows:[]};
    if(u.pathname==='/summary')body={asOf:date,week:totals,month:totals,year:totals,total:{plays:43,effectivePlays:44,songs:7,artists:4,albums:3,genres:2}};
    else if(u.pathname==='/artwork')body={artists:{'Artist A':'https://example.test/artist.jpg'},albums:{'Artist A\u001fAlbum A':'https://example.test/album.jpg'},tracks:{}};
    else if(u.pathname==='/library/generation')body={generation:'27'};
    else if(u.pathname==='/library/metadata')body={generation:'27',rows:tracks};
    else if(u.pathname==='/ratings')body={rows:songs};
    else if(u.pathname==='/overview')body={totals,months:[],byHour:[]};
    else if(u.pathname==='/daily')body={byHour:[],days:[{date,plays:2,effectivePlays:2.5,lastWeek:0}]};
    else if(u.pathname==='/artists/week')body={rows:[{artist:'Artist A',plays:40,effectivePlays:40.5,byDay:[1,2,3,4,5,6,19],byDayEffective:[1,2,3,4,5,6,19.5],topSongByDay:[1,1,2,3,2,4,7]}]};
    else if(u.pathname==='/charts/songs'&&u.searchParams.get('window')==='15d')body={rows:songs};
    else if(u.pathname==='/charts/artists')body={rows:[{artist:'Artist A',rank:u.searchParams.has('asOf')?8:5}]};
    return Response.json(body);
  };
  const c={p:{...app.BASE},screen:'today',id:null,set:()=>{},go:(...args)=>navigation.push(args),goTab:()=>{},later:()=>{},ptoast:()=>{}};
  for(let i=0;i<8;i++){app.buildVM(c);await new Promise(setImmediate);}
  const vm=app.buildVM(c);
  assert.deepEqual(vm.albums.map(a=>[a.title,a.rank,a.plays]),[['Album A',1,'40,5 lượt'],['Album B',2,'1 lượt'],['Album C',3,'1 lượt']],
    'Today album ranking remains effective outside the raw analytics override');
  assert.equal(vm.albums[0].img,'https://example.test/album.jpg');
  assert.equal(vm.albums[0].v,'41m','album ranking duration remains effective outside the raw analytics override');
  vm.albums[0].onTap();
  assert.deepEqual(navigation,[['album',JSON.stringify(['Artist A','Album A'])]]);
  assert.deepEqual([vm.weekTable[0].rank,vm.weekTable[0].rankChange,vm.weekTable[0].total,vm.weekTable[0].titleTone],[5,3,'40','gray']);
  assert.deepEqual(vm.weekTable[0].cells.map(cell=>cell.v),[1,2,3,4,5,6,19]);
  assert.deepEqual(vm.weekTable[0].cells.map(cell=>cell.peak),[1,1,2,3,2,4,7]);
  assert.equal(vm.wk.plays,'43','Today week headline remains raw');
  assert.equal(vm.mo.plays,'43','Today month headline remains raw');
  assert.equal(vm.yr.plays,'43.5','Today year remains effective outside the override');
  assert.equal(vm.at.plays,'44','Today All time remains effective outside the override');
  assert.match(vm.rd.week,/tuần này 2$/,'Today weekly chart readout uses raw day plays');
  assert.equal(vm.top5[0].periodPlays,10.5,'Today ranked song list remains effective');
  const html=app.renderToStaticMarkup(app.createElement(app.TodayScreen,{vm,c}));
  assert.doesNotMatch(html,/Top 3 album · 15 ngày/);
  assert.match(html,/Loved playlist<\/div><button[^>]*>Xem tất cả<\/button>/);
  assert.ok(html.indexOf('Loved playlist')<html.indexOf('Best album'));
  assert.ok(html.includes('Best album'),'configurable section ordering still renders Best album');
  assert.match(html,/class="today-artist-row num/);
  assert.match(html,/grid-template-columns:minmax\(136px,2.6fr\) repeat\(7,minmax\(0,1fr\)\) minmax\(28px,.8fr\)/);
  assert.match(html,/Hạng All time hiện tại: 5; tăng 3 bậc so với hạng tuần trước #8/);
  assert.match(html,/width:44px/);
  assert.match(html,/class="today-artist-identity" style="[^"]*flex-direction:row/);
  assert.match(html,/class="today-artist-name tone-gray"/);
  assert.doesNotMatch(html,/today-artist-days|width:48px/);
  assert.ok(paths.includes('/charts/songs?window=15d&limit=5000'));
  assert.ok(!paths.some(path=>path.startsWith('/overview?scope=15d')));
  const empty=app.renderToStaticMarkup(app.createElement(app.TodayScreen,{vm:{...vm,albums:[]},c}));
  assert.match(empty,/Best album/);
  for(const count of [3,5]){
    const weekTable=Array.from({length:count},(_,i)=>({...vm.weekTable[0],name:`Artist ${i} with a long name`,total:'1.234'}));
    const multiple=app.renderToStaticMarkup(app.createElement(app.TodayScreen,{vm:{...vm,weekTable},c}));
    assert.equal((multiple.match(/class="today-artist-row num/g)||[]).length,Math.min(count,3));
    assert.equal((multiple.match(/class="today-artist-avatar"/g)||[]).length,Math.min(count,3));
  }
});

test('weekly artist data includes the most-played single song for each artist and day',async()=>{
  const env={LASTFM_FROM:'2025-01-01',DB:{prepare(sql){
    return{bind(){return{async all(){
      if(sql.includes('SELECT 1 +'))return{results:[{rank:1,artist:'Artist A',plays:5,hours:1}]};
      if(sql.includes('MAX(n)'))return{results:[{artist:'Artist A',day:'2026-10-19',n:3},{artist:'Artist A',day:'2026-10-20',n:1}]};
      return{results:[{artist:'Artist A',day:'2026-10-19',n:4},{artist:'Artist A',day:'2026-10-20',n:1}]};
    }}}};
  }}};
  const result=await app.artistsThisWeek(env,'2026-10-20',3);
  assert.deepEqual(result.rows[0].byDay,[4,1,null,null,null,null,null]);
  assert.deepEqual(result.rows[0].topSongByDay,[3,1,null,null,null,null,null]);
});

test('saved row rank keeps both ranking shortcuts eligible without song-detail network data',()=>{
  const saved=app.songShortcut({tid:'TR1',title:'Jotun',artist:'In Flames',allTimeRank:43});
  assert.equal(saved.allTimeRank,43);
  assert.equal(app.canFindSongInTop100(saved,null),true);
  assert.equal(app.canFindSongInTop100({...saved,outsideLibrary:true},null),false);
  assert.equal(app.canFindSongInTop100({...saved,allTimeRank:151},null),false);
  assert.equal(app.canFindSongInTop100(saved,{track:{in_library:1},allTime:{rank:151}}),false);
});

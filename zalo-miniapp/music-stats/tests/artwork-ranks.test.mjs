import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({stdin:{contents:`export {recentRankBaseline} from './src/lib/rank-badge-period'; export {applyArtworkRanks} from './src/lib/artwork-ranks'; export {ArtworkRank} from './src/components/artwork-rank'; export {createElement} from 'react'; export {renderToStaticMarkup} from 'react-dom/server';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"production"'}});
Date.now=()=>Date.parse('2026-11-01T00:00:00Z');
const app=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('cover rank stays current All time across periods, playlists and album scopes',()=>{
  const v={top5:[{tid:'TR1',rank:1,change:20}],starUpRows:[{tid:'TR1',currentStars:2,targetStars:3}],periodRows:[{tid:'TR1',rank:7},{tid:'TR2',rank:2}],artist:{songs:[{tid:'TR1',rank:3}]},playlistLibrary:[{id:'TR1'},{id:'TR2'}],albums:[{ak:'Band\u001fAlbum',rank:1}]};
  app.applyArtworkRanks(v,[{track_id:'TR1',rank:54}],[{album_artist:'Band',album:'Album',rank:16}]);
  assert.equal(v.top5[0].allTimeRank,54);
  assert.equal(v.starUpRows[0].allTimeRank,54);
  assert.equal(v.starUpRows[0].targetStars,3);
  assert.equal(v.top5[0].rank,1);
  assert.equal(v.top5[0].change,20);
  assert.equal(v.periodRows[0].allTimeRank,54);
  assert.equal(v.periodRows[1].allTimeRank,undefined);
  assert.equal(v.artist.songs[0].allTimeRank,54);
  assert.equal(v.playlistLibrary[0].allTimeRank,54);
  assert.equal(v.playlistLibrary[1].allTimeRank,undefined);
  assert.equal(v.currentSongRanks.TR1,54);
  assert.equal(v.albums[0].allTimeRank,16);
  app.applyArtworkRanks(v,[{track_id:'TR1',rank:49}]);
  assert.equal(v.top5[0].allTimeRank,49);
  assert.equal(v.albums[0].allTimeRank,undefined);
});
test('unranked covers do not display an index or invalid rank',()=>{
  for(const rank of [undefined,null,0,-1,NaN,1.5])assert.equal(app.renderToStaticMarkup(app.createElement(app.ArtworkRank,{rank})),'');
  const html=app.renderToStaticMarkup(app.createElement(app.ArtworkRank,{rank:54}));
  assert.match(html,/Hạng All time hiện tại: 54/);
  assert.match(html,/>54<\/span>/);
});

test('cover changes compare with the best recorded rank, including unchanged snapshots',()=>{
  const view={periodRows:[{tid:'TR1',rank:1,change:20},{tid:'TR2'},{tid:'TR3'},{tid:'TR4'}],playlistLibrary:[{id:'TR1'}]};
  app.applyArtworkRanks(view,[{track_id:'TR1',rank:170},{track_id:'TR2',rank:41},{track_id:'TR3',rank:60},{track_id:'TR4',rank:368}],[],{
    periods:['T06/26','T07/26','T08/26','T09/26'],rows:[
      {track_id:'TR1',previous:170,history:[{period:'T06/26',rank:240},{period:'T08/26',rank:218},{period:'T09/26',rank:170}]},
      {track_id:'TR2',previous:41,history:[{period:'T06/26',rank:45},{period:'T07/26',rank:39},{period:'T08/26',rank:41},{period:'T09/26',rank:41}]},
      {track_id:'TR3',previous:60,history:[{period:'T06/26',rank:60},{period:'T09/26',rank:60}]},
      {track_id:'TR4',previous:null,history:[{period:'T08/26',rank:0},{period:'T09/26',rank:null}]}
    ]});
  assert.deepEqual(view.periodRows.map(r=>r.allTimeChange),[48,-2,undefined,undefined]);
  assert.equal(view.periodRows[0].change,20);
  assert.equal(view.playlistLibrary[0].allTimeChange,48);
  assert.equal(view.playlistLibrary[0].allTimeComparison,'T08/26');
  assert.deepEqual(view.currentSongComparisons,{TR1:'T08/26',TR2:'T07/26'});
  assert.deepEqual(view.periodRows.map(r=>r.allTimeBestRank),[218,39,undefined,undefined]);
  assert.deepEqual(view.periodRows.map(r=>r.allTimePreviousRank),[218,39,undefined,undefined]);
  assert.equal(view.periodRows[0].allTimePreviousPeriod,'T08/26');
  for(const [rank,change,baseline,comparison] of [[170,48,218,'T08/26'],[170,-2,168,'T07/26']]) {
    const html=app.renderToStaticMarkup(app.createElement(app.ArtworkRank,{rank,change,comparison}));
    const text=html.replace(/<[^>]*>/g,'');
    assert.equal(text,change>0?`${rank}${baseline}`:`${baseline}${rank}`);
    assert.doesNotMatch(text,/[▲▼]/);
    assert.ok(html.includes('>'+baseline+'<'));
    assert.ok(html.includes('artwork-rank-current'));
    assert.ok(html.includes('hạng tốt nhất trước đó #'+(170+change)) && html.includes(comparison));
  }
  app.applyArtworkRanks(view,[{track_id:'TR1',rank:170}]);
  assert.equal(view.periodRows[0].allTimeChange,undefined);
  assert.equal(view.periodRows[0].allTimeComparison,undefined);
  assert.equal(view.periodRows[0].allTimePreviousRank,undefined);
});

test('a changed latest snapshot takes precedence over earlier movements',()=>{
  const view={recent:[{tid:'TR1'}]};
  app.applyArtworkRanks(view,[{track_id:'TR1',rank:59}],[],{periods:['T08/26','T09/26'],rows:[{track_id:'TR1',history:[{period:'T08/26',rank:80},{period:'T09/26',rank:58}]}]});
  assert.equal(view.recent[0].allTimeChange,-1);
  assert.equal(view.recent[0].allTimeComparison,'T09/26');
});

test('unchanged All time ranks show zero movement only when a baseline exists',()=>{
  const html=app.renderToStaticMarkup(app.createElement(app.ArtworkRank,{rank:179,change:0}));
  assert.ok(!html.includes('→0'));
  assert.ok(!html.includes('artwork-rank-change'));
  assert.ok(html.includes('179'));
  const knownMarkup=app.renderToStaticMarkup(app.createElement(app.ArtworkRank,{rank:14,change:0,comparison:'T08/25'}));
  assert.equal(knownMarkup.replace(/<[^>]*>/g,''),'14');
  assert.ok(knownMarkup.includes('T08/25'));
});

test('cover movement compares with the best historical rank other than the current rank',()=>{
  const view={periodRows:[{tid:'TR1'}]};
  app.applyArtworkRanks(view,[{track_id:'TR1',rank:14}],[],{periods:['T01/25','T10/25'],rows:[{track_id:'TR1',best:{period:'T11/25',rank:14},history:[{period:'T01/25',rank:352},{period:'T10/25',rank:15}]}]});
  assert.deepEqual([view.periodRows[0].allTimeChange,view.periodRows[0].allTimeComparison],[1,'T10/25']);
});

test('album covers use the best historical album rank when it is available',()=>{
  const view={albums:[{ak:'Band\u001fAlbum'}],album:{ak:'Band\u001fAlbum',artistAlbums:[{ak:'Band\u001fAlbum'}]},artist:{albums:[{ak:'Band\u001fAlbum'}]}};
  app.applyArtworkRanks(view,[],[{album_artist:'Band',album:'Album',rank:21}],undefined,[],[{key:'Band\u001fAlbum',bestRank:8,bestPeriod:'T04/26'}]);
  assert.deepEqual([view.albums[0].allTimeRank,view.albums[0].allTimeChange,view.albums[0].allTimeComparison],[21,-13,'T04/26']);
  assert.deepEqual([view.album.allTimeRank,view.album.allTimeChange],[21,-13]);
  assert.deepEqual([view.album.artistAlbums[0].allTimeRank,view.album.artistAlbums[0].allTimeChange],[21,-13]);
  assert.deepEqual([view.artist.albums[0].allTimeRank,view.artist.albums[0].allTimeChange],[21,-13]);
});


test('best historical rank matches both requested examples and uses records outside the chart window',()=>{
  const view={recent:[{tid:'down'},{tid:'up'},{tid:'older'}],rising:[{tid:'down'}],risingAll:[{tid:'up'}],album:{songs:[{tid:'older'}]}};
  app.applyArtworkRanks(view,[{track_id:'down',rank:20},{track_id:'up',rank:19},{track_id:'older',rank:20}],[],{
    periods:['T08/26','T09/26'],rows:[
      {track_id:'down',history:[{period:'T09/26',rank:18},{period:'T08/26',rank:19}]},
      {track_id:'up',history:[{period:'T09/26',rank:25},{period:'T08/26',rank:20}]},
      {track_id:'older',best:{rank:12,period:'T01/22'},history:[{period:'T08/26',rank:21},{period:'T09/26',rank:23}]},
    ],
  });
  assert.deepEqual(view.recent.map(r=>[r.allTimeChange,r.allTimeComparison]),[[-2,'T09/26'],[1,'T08/26'],[-8,'T01/22']]);
  assert.equal(view.rising[0].allTimeChange,-2);assert.equal(view.risingAll[0].allTimeChange,1);assert.equal(view.album.songs[0].allTimeChange,-8);
  for(const [rank,change,expected] of [[20,-2,'1820'],[19,1,'1920']]){
    const text=app.renderToStaticMarkup(app.createElement(app.ArtworkRank,{rank,change,comparison:"T09/26"})).replace(/<[^>]*>/g,'');
    assert.equal(text,expected);
    assert.doesNotMatch(text,/[▲▼]/);
  }
});


test('new-record badge hides its previous best beyond three calendar months',()=>{
  const render=comparison=>app.renderToStaticMarkup(app.createElement(app.ArtworkRank,{rank:104,change:292,comparison}));
  for(const comparison of ['T08/26','T09/26','T10/26','2026-08','2026-11-01'])assert.match(render(comparison),/396/);
  for(const comparison of ['T07/26','T09/25','2026-12',undefined,'2024','bad']){
    const html=render(comparison);assert.equal(html.replace(/<[^>]*>/g,''),'104');
    assert.doesNotMatch(html,/396|▲|with-change|tăng/);
  }
  const down=app.renderToStaticMarkup(app.createElement(app.ArtworkRank,{rank:104,change:-50,comparison:'T01/22'}));
  assert.match(down,/54/);assert.doesNotMatch(down,/[▲▼]/);
});

test('the most recent occurrence of the same best rank supplies the badge month',()=>{
  const v={recent:[{tid:'TR1'}]};
  app.applyArtworkRanks(v,[{track_id:'TR1',rank:104}],[],{periods:['T01/26','T09/26'],rows:[{track_id:'TR1',best:{rank:396,period:'T01/26'},history:[{rank:396,period:'T09/26'}]}]});
  assert.equal(v.recent[0].allTimeComparison,'T09/26');
  app.applyArtworkRanks(v,[{track_id:'TR1',rank:104}],[],{periods:['T01/26','T09/26'],rows:[{track_id:'TR1',best:{rank:300,period:'T01/26'},history:[{rank:396,period:'T09/26'}]}]});
  const r=v.recent[0];assert.equal(r.allTimeComparison,'T01/26');
  const html=app.renderToStaticMarkup(app.createElement(app.ArtworkRank,{rank:r.allTimeRank,change:r.allTimeChange,comparison:r.allTimeComparison}));
  assert.equal(html.replace(/<[^>]*>/g,''),'104');
});


test('three-month badge window handles year boundaries',()=>{
  assert.equal(app.recentRankBaseline('T10/25','2026-01-03'),true);
  assert.equal(app.recentRankBaseline('T09/25','2026-01-03'),false);
  assert.equal(app.recentRankBaseline('T02/26','2026-01-03'),false);
});

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {build} from 'esbuild';

const compiled=await build({
  stdin:{contents:`
    export {vn,fmtPlays} from './src/lib/fmt';
    export {effectivePlayCount,effectiveListeningHours} from './src/lib/effective-metrics';
    export {metadataIndex} from './src/lib/metadata';
    export {periodAlbumRanking} from './src/lib/albums';
    export {bonusEventRows} from './src/lib/bonus';
    export {compactPlays} from './src/components/music-metadata';
  `,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
});
const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('play metrics use English separators while ordinary Vietnamese numbers remain unchanged',()=>{
  assert.equal(api.vn(11.5),'11,5');
  assert.equal(api.vn(11),'11');
  assert.equal(api.fmtPlays(.5,{sign:true}),'0.5x');
  assert.equal(api.fmtPlays(11.5),'11.5x');
  assert.equal(api.fmtPlays(1027.5),'1,027.5x');
  assert.equal(api.compactPlays('1.027,5 lượt'),'1,027.5x');
  assert.equal(api.compactPlays('+0,75x'),'0.75x');
  assert.equal(api.compactPlays('1,027x'),'1,027x');
  assert.equal(api.effectivePlayCount({plays:11,effectivePlays:11.5}),11.5);
  assert.equal(api.effectiveListeningHours({hours:1,effectiveDurationMs:5_400_000}),1.5);
});

test('widget preview uses the shared play-count formatter',()=>{
  const widget=readFileSync('src/screens/widget-preview.tsx','utf8');
  assert.match(widget,/fmtPlays\(song\.plays \|\| 0\)/);
  assert.doesNotMatch(widget,/\{song\.plays \|\| 0\}x/);
});

test('metadata and album projections rank and display explicit effective totals while retaining raw audit values',()=>{
  const tracks=[
    {id:'A',title:'A',artist:'Band',album_artist:'Band',album:'Effective',duration_s:200,in_library:1},
    {id:'B',title:'B',artist:'Band',album_artist:'Band',album:'Raw',duration_s:200,in_library:1},
  ];
  const stats={rows:[
    {track_id:'A',plays:1,rawPlays:1,bonusPlays:2,effectivePlays:3,rawDurationMs:200_000,bonusDurationMs:400_000,effectiveDurationMs:600_000},
    {track_id:'B',plays:2,rawPlays:2,bonusPlays:0,effectivePlays:2,rawDurationMs:400_000,bonusDurationMs:0,effectiveDurationMs:400_000},
  ]};
  const index=api.metadataIndex(tracks,stats,{});
  assert.deepEqual([index.tracks.A.rawAllPlays,index.tracks.A.allPlays,index.tracks.A.allHours],[1,3,1/6]);
  const albums=api.periodAlbumRanking(stats.rows,tracks);
  assert.deepEqual(albums.map(row=>[row.name,row.plays,row.seconds]),[['Effective',3,600],['Raw',2,400]]);
});

test('Trend bonus rows keep separate events and exclude disabled contributions only from effective totals',()=>{
  const rows=api.bonusEventRows({settings:{intentional_start:true,daily_loyalty:false},rows:[
    {eventId:'E1',trackId:'TR1',title:'Song',artist:'Artist',ruleType:'intentional_start',awardCompletedAt:'2026-11-28T01:00:00Z',bonusMilliPlays:500,bonusDurationMs:120000},
    {eventId:'E2',trackId:'TR1',title:'Song',artist:'Artist',ruleType:'daily_loyalty',awardCompletedAt:'2026-11-28T02:00:00Z',bonusMilliPlays:250,bonusDurationMs:60000},
  ]});
  assert.equal(rows[0].events.length,2);
  assert.equal(rows[0].bonusPlays,.75);
  assert.equal(rows[0].effectivePlays,.5);
});

test('Trend bonus totals prefer the uncapped aggregate instead of silently summing only 500 audit events',()=>{
  const capped=Array.from({length:500},(_,index)=>({eventId:`E${index}`,trackId:'TR1',title:'Song',artist:'Artist',ruleType:'intentional_start',awardCompletedAt:'2026-11-28T01:00:00Z',bonusMilliPlays:500,bonusDurationMs:1000}));
  const rows=api.bonusEventRows({rows:capped,trackTotals:[{trackId:'TR1',title:'Song',artist:'Artist',latestAwardedAt:'2026-11-28T02:00:00Z',bonusPlays:300,effectivePlays:275.5,bonusDurationMs:600000,effectiveDurationMs:550000}]});
  assert.equal(rows.length,1);
  assert.deepEqual([rows[0].bonusPlays,rows[0].effectivePlays,rows[0].bonusDurationMs,rows[0].effectiveDurationMs],[300,275.5,600000,550000]);
  assert.equal(rows[0].events.length,0);
});

test('bonus UI uses a full standard song row and renders each audit event with its own revoke state',()=>{
  const main=readFileSync(new URL('../src/screens/main.tsx',import.meta.url),'utf8');
  const detail=readFileSync(new URL('../src/screens/detail.tsx',import.meta.url),'utf8');
  const bonus=readFileSync(new URL('../src/lib/bonus.ts',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');
  const vm=readFileSync(new URL('../src/vm.ts',import.meta.url),'utf8');
  assert.match(main,/ListSectionScope sectionKey="trend\.bonus"/);
  assert.match(main,/\{key:'Bonus'[\s\S]*\{key:'Star'[\s\S]*\{key:'Song'[\s\S]*\{key:'Artist'[\s\S]*\{key:'Rank'/);
  assert.match(main,/item\.key==='Star'\?'Rise':item\.key==='Bonus'\?'Bonus'/);
  assert.match(main,/ranking-month-tabs bonus-period-tabs/);
  assert.match(main,/useState<'7d'\|'month'\|'year'\|'all'>\('all'\)/);
  assert.match(main,/right\.bonusPlays-left\.bonusPlays \|\| right\.bonusDurationMs-left\.bonusDurationMs/);
  assert.match(main,/twoLine forceTwoLineArtist showPlayNext/);
  assert.match(main,/album:undefined,albumDisplay:undefined/);
  assert.match(main,/index:undefined,pos:undefined,trackNumber:undefined,track:undefined,track_number:undefined/);
  assert.match(main,/duration_s:duration/);
  assert.match(main,/metadata:\(metadata\|\|\[\]\)\.filter\(item=>item\.title!==['"]Độ dài bài hát['"]\)/);
  assert.match(main,/fmtPlays\(row\.bonusPlays\)/);
  const panel=main.slice(main.indexOf('function BonusPanel'),main.indexOf('export function RankAnalyticsPanel'));
  assert.doesNotMatch(panel,/rank-drop-list-head/);
  assert.doesNotMatch(panel,/fmtPlays\(row\.bonusPlays,\{sign:true\}\)/);
  assert.match(detail,/bonus-event-row/);
  assert.match(detail,/className="bonus-event-copy"/);
  assert.match(detail,/className="pill-outline bonus-event-revoke"/);
  assert.match(detail,/fmtWhen\(awardedAt\)/);
  assert.match(detail,/event\.revokeReason/);
  assert.match(detail,/Thu hồi \$\{bonusRuleLabel\(rule\)\} lúc/);
  assert.doesNotMatch(detail,/LastfmMetadata key=/);
  assert.doesNotMatch(detail,/<Sec>Thưởng<\/Sec>/);
  assert.match(detail,/song-ranking-breakdown/);
  assert.match(detail,/Khoản trừ/);
  assert.match(detail,/Lịch sử thưởng \/ trừ/);
  assert.match(detail,/deductionEvents/);
  assert.match(detail,/counts.deducted\+=inactivity/);
  assert.match(detail,/Thời gian xếp hạng sau các khoản trừ/);
  assert.match(detail,/className="song-detail-header"/);
  assert.doesNotMatch(detail,/\{s\.chg\}/);
  for(const amount of ['0.5x','lần 2 0.3x','lần 3 0.2x','từ lần 4 0.1x','không giới hạn khoảng cách thời gian','bài khác hoàn tất sẽ ngắt chuỗi','0.1x mỗi ngày lịch Việt Nam liên tiếp','ngày thêm thư viện đáng tin cậy','ít nhất 30 ngày','0.2x mỗi ngày lịch Việt Nam liên tiếp','dưới 30 ngày'])assert.match(bonus,new RegExp(amount));
  assert.match(detail,/Tắt quy tắc sẽ giữ lịch sử để đối soát, loại đóng góp khỏi tổng hiệu lực và dừng thưởng mới/);
  assert.match(detail,/Bật lại không truy thưởng cho thời gian đã tắt/);
  assert.match(css,/\.trend-focus-cards \{[^}]*display:flex;[^}]*overflow-x:auto/);
  assert.doesNotMatch(css,/\.trend-focus-cards \{[^}]*display:grid/);
  assert.match(css,/\.bonus-panel > \.card\.song-list \{ margin-inline:var\(--screen-gutter\); \}/);
  assert.match(css,/\.song-detail-header \.ranked-artwork > \.artwork-rank \{[^}]*left:4px;[^}]*right:auto;[^}]*bottom:4px;[^}]*transform:none/);
  assert.match(css,/\.song-bonus-summary \{[^}]*grid-template-columns:minmax\(0,1fr\) auto;[^}]*padding:7px 11px/);
  assert.match(css,/\.song-bonus-summary-counts \{[^}]*display:flex/);
  const shortcuts=readFileSync(new URL('../src/components/shortcuts.tsx',import.meta.url),'utf8');
  assert.match(shortcuts,/plays:detail\?\.allTime\?fmtPlays\(effectivePlayCount\(detail\.allTime\)\):undefined/);
  assert.match(shortcuts,/listening:detail\?\.allTime\?fmtH\(effectiveListeningHours\(detail\.allTime\)\):undefined/);
  assert.match(css,/\.detail-chart-heading-readout-only \.side \{[^}]*display:inline-flex;[^}]*white-space:nowrap/);
  assert.match(css,/\.song-detail-chart-heading \.detail-chart-readout-period,[\s\S]*?color:var\(--text\); opacity:1/);
  assert.match(css,/\.lyrics-toggle > span:first-child \{ color:var\(--text\); opacity:1; \}/);
  assert.match(vm,/const totalPlays = hasProjectedEffectivePlays \? projectedTotalPlays : at \? effectivePlays\(at\) : projectedTotalPlays/);
  assert.match(vm,/totalPlays: playNumber\(totalPlays\)/);
  assert.match(vm,/effectivePlays\(A\.allTime \|\| \{\}\)/);
  assert.match(vm,/checkpoints\?\.\[i\]\?\.rank \?\? histories\.get\(r\.an \|\| r\.tid\)\?\.ranks/);
  assert.match(vm,/const currentPlays=rawToday \? Number\(x\.plays\) \|\| 0 : effectivePlays\(x\)/);
  assert.match(vm,/const v = \(r\.byDay \|\| \[\]\)\[k\]/);
  assert.doesNotMatch(vm,/r\.byDayEffective \|\| r\.byDay/);
  assert.match(vm,/const gs = \(O\.genres \|\| \[\]\)\.slice\(0, 10\), g0 = effectivePlays\(gs\[0\]\)/);
  assert.match(vm,/sub: `\$\{fmtH\(effectiveHours\(r\)\)\} All time`/);
  assert.match(vm,/typeof x === "number" \? x : effectivePlays\(x\)/);
  assert.match(vm,/plays: playNumber\(currentPlays\)/);
  assert.match(vm,/plays: playNumber\(\(Number\(s\.year\.plays\) \|\| 0\)\)/);
  assert.match(vm,/plays: playNumber\(\(Number\(s\.total\.plays\) \|\| 0\)\)/);
});

test('compact bonus rows, song-only glass and included-playlist long press stay scoped',()=>{
  const css=readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');
  const shortcuts=readFileSync(new URL('../src/components/shortcuts.tsx',import.meta.url),'utf8');
  assert.match(css,/\.bonus-event-row \{[^}]*min-height:46px;[^}]*padding:5px 12px/);
  assert.match(css,/\.bonus-event-revoke::before \{[^}]*inset:-6px -4px/,'compact button retains a larger tap target');
  assert.match(css,/\.song-row \.song-artwork > \.thumb:not\(\.has-image\)::before,[\s\S]*?opacity:\.5;[\s\S]*?filter:blur\(3px\)/);
  assert.doesNotMatch(css,/\.album[^\n,{]*\.thumb-fallback-label[^\{]*\{[^}]*display:none/);
  assert.match(shortcuts,/playlists\.map\(playlist=><IncludedPlaylistRow[^>]*playlist=\{playlist\}[^>]*onMenu=\{\(\)=>setPlaylistMenu\(playlist\)\}[^>]*onOpen=\{\(\)=>openPlaylist\(playlist\)\}/);
  assert.match(shortcuts,/playlistMenu&&<PlaylistShortcutSheet playlist=\{playlistMenu\}/);
});


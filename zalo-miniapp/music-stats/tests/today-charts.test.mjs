import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

const result=await build({
  stdin:{contents:`export {charts,sparseChartAxisLabels,ensureLastChartAxisLabel} from './src/vm'; export {chartFontSizeForRenderedPixels,grouped} from './src/lib/charts'; export {BASE} from './src/state'; export {createElement} from 'react'; export {renderToStaticMarkup} from 'react-dom/server';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
});
globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}}};
const app=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));

test('Today charts stay on today and the listening clock has no selectable hours',()=>{
  let changed=false;
  const c={p:{...app.BASE,sel:{week:6,weekHour:22}},screen:'today',id:null,set:()=>{changed=true;}};
  const days=['T2','T3','T4','T5','T6','T7','CN'].map((l,i)=>({l,full:'Ngày '+i,v:[i+1,i+2,i+3]}));
  const vm=app.charts(c,null,null,{week:{def:2,days},weekHours:Array.from({length:24},(_,i)=>i)});
  assert.match(vm.rd.week,/^Ngày 2:/);
  const week=app.renderToStaticMarkup(vm.ch.week);
  const clock=app.renderToStaticMarkup(vm.ch.weekHour);
  assert.equal(changed,false);
  assert.doesNotMatch(week,/cursor:pointer/);
  assert.doesNotMatch(clock,/role="button"|tabindex=|aria-pressed|cursor:pointer/);
  assert.match(clock,/class="stats-chart"/);
});

test('Today chart appends the Vietnam calendar date only to its current-day axis label',()=>{
  const c={p:{...app.BASE,sel:{}},screen:'today',id:null,set:()=>{}};
  const days=['T2','T3','T4','T5','T6','T7','CN'].map((l,i)=>({date:`2026-11-${25+i}`,l,full:'Ngày '+i,v:[i+1,i+2,i+3]}));
  const vm=app.charts(c,null,null,{week:{def:2,days},weekHours:[]});
  const week=app.renderToStaticMarkup(vm.ch.week);
  assert.match(week,/>T4<\/tspan><tspan fill="var\(--text3\)" font-weight="400"> 27\/11<\/tspan>/);
  assert.equal((week.match(/\d{2}\/\d{2}/g)||[]).length,1);
  assert.doesNotMatch(week,/font-size:(?:7|8\.5|9|11|12)/);
});

test('weekly chart count axis uses only whole-number labels',()=>{
  const days=['T2','T3','T4','T5','T6','T7','CN'].map((l,i)=>({l,v:i===0?[20,50,0]:[0,0,0]}));
  const html=app.renderToStaticMarkup(app.grouped(days));
  assert.match(html,/>17<\/text>/);
  assert.match(html,/>34<\/text>/);
  assert.match(html,/>51<\/text>/);
  assert.doesNotMatch(html,/>\d+[,.]\d+<\/text>/);
});

test('monthly chart axes keep the newest month as the final non-colliding tick',()=>{
  const months=Array.from({length:11},(_,index)=>`${String(index+1).padStart(2,'0')}\/26`);
  assert.deepEqual(app.sparseChartAxisLabels(months,4),['01/26','','','','05/26','','','','','','11/26']);
  assert.deepEqual(app.sparseChartAxisLabels(months,5),['01/26','','','','','06/26','','','','','11/26']);
  assert.deepEqual(app.ensureLastChartAxisLabel(['01/26','','','','05/26','','','','11/26','',''], '11/26'),['01/26','','','','05/26','','','','','','11/26']);
});

test('chart-internal text is fixed at a rendered 10px without changing page typography',()=>{
  const appCss=readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');
  const desktopCss=readFileSync(new URL('../src/css/desktop.scss',import.meta.url),'utf8');
  const desktopScreen=readFileSync(new URL('../src/screens/desktop.tsx',import.meta.url),'utf8');
  assert.match(appCss,/\.stats-chart text \{ font-size:var\(--chart-font-size,10px\)!important; \}/);
  assert.doesNotMatch(appCss,/--chart-font-size:\s*(?:7|8|9|12)px/);
  assert.doesNotMatch(desktopCss,/--chart-font-size:\s*(?:7|8|9|12)px/);
  assert.match(desktopScreen,/10\/scale/);
  const view={width:342,height:150}, rendered={width:420,height:184.2105263158};
  const svgUnits=app.chartFontSizeForRenderedPixels(view,rendered);
  assert.ok(Math.abs(svgUnits-8.1428571429)<0.001);
  assert.ok(Math.abs(svgUnits*(rendered.width/view.width)-10)<0.001);
  const stretched=app.chartFontSizeForRenderedPixels({width:100,height:50},{width:300,height:100},false);
  assert.equal(stretched,5);
});

test('Saved Releases keeps horizontal touch panning and the Back glyph shares the label tone',()=>{
  const appCss=readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');
  const discovery=readFileSync(new URL('../src/screens/discovery.tsx',import.meta.url),'utf8');
  const swipeBack=readFileSync(new URL('../src/components/swipe-back.ts',import.meta.url),'utf8');
  assert.match(appCss,/\.new-song-strip,\.new-album-strip,\.new-playlist-strip\s*\{[^}]*touch-action:pan-x pan-y;/);
  assert.match(appCss,/\.new-song-strip\s*\.shortcut-target,\s*\.new-album-strip\s*\.shortcut-target,\s*\.new-playlist-strip\s*\.playlist-tile\s*\{\s*touch-action:pan-x pan-y;\s*\}/);
  assert.match(appCss,/\.shortcut-target\s*\{[\s\S]*?touch-action:\s*pan-y;/);
  assert.match(swipeBack,/node\.scrollWidth\s*>\s*node\.clientWidth\s*&&\s*\/auto\|scroll\/\.test\(style\.overflowX\)/);
  assert.match(appCss,/\.app-header-back-content\s*\{[^}]*color:var\(--text2\)/);
  assert.match(appCss,/\.app-header-back-label\s*\{[^}]*color:var\(--text2\)/);
  assert.equal([...discovery.matchAll(/<HorizontalStrip className=/g)].length,4);
  assert.match(discovery,/Math\.abs\(dx\)>8&&Math\.abs\(dx\)>Math\.abs\(dy\)/);
  assert.match(discovery,/scrollLeft=active\.scrollLeft-dx/);
  assert.match(discovery,/suppressUntil\.current=performance\.now\(\)\+500/);
  assert.match(discovery,/event\.preventDefault\(\);event\.stopPropagation\(\)/);
});

test('song fraction and Stop badges share one raised baseline in every SongTitle consumer',()=>{
  const appCss=readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');
  const metadata=readFileSync(new URL('../src/components/music-metadata.tsx',import.meta.url),'utf8');
  assert.match(appCss,/\.song-ranking-status-slot\s*\{[^}]*align-self:baseline;[^}]*transform:translateY\(-1px\);/);
  assert.match(metadata,/className="song-ranking-badges num"/);
  assert.match(metadata,/song-ranking-badge rank-weight/);
  assert.match(metadata,/className="song-ranking-badge stop-rating"/);
});

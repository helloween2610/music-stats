import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

const compiled=await build({
  stdin:{contents:"export {rememberVisit,previousVisit,backVisit,backDestinationLabel,rememberParent,parentPage,persistedNavigation,parsePersistedNavigation} from './src/lib/navigation';",resolveDir:process.cwd()},
  bundle:true,write:false,format:'esm',platform:'node',
});
const {rememberVisit,previousVisit,backVisit,backDestinationLabel,rememberParent,parentPage,persistedNavigation,parsePersistedNavigation}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('bounded navigation state survives a WebView remount with route history and scroll',()=>{
  const album={screen:'album',id:'["In Flames","The Jester Race"]'};
  const history=rememberVisit(rememberVisit([],{screen:'today'},120),album,860);
  const saved=persistedNavigation(history,{screen:'settings'},44,1_800_000_000_000);
  const restored=parsePersistedNavigation(JSON.stringify(saved),1_800_000_000_500);
  assert.deepEqual(restored?.current,{page:{screen:'settings'},scroll:44});
  assert.equal(restored?.history.length,2);
  assert.deepEqual(backVisit(restored?.history||[],restored?.current.page||{screen:'today'}).target,{page:album,scroll:860});
});

test('old, invalid and transient navigation state cannot replace Today',()=>{
  const old=persistedNavigation([],{screen:'album',id:'["A","B"]'},0,1_700_000_000_000);
  assert.equal(parsePersistedNavigation(old,1_800_000_000_000),null);
  assert.equal(persistedNavigation([],{screen:'search'},0),null);
  assert.equal(parsePersistedNavigation({version:1,savedAt:Date.now(),current:{page:{screen:'album',id:'bad?query'},scroll:0},history:[]}),null);
});

test('chronological visit history crosses sections without same-path loops',()=>{
  let history=[];
  history=rememberVisit(history,{screen:'artist',id:'In Flames'},320);
  history=rememberVisit(history,{screen:'album',id:'In Flames~Whoracle'},860);
  history=rememberVisit(history,{screen:'settings'},0);
  let previous=previousVisit(history,{screen:'today'});
  assert.deepEqual(previous.target,{page:{screen:'settings'},scroll:0});
  previous=previousVisit(previous.history,{screen:'settings'});
  assert.deepEqual(previous.target,{page:{screen:'album',id:'In Flames~Whoracle'},scroll:860});
  const deduped=rememberVisit(rememberVisit([],{screen:'today'},10),{screen:'today'},90);
  assert.deepEqual(deduped,[{page:{screen:'today'},scroll:90}]);
});

test('Back label describes the exact chronological target or direct-entry fallback',()=>{
  const album={screen:'album',id:'["In Flames","Whoracle"]'};
  const history=rememberVisit(rememberVisit([],{screen:'today'},0),album,480);
  const chronological=backVisit(history,{screen:'settings'},{screen:'today'});
  assert.deepEqual(chronological.target,{page:album,scroll:480});
  assert.equal(backDestinationLabel(chronological.target.page),'Whoracle');
  const fallback=backVisit([],{screen:'album',id:'["In Flames","Whoracle"]'},{screen:'artist',id:'In Flames'});
  assert.deepEqual(fallback.target,{page:{screen:'artist',id:'In Flames'},scroll:0});
  assert.equal(backDestinationLabel(fallback.target.page),'In Flames');
  assert.equal(backDestinationLabel({screen:'settings'}),'Cài đặt');
});

test('the same detail keeps an independent Back parent in each section',()=>{
  const album={screen:'album',id:'["In Flames","Whoracle"]'};
  let parents={};
  parents=rememberParent({screen:'artist',id:'In Flames'},album,0,parents);
  parents=rememberParent({screen:'artist',id:'In Flames trend'},album,1,parents);
  assert.deepEqual(parentPage(album,0,parents),{screen:'artist',id:'In Flames'});
  assert.deepEqual(parentPage(album,1,parents),{screen:'artist',id:'In Flames trend'});
  // Existing in-session parent maps remain readable during this source update.
  assert.deepEqual(parentPage({screen:'song',id:'legacy'},0,{'/song/legacy':{screen:'today'}}),{screen:'today'});
});

test('the retired full Loved route opens the shared playlist directory',()=>{
  const layout=readFileSync('src/components/layout.tsx','utf8');
  const main=readFileSync('src/screens/main.tsx','utf8');
  assert.match(layout,/\["\/loved-playlists", "playlists"\]/);
  assert.match(main,/onTap=\{\(\)=>c\.go\('playlists'\)\}/);
  assert.doesNotMatch(main,/function LovedPlaylistsScreen/);
});

test('layout restores Back scroll while every section button opens its root',()=>{
  const source=readFileSync('src/components/layout.tsx','utf8');
  assert.match(source,/const target=TABS\[k\]/);
  assert.match(source,/const targetPath=pathOf\(target\)/);
  assert.match(source,/openTab\(0,true\)/);
  assert.doesNotMatch(source,/\.mac-ipad-content \.sc\.zaui-page'\)\.forEach\(page=>\{\s*page\.scrollTop=0/);
  assert.match(source,/routeScroll\.current\[currentPath\]=currentPage\.scrollTop/);
  assert.match(source,/const settle=setTimeout\(\(\)=>\{/);
  assert.match(source,/Math\.abs\(page\.scrollTop-applied\)>2/);
  assert.match(source,/\},350\)/);
  assert.match(source,/pendingSectionScroll.current=\{path:location.pathname,top:0\}/);
  assert.match(source,/<Page key=\{viewKey\}[\s\S]*?restoreScroll=\{false\}/);
  assert.match(source,/backVisit\(visitHistory\.current,\{screen,id\},!isTab\?parentPage/);
  assert.match(source,/pendingHistoryBack\.current=targetPath/);
  assert.match(source,/showBackIcon=\{canBack\}/);
  assert.match(source,/backIcon=\{canBack\?<span className="app-header-back-content"/);
  assert.match(source,/className=\{`app-header app-header-current-title-hidden/);
  assert.match(source,/MAC_DESKTOP&&!immersive&&<DesktopHeader[\s\S]*?back=\{canBack\?back:undefined\}/);
  assert.match(source,/backLabel=\{backLabel\}[\s\S]*?showTitle=\{false\}/);
  assert.match(source,/navigationType===NavigationType\.Pop/);
  assert.match(source,/for\(let cursor=visitHistory\.current\.length-1;cursor>=0;cursor-=1\)/);
  assert.match(source,/parsePersistedNavigation\(localStorage\.getItem\(NAVIGATION_STORAGE_KEY\)\)/);
  assert.match(source,/persistedNavigation\(visitHistory\.current,current,scroll\)/);
  assert.match(source,/window\.addEventListener\('pagehide',save\)/);
});

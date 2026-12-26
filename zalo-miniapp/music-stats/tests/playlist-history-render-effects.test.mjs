import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Execute the production hook sections with React-style dependency comparisons.
// Hidden routes can retain different library snapshots; a history event must
// refresh badges without persisting either snapshot again.
function harness(code) {
  let slots=[],cursor=0,effects=[],writes=0,reads=0;
  const changed=(a,b)=>!a || a.length!==b.length || a.some((v,i)=>!Object.is(v,b[i]));
  const useEffect=(fn,deps)=>{const i=cursor++;if(changed(slots[i]?.deps,deps)){effects.push(fn);slots[i]={deps};}};
  const useMemo=(fn,deps)=>{const i=cursor++;if(changed(slots[i]?.deps,deps))slots[i]={deps,value:fn()};return slots[i].value;};
  const build=(snapshot,library,limit,excludes,save)=>{if(save)writes++;else reads++;return [];};
  const run=new Function('useEffect','useMemo','buildPlaylistRankRows','buildPlaylistPeriodRows','input',`const {snapshot,data,rankLibrary,rankExcludes,historyVersion,periodRows,rankingFormula='default'}=input;const enabled=true,saveHistory=true,limit=10;${code}`);
  return {render(input){cursor=0;effects=[];run(useEffect,useMemo,build,build,input);effects.forEach(fn=>fn());},counts:()=>({writes,reads})};
}
for(const screen of ['main','playlists'])test(`${screen}: history notification redraws but does not re-save stale ranking inputs`,async()=>{
 const source=await readFile(`src/screens/${screen}.tsx`,'utf8');
 const start=screen==='main'?source.indexOf('  // History notifications only redraw badges.'):source.indexOf('  useEffect(()=>{\n    if(data)buildPlaylistRankRows');
 const end=source.indexOf(screen==='main'?'  const exclude=':'  const rankById=',start);
 assert.ok(start>=0 && end>start);
 const h=harness(source.slice(start,end));
 const a={snapshot:{},data:{playlists:[]},rankLibrary:[{plays:1}],rankExcludes:new Set(),historyVersion:0};
 h.render(a);assert.equal(h.counts().writes,1);
 for(let i=1;i<30;i++)h.render({...a,historyVersion:i});
 assert.equal(h.counts().writes,1,'history/badge refresh must not cause another save');
 assert.equal(h.counts().reads,30,'history updates still redraw the ranking');
 h.render({...a,rankLibrary:[{plays:2}],historyVersion:30});
 assert.equal(h.counts().writes,2,'real library update still saves history');
});

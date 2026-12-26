import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {transform} from 'esbuild';

for(const name of ['audio-vu','audio-spectrum'])test(`${name}: paused animation settles, resumes and cleans up`,async()=>{
 const source=await readFile(`src/components/${name}.tsx`,'utf8');
 const effect=source.match(/useEffect\(\(\)=>\{\n    let frame[\s\S]*?\},\[data,playing\]\);/)[0];
 let cleanup,seq=0,at=0;const frames=new Map(),events=new Map();
 const clock={current:{elapsed:1,at:0,playing:false}};
 const data={duration:100,interval:.1,rms:[[1],[1]],levels:[[],[]],frequencies:[100,200]};
 const node={setAttribute(){}};
 const code=(await transform(effect,{loader:'ts'})).code;
 const mount=()=>new Function('useEffect','data','playing','clock','levelsRef','needles','bars','performance','document','requestAnimationFrame','cancelAnimationFrame','nativeMeterElapsed','spectrumFrame','spectrumRelease',code)(
  fn=>{cleanup=fn();},data,clock.current.playing,clock,{current:[1,1]},{current:[node,node]},{current:[[node,node],[node,node]]},
  {now:()=>at},{hidden:false,addEventListener:(k,v)=>events.set(k,v),removeEventListener:k=>events.delete(k)},
  fn=>{frames.set(++seq,fn);return seq;},id=>frames.delete(id),()=>null,(_d,_c,_s,p)=>p?[1,1]:[0,0],t=>t);
 const step=()=>{at+=16;const batch=[...frames.values()];frames.clear();batch.forEach(fn=>fn(at));};
 mount();for(let i=0;i<300&&frames.size;i++)step();assert.equal(frames.size,0,'paused must stop scheduling frames');
 cleanup();clock.current.playing=true;mount();for(let i=0;i<10;i++)step();assert.equal(frames.size,1,'play must restart');
 cleanup();assert.equal(frames.size,0);assert.equal(events.size,0);
});

test('playlist polling skips unchanged snapshots and cleans up deferred refresh',async()=>{
 const source=await readFile('src/screens/playlists.tsx','utf8');
 const effect=source.match(/useEffect\(\(\)=>\{\n    let active=true,pending=false;[\s\S]*?\},\[playlist\?\.id,grouped\]\);/)[0];
 const code=(await transform(effect,{loader:'tsx'})).code;
 let cleanup,interval,reads=0,updates=0,next=[{persistentID:'ABC',title:'Song'}],delayed;
 let now=10000;
 const events=new Map();
 const window={setInterval:(fn,ms)=>{interval=fn;assert.equal(ms,30000);return 1;},clearInterval:()=>{},addEventListener:(k,v)=>events.set(k,v),removeEventListener:k=>events.delete(k)};
 new Function('useEffect','IOS_APP','MAC_APP','playlist','grouped','document','window','loadNativePlaylistTracksInNativeApp','setNativeTracks','setNativePlaybackStarts','loadPreviewNativePlaybackStarts','nativeTrackKey','NATIVE_PLAYBACK_CHANGED_EVENT','setTimeout','clearTimeout','playerDiagnostic','Date',code)(
 fn=>{cleanup=fn();},true,false,{id:'1',items:['ABC']},false,{hidden:false,addEventListener(){},removeEventListener(){}},window,
 async()=>{reads++;return next;},()=>updates++,()=>{},()=>({}),v=>v,'playback',fn=>{delayed=fn;return 1;},()=>{delayed=null;},()=>{},{now:()=>now});
 await new Promise(setImmediate);assert.equal(updates,2);
 now+=1000;interval();await new Promise(setImmediate);assert.equal(updates,2,'same snapshot cannot rerender');
 next=[{persistentID:'ABC',title:'Changed'}];now+=1000;interval();await new Promise(setImmediate);assert.equal(updates,3);
 const beforeBurst=reads;events.get('playback')({detail:{}});events.get('playback')({detail:{}});assert.equal(reads,beforeBurst,'playback burst must defer reads');now+=1000;delayed();await new Promise(setImmediate);assert.equal(reads,beforeBurst+1);events.get('playback')({detail:{}});const late=delayed;cleanup();const before=reads;late();assert.equal(reads,before,'unmounted timer cannot read');assert.equal(delayed,null);
});

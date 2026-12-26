import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const src=readFileSync('src/components/shortcuts.tsx','utf8');
const component=src.slice(src.indexOf('export function FromHereActions'),src.indexOf('async function enqueueShortcutTrack'));
const compiled=await build({stdin:{contents:`
import {createPlayNextMetricGesture} from './src/lib/play-next-metric-gesture';
let state=false,cleanups=[];
const useState=()=>[state,v=>{state=v;}],useRef=v=>({current:v}),useEffect=fn=>{const cleanup=fn();if(cleanup)cleanups.push(cleanup);};
const window={addEventListener(){},removeEventListener(){}};
const React={createElement:(type,props,...children)=>({type,props:props||{},children})};
const ShortcutIconLabel=()=>null;
${component}
export function reset(){cleanups.forEach(fn=>fn());cleanups=[];state=false;}
export function expanded(){return state;}
`,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node'});
const app=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const event={isPrimary:true,button:0,clientX:10,clientY:10,preventDefault(){},stopPropagation(){}};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('collapsed tap plays once; hold expands without playback or trailing click',async()=>{
 let plays=0;
 const button=()=>app.FromHereActions({label:'Source',disabled:false,onPlay:()=>plays++,onShuffle(){},onLast(){}}).children[0].props;
 let b=button();b.onPointerDown(event);b.onPointerUp();b.onClick(event);
 assert.equal(app.expanded(),false);assert.equal(plays,1);app.reset();plays=0;
 b=button();b.onPointerDown(event);await delay(530);b.onPointerUp();b.onClick(event);
 assert.equal(plays,0);assert.equal(app.expanded(),true);app.reset();
});
test('movement, cancellation and disposal prevent hold playback',async()=>{
 for(const action of ['move','cancel','dispose']){
 let plays=0;
 const b=app.FromHereActions({label:'Source',disabled:false,onPlay:()=>plays++,onShuffle(){},onLast(){}}).children[0].props;
 b.onPointerDown(event);
 if(action==='move')b.onPointerMove({...event,clientX:50});
 if(action==='cancel')b.onPointerCancel();
 if(action==='dispose')app.reset();
 await delay(530);assert.equal(plays,0);app.reset();
 }
});
test('touch release followed by pointerleave still plays once on click',()=>{
 let plays=0;
 const b=app.FromHereActions({label:'Eclipse',disabled:false,onPlay:()=>plays++,onShuffle(){},onLast(){}}).children[0].props;
 b.onPointerDown({...event,pointerType:'touch'});b.onPointerUp();b.onPointerLeave();b.onClick(event);
 assert.equal(plays,1);app.reset();
});
test('leaving while pressed cancels the tap',()=>{
 let plays=0;
 const b=app.FromHereActions({label:'Eclipse',disabled:false,onPlay:()=>plays++,onShuffle(){},onLast(){}}).children[0].props;
 b.onPointerDown(event);b.onPointerLeave();b.onPointerUp();b.onClick(event);
 assert.equal(plays,0);app.reset();
});

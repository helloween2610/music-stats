import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
async function load(entry,extra='') {
 const result=await build({stdin:{contents:(await readFile(entry,'utf8'))+'\n'+extra,resolveDir:process.cwd()+'/'+entry.slice(0,entry.lastIndexOf('/')),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
 return import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
}
test('unchanged large cache replies avoid serialized copies and writes, changed data still persists',async()=>{
 const {LastGoodStore}=await load('src/lib/last-good.ts');
 let writes=0;const store=new LastGoodStore('test',{getItem:()=>null,setItem:()=>writes++},8_000_000);
 const data={rows:Array.from({length:5000},(_,i)=>({id:i,title:'track '+i,history:[1,2,3],metadata:{album:'album',artist:'artist'}}))};
 store.set('library',data,1);const copy=structuredClone(data);
 const stringify=JSON.stringify;let serialized=0;JSON.stringify=(...args)=>{serialized++;return stringify(...args)};
 try{for(let i=0;i<50;i++)store.set('library',copy,2);assert.equal(serialized,0);assert.equal(writes,1)}finally{JSON.stringify=stringify}
 copy.rows[4999].history[2]=4;store.set('library',copy,3);assert.equal(writes,2);assert.equal(store.get('library').data.rows[4999].history[2],4);
});
test('comparison preserves JSON custom-object behavior and detects nested changes',async()=>{
 const {sameCachedData}=await load('src/lib/last-good.ts');
 assert.equal(sameCachedData({date:new Date(0)},{date:new Date(0)}),true);
 assert.equal(sameCachedData({a:[1,null]},{a:[1,2]}),false);
 assert.equal(sameCachedData({a:1,b:2},{b:2,a:1}),false);
 const a={};a.self=a;const b={};b.self=b;assert.equal(sameCachedData(a,b),false);
});
test('playlist canvases and decoded bitmap release after successful encode and failures',async()=>{
 globalThis.window={localStorage:{getItem:()=>null}};
 const {buildPlaylistTile}=await load('src/lib/playlist-cover-artwork.ts','export {buildPlaylistTile};');
 for(const mode of ['success','draw-failure','encode-failure']){
  let closed=0;const canvases=[];
  globalThis.createImageBitmap=async()=>({width:512,height:512,close(){closed++}});
  const context={drawImage(){if(mode==='draw-failure')throw Error('draw');},save(){},restore(){},translate(){},scale(){},getImageData:()=>({data:new Uint8ClampedArray(512*143*4)}),putImageData(){},fillRect(){},createLinearGradient:()=>({addColorStop(){}})};
  globalThis.document={createElement(){const c={width:0,height:0,getContext:()=>context,toBlob(callback){assert.equal(c.width,512);queueMicrotask(()=>callback(mode==='encode-failure'?null:new Blob(['ok'])))}};canvases.push(c);return c;}};
  if(mode==='success')assert.ok(await buildPlaylistTile(new Blob(['source'])));else await assert.rejects(buildPlaylistTile(new Blob(['source'])));
  assert.equal(closed,1);assert.ok(canvases.every(c=>c.width===0&&c.height===0));
 }
});
test('waveform palettes bound both restored and newly visited tracks in RAM',async()=>{
 const source=await readFile('src/components/native-player.tsx','utf8');
 const code=source.slice(source.indexOf("const WAVEFORM_PALETTE_STORAGE="),source.indexOf('export function applyAmbientPlaylistPalette'));
 const {outputFiles}=await build({stdin:{contents:code+'\nexport {hydrateWaveformPaletteCache,rememberWaveformPalette,waveformPaletteCache};',loader:'ts'},write:false,format:'esm'});
 const stored=Object.fromEntries(Array.from({length:200},(_,i)=>['old'+i,['a','b','c']]));let saved;
 globalThis.localStorage={getItem:()=>JSON.stringify(stored),setItem:(_,v)=>saved=JSON.parse(v)};
 const m=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
 m.hydrateWaveformPaletteCache();assert.equal(m.waveformPaletteCache.size,80);
 for(let i=0;i<500;i++)m.rememberWaveformPalette('new'+i,['a','b','c']);
 assert.equal(m.waveformPaletteCache.size,80);assert.equal(Object.keys(saved).length,80);assert.equal(m.waveformPaletteCache.has('new0'),false);assert.equal(m.waveformPaletteCache.has('new499'),true);
});
test('diagnostic registry is bounded, numeric-only and does not retain payloads',async()=>{
 const m=await load('src/lib/memory-diagnostics.ts');
 for(let i=0;i<100;i++){const c=m.memoryCounters('test');c.entries=i;c.bad=Infinity;}
 const s=m.memoryDiagnosticSnapshot();assert.equal(Object.keys(s).length,32);assert.ok(Object.values(s).every(v=>!('bad' in v)));
 m.registerMemoryProbe('throws',()=>{throw Error('ignore')});assert.doesNotThrow(()=>m.memoryDiagnosticSnapshot());
});
test('quota failures back off before serialization, retain latest memory and recover on retry or smaller data',async()=>{
 const {LastGoodStore}=await load('src/lib/last-good.ts');let attempts=0,blocked=true,now=1000;const originalNow=Date.now;Date.now=()=>now;
 const store=new LastGoodStore('quota',{getItem:()=>null,setItem(){attempts++;if(blocked)throw Object.assign(Error('full'),{name:'QuotaExceededError'})}},1_000_000);
 try{
  store.set('data',{text:'x'.repeat(1000),version:0});
  for(let i=1;i<=100;i++)store.set('data',{text:'x'.repeat(1000),version:i});
  assert.equal(attempts,1);assert.equal(store.get('data').data.version,100);
  now+=30001;store.set('data',{text:'x'.repeat(1000),version:101});assert.equal(attempts,2);
  blocked=false;store.set('data',{text:'small',version:102});assert.equal(attempts,3);
  store.set('data',{text:'recovered',version:103});assert.equal(attempts,4);
 }finally{Date.now=originalNow}
});

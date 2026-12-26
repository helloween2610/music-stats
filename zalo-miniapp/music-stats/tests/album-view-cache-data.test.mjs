import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
globalThis.window={localStorage:{getItem:()=>null,setItem(){}},addEventListener(){},dispatchEvent(){}};
const {outputFiles}=await build({stdin:{contents:"export * from './src/lib/view-cache-data'; export {albumView} from './src/lib/albums';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
const {cacheableViewData,albumView}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('saved album keeps equivalent totals, artist tone and borrowed edition plays without unrelated catalog rows',()=>{
 const tracks=[{id:'a',title:'Song 2.0',artist:'Band',album:'Album',duration_s:240,in_library:1},{id:'b',title:'Song',artist:'Band',album:'Earlier',duration_s:240,in_library:1},...Array.from({length:1000},(_,i)=>({id:'x'+i,title:'Other',artist:'Other',album:'Other',duration_s:240,in_library:1}))];
 const stats={rows:tracks.map(t=>({track_id:t.id,plays:t.id==='a'?0:100}))};
 const data={albumTracks:tracks,albumStats:stats,metadataRows:tracks,metadataStats:stats,localMetadataRows:tracks,aw:{albums:{}}};
 const id=JSON.stringify(['Band','Album']);const compact=cacheableViewData(data,'album',id);
 assert.equal(compact.albumTracks.length,2);assert.equal(compact.albumStats.rows.length,2);assert.equal(compact.metadataRows,undefined);assert.equal(compact.localMetadataRows,undefined);assert.equal(data.albumTracks.length,1002);
 const view=(d)=>JSON.parse(JSON.stringify(albumView(id,d.albumTracks,d.albumStats,{},[],{},'2026-12-08',()=>{})));
 assert.deepEqual(view(compact),view(data));
 const again=cacheableViewData(data,'album',JSON.stringify(['Band','Earlier']));
 assert.equal(again.albumTracks,compact.albumTracks);assert.equal(again.albumStats,compact.albumStats);
 assert.ok(JSON.stringify(compact).length<JSON.stringify(data).length/100);
 const next=cacheableViewData({...data,albumStats:{rows:[{track_id:'a',plays:5}]}},'album',id);
 assert.equal(next.albumStats.rows[0].plays,5);assert.notEqual(next.albumStats,compact.albumStats);
});
test('non-album cache keeps existing fields and skips only the canonical metadata payloads',()=>{
 const data={albumTracks:[{id:'a'}],albumStats:{rows:[]},metadataRows:[],foo:{rows:[1]}};
 const saved=cacheableViewData(data,'today',null);
 assert.equal(saved.foo,data.foo);assert.equal(saved.albumTracks,data.albumTracks);assert.equal(saved.metadataRows,undefined);
});

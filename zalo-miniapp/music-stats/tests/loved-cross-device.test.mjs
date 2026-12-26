import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}},addEventListener:()=>{},dispatchEvent:()=>{},location:{pathname:'/',search:''}};
const b=await build({entryPoints:['src/lib/playlists.ts'],bundle:true,write:false,platform:'node',format:'esm',alias:{'@':'./src'},define:{'import.meta.env':'{ "VITE_IOS_APP":"true" }'}});
const api=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
const pl=(id,name,favourite=false)=>({id,name,favourite,folder:'F',path:'F',items:[]});
test('snapshot hints cannot insert favorites before explicit store migration',()=>{
 const rows=[pl('5EBCFB280F6D9750','Dragonforce Plt',true),pl('phone-new-id','01 INSTRU METAL Collect'),pl('native-extra','Other',true)];
 assert.deepEqual(api.lovedPlaylists({playlists:rows},new Set(['native-extra'])).map(x=>x.name),['01 INSTRU METAL Collect']);
});
test('shared activity gives both device aliases the same timestamp without local recency fallback',()=>{
 const rows=[{name:'01 INSTRU METAL Collect',lastPlayedAt:123,aliases:[{deviceId:'mac',platform:'mac',localId:'mac-id'},{deviceId:'phone',platform:'ios',localId:'phone-id'}]}];
 assert.equal(api.sharedPlaylistLastPlayed(pl('mac-id','01 INSTRU METAL Collect'),rows),123000);
 assert.equal(api.sharedPlaylistLastPlayed(pl('phone-id','01 INSTRU METAL Collect'),rows),123000);
 assert.equal(api.sharedPlaylistLastPlayed(pl('unknown','Unknown'),rows),0);
});

test('migration imports real favorite IDs, never arbitrary name hints or explicit removals',()=>{
 const dragon=pl('29387420','Dragonforce Plt');
 const other=pl('123','Other');
 assert.deepEqual(api.legacyFavoriteCandidates({playlists:[dragon,other]},new Set(['29387420','name:other']),[]),[dragon]);
 const removed=[{ids:['29387420'],name:'Dragonforce Plt',nameKey:'dragonforce plt',favorite:{value:false,updatedAt:2000,deviceId:'mac',commandId:'remove'}}];
 assert.deepEqual(api.legacyFavoriteCandidates({playlists:[dragon]},new Set(['29387420']),removed),[]);
});
test('favorites sort only by last play; adding or migrating favorites never manufactures activity',()=>{
 const p=pl('new','Vision of Atlantis Plt');
 const prefs=[{ids:['new'],name:p.name,nameKey:'vision of atlantis plt',favorite:{value:true,updatedAt:3000,deviceId:'ios',commandId:'add'}}];
 assert.equal(api.lovedPlaylistSortTime(p,0,prefs),0);
 assert.equal(api.lovedPlaylistSortTime(p,4000,prefs),4000);
 assert.equal(api.lovedPlaylistSortTime(p,2000,prefs),2000);
 assert.equal(api.lovedPlaylistSortTime(p,NaN,prefs),0);
 prefs[0].favorite.updatedAt=1;
 assert.equal(api.lovedPlaylistSortTime(p,0,prefs),0);
});

test('fresh durable local playlist usage wins while server projection catches up',()=>{
 const row={...pl('phone-id','Tender Waves'),usageLastPlayedAt:200};
 const remote=[{name:row.name,lastPlayedAt:123,aliases:[{localId:row.id}]}];
 assert.equal(api.sharedPlaylistLastPlayed(row,remote),200000);
 assert.equal(api.sharedPlaylistLastPlayed(row,[]),200000);
 assert.equal(api.sharedPlaylistLastPlayed({...row,usageLastPlayedAt:100},remote),123000);
});


test('activity-only refresh updates cross-device LP without accepting rank/formula fields',()=>{
 const rows=[{name:'Epic Seas',lastPlayedAt:200,aliases:[{deviceId:'mac',platform:'mac',localId:'mac-epic'},{deviceId:'phone',platform:'ios',localId:'phone-epic'}]}];
 api.applyPlaylistActivity({playlistActivity:rows,rows:[{rank:999,score:999}],formula:{bad:true}});
 assert.equal(api.sharedPlaylistLastPlayed(pl('mac-epic','Epic Seas')),200000);
 assert.equal(api.sharedPlaylistLastPlayed(pl('phone-epic','Epic Seas')),200000);
});

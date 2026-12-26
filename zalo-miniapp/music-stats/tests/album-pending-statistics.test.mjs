import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
globalThis.window={location:{pathname:'/',search:''},localStorage:{getItem:()=>null,setItem:()=>{}},addEventListener:()=>{}};
const result=await build({stdin:{contents:"export {reconcileLocalLibraryMetadata} from './src/lib/local-library'; export {rankedAlbums} from './src/lib/album-ranking';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',define:{'import.meta.env':'{}'}});
const app=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const owned={id:'TR1',title:'Existing',artist:'Band',album_artist:'Band',album:'Album',duration_s:2700,in_library:1,apple_pid:'AAAA'};
const fresh={...owned,id:'BBBB',apple_pid:'BBBB',title:'New song',album:'New album',apple_plays:500};
const stats=[{track_id:'TR1',plays:8}];
test('device-only additions do not erase Top albums or invent plays from Apple counters',()=>{
 const tracks=app.reconcileLocalLibraryMetadata([owned],[owned,fresh]);
 assert.equal(tracks.length,2);
 assert.equal(tracks[1].statisticsPending,true);
 assert.deepEqual(app.rankedAlbums(stats,tracks,'Giờ nghe',true),app.rankedAlbums(stats,[owned],'Giờ nghe',true));
 assert.equal(app.rankedAlbums(stats,tracks,'Lượt',true).length,1);
});
test('canonical statistics arriving promotes the new album normally',()=>{
 const canonical={...fresh,id:'TR2'};
 const tracks=app.reconcileLocalLibraryMetadata([owned,canonical],[owned,fresh]);
 assert.equal(tracks.some(t=>t.statisticsPending),false);
 assert.equal(app.rankedAlbums([...stats,{track_id:'TR2',plays:10}],tracks,'Giờ nghe',true).length,2);
 assert.equal(app.rankedAlbums(stats,tracks,'Giờ nghe',true).length,0,'missing canonical statistics still fails closed');
});

test('canonical added date wins over older device import date, with native fallback',()=>{
 const canonical={...owned,date_added:'2026-12-06T11:46'};
 const native={...owned,id:'D2B24C8092C0E177',apple_pid:'D2B24C8092C0E177',date_added:'2024-04-22T07:09:20Z'};
 assert.equal(app.reconcileLocalLibraryMetadata([canonical],[native])[0].date_added,canonical.date_added);
 assert.equal(app.reconcileLocalLibraryMetadata([owned],[native])[0].date_added,native.date_added);
 const added=app.reconcileLocalLibraryMetadata([owned],[{...fresh,date_added:native.date_added}]).find(t=>t.title===fresh.title);
 assert.equal(added.date_added,native.date_added);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/listening-plan-random.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {chooseListeningPlanGroup,shuffleListeningPlanSongs}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const items=[{kind:'playlist',id:'p',title:'P'},{kind:'album',artist:'A',title:'Album'},...Array.from({length:10},(_,i)=>({kind:'song',applePid:String(i),title:String(i)}))];
test('each nonempty kind gets equal probability regardless of song count',()=>{
 assert.equal(chooseListeningPlanGroup(items,()=>0).kind,'playlist');
 assert.equal(chooseListeningPlanGroup(items,()=>.4).kind,'album');
 assert.equal(chooseListeningPlanGroup(items,()=>.9).items.length,10);
 assert.equal(chooseListeningPlanGroup([],()=>0),null);
 assert.equal(chooseListeningPlanGroup(items.slice(2),()=>0).items.length,10);
});
test('songs are deduplicated and shuffle can change first song while retaining all songs',()=>{
 const songs=chooseListeningPlanGroup([...items.slice(2),items[2]],()=>0).items;
 assert.equal(songs.length,10);
 const shuffled=shuffleListeningPlanSongs(songs,()=>0);
 assert.notEqual(shuffled[0],songs[0]);
 assert.deepEqual(new Set(shuffled),new Set(songs));
});

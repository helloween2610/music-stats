import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transform} from 'esbuild';
const source=readFileSync('src/lib/playlists.ts','utf8');
const part=source.slice(source.indexOf('function playlistUnnumberedName('),source.indexOf('function hybridPlaylistStats('));
const {code}=await transform(part,{loader:'ts'});
function match(names,remote){
 const scope={canonicalPlaylistRanks:{rows:remote},playlistPreferenceDeviceId:()=> 'test',normalizedPlaylistId:String,
 foldedPlaylistText:v=>String(v).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim(),
 playlistRankExcluded:()=>false,playlistRankUserExcluded:()=>false,playlistLastPlayedSeconds:()=>0,
 playlistRankRowFromStats:(r,rank)=>({name:r.playlist.name,rank})};
 return new Function('scope','stats',`with(scope){${code};return globalPlaylistRankRows(stats);}`)(scope,{rows:names.map((name,i)=>({playlist:{name,id:String(i)}}))});
}
test('iPhone Sweet Vocal retains canonical rank2 despite a numeric folder prefix on Mac',()=>{
 assert.deepEqual(match(['Sweet Vocal'],[{name:'04.3 Sweet Vocal',nameKey:'04 3 sweet vocal',rank:2,score:10}]),[{name:'Sweet Vocal',rank:2}]);
});
test('numeric prefix fallback rejects ambiguous local or canonical names',()=>{
 assert.deepEqual(match(['Sweet Vocal','04.3 Sweet Vocal'],[{name:'06.2 Sweet Vocal',nameKey:'06 2 sweet vocal',rank:2}]),[]);
 assert.deepEqual(match(['Sweet Vocal'],[{name:'04.3 Sweet Vocal',nameKey:'04 3 sweet vocal',rank:2},{name:'06.2 Sweet Vocal',nameKey:'06 2 sweet vocal',rank:3}]),[]);
});
const schedule=source.slice(source.indexOf('function schedulePlaylistRankProjection('),source.indexOf('function canUseLocalStorage('));
const compiled=(await transform(schedule,{loader:'ts'})).code;
test('rendering cached or empty startup data never schedules a projection upload',()=>{
 for(const [authorized,rows,expected] of [[false,[{}],0],[true,[],0],[true,[{}],1]]){
  let calls=0;const scope={IOS_APP:true,MAC_APP:false,CAN_WRITE:true,DATA_SOURCE:'Server',playlistProjectionAuthorized:authorized,pendingPlaylistProjection:null,lastPlaylistProjectionRevision:'',playlistProjectionTimer:null,setTimeout:()=>{calls++;return 1},clearTimeout:()=>{}};
  new Function('scope','payload',`with(scope){${compiled};schedulePlaylistRankProjection(payload);}`)(scope,{revision:'new',rows});assert.equal(calls,expected);
 }
});
const hydration=source.slice(source.indexOf('  if(!snapshot || !library?.length){',source.indexOf('function playlistStatsResult(')),source.indexOf('  const base=playlistStatsKey',source.indexOf('function playlistStatsResult(')));
const hydrationCode=(await transform(hydration,{loader:'ts'})).code;
test('temporary missing library keeps warm playlist badges without uploading/recomputing',()=>{
 const rows=[{playlist:{id:'one'},trackCount:3}];
 const read=new Function('IOS_APP','MAC_APP','playlistStatsCache','localStorage','snapshot','library','useRecency',hydrationCode);
 assert.equal(read(true,false,new Map([['saved|0',rows]]),{},null,undefined,false).rows,rows);
 const saved=read(true,false,new Map(),{getItem:()=>JSON.stringify({base:'saved',rows})},null,undefined,false);
 assert.deepEqual(saved.rows,rows);
});

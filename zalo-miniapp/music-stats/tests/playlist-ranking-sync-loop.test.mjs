import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
const source=await readFile('src/lib/playlists.ts','utf8');
const local=[{period:'T11/26',rows:[{id:'p1',name:'One',rank:1}]}];
const remote=[{period:'T11/26',rows:[...local[0].rows,{id:'excluded',name:'Hidden',rank:2}]}];
async function run(legacy){
 const entries=new Map([['music-stats:playlist-rank-history:v2',JSON.stringify(local)]]);
 let api,requests=0;
 globalThis.window={location:{pathname:'/',search:''},localStorage:{getItem:k=>entries.get(k)||null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)},dispatchEvent:e=>{
  // A ranking render saves the currently visible subset after history refresh.
  if(e.type==='music-stats:playlist-rank-history-changed' && api)api.writePlaylistRankHistory(local);
 }};
 globalThis.fetch=async()=>{requests++;if(requests>12)throw new Error('test cycle bound');return {ok:true,json:async()=>({settings:{history:remote}})};};
 let code=source;
 if(legacy)code=code.replace('if(readHistory && Array.isArray(settings.history))','if(Array.isArray(settings.history))');
 const built=await build({stdin:{contents:code+'\nexport {applyPlaylistRankingSettings,writePlaylistRankHistory};',resolveDir:process.cwd()+'/src/lib',loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':JSON.stringify({VITE_API_TOKEN:'test-only',VITE_API_BASE:'https://test.invalid'})}});
 api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
 api.applyPlaylistRankingSettings({history:remote},true);
 for(let i=0;i<60;i++)await Promise.resolve();
 return requests;
}
test('history POST echoes cannot recursively trigger ranking-save requests',async()=>{
 assert.ok(await run(true)>10,'old response re-enters merge/render/save loop');
 assert.ok(await run(false)<=2,'new response is an acknowledgement, not another history import');
});

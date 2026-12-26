import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build,transform} from 'esbuild';
const localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
globalThis.window={localStorage};
const compiled=await build({entryPoints:['src/lib/playlists.ts'],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
const {playlistSettingEventAffects}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
for(const screen of ['main','playlists'])test(`${screen}: cross-tab cache writes do not reload playlists or re-save ranking inputs`,async()=>{
 const source=await readFile(`src/screens/${screen}.tsx`,'utf8');
 const declarations=[...source.matchAll(/const sync=\(event:Event\)=>\{[^\n]+playlistSettingEventAffects[^\n]+\};/g)].map(m=>m[0]);
 assert.equal(declarations.length,2,'both storage listeners must be filtered');
 for(const declaration of declarations){
  let effects=0;
  const code=(await transform(declaration+'\nreturn sync;',{loader:'ts'})).code;
  const callback=new Function('playlistSettingEventAffects','invalidatePlaylistSnapshot','setKeywordsVersion','setAttempt','setRankExcludes','readPlaylistRankExcludes',code)(playlistSettingEventAffects,()=>effects++,()=>effects++,()=>effects++,()=>effects++,()=>new Set());
  for(let i=0;i<1000;i++)for(const key of ['music-stats:api-cache','music-stats:artwork','music-stats:playlist-rank-history:v2'])callback({type:'storage',key,storageArea:localStorage});
  assert.equal(effects,0,'unrelated shared cache/history changes must not invalidate inputs');
  const keyword=declaration.includes("'keywords'");
  const key=keyword?'music-stats:playlist-rank-keywords:v1':'music-stats:playlist-rank-excludes:v1';
  callback({type:'storage',key,storageArea:{}});assert.equal(effects,0,'session storage is unrelated');
  callback({type:'storage',key,storageArea:localStorage});assert.ok(effects>0,'actual setting changes still update');
  const previous=effects;callback({type:'storage',key:null,storageArea:localStorage});assert.ok(effects>previous,'clear still updates');
  const beforeEvent=effects;callback({type:'playlist-custom-event'});assert.ok(effects>beforeEvent,'same-tab custom events still update');
 }
});

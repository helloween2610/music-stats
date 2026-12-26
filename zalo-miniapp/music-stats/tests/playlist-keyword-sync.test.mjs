import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const storage=new Map();
globalThis.window={localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},dispatchEvent(){},addEventListener(){},removeEventListener(){}};
const built=await build({entryPoints:['src/lib/playlists.ts'],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':JSON.stringify({VITE_API_TOKEN:'test-write',VITE_API_BASE:'https://test.invalid'})}});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const response=settings=>({ok:true,json:async()=>({settings})});

test('keyword pending edits survive failures and stale GET, then retry and acknowledge',async()=>{
 storage.clear();let fail=true;let remote={keywords:[],updatedAt:'2026-01-01T00:00:00Z'};
 globalThis.fetch=async(url,opts)=>{
  if(url.endsWith('/projection'))return {ok:true,json:async()=>({rows:[]})};
  if(opts.method==='POST'){
   if(fail)throw Error('offline');
   const body=JSON.parse(opts.body);assert.deepEqual(Object.keys(body).sort(),['keywords','keywordsUpdatedAt']);
   remote={...body,updatedAt:new Date().toISOString()};return response(remote);
  }
  return response(remote);
 };
 api.savePlaylistKeywordRules([{keyword:'M_',enabled:true},{keyword:'N_',enabled:true}]);await tick();
 await api.syncPlaylistRankingSettings(true);
 assert.deepEqual(api.readPlaylistKeywordRules().map(r=>r.keyword),['M_','N_']);
 assert.ok(storage.has('music-stats:playlist-keywords-pending:v1'));
 fail=false;await api.syncPlaylistRankingSettings(true);
 assert.ok(!storage.has('music-stats:playlist-keywords-pending:v1'));
 remote={keywords:[],updatedAt:'2099-01-01T00:00:00Z',keywordsUpdatedAt:0};await api.syncPlaylistRankingSettings(true);
 assert.deepEqual(api.readPlaylistKeywordRules().map(r=>r.keyword),['M_','N_']);
});

test('late acknowledgement of first save cannot erase the second edit',async()=>{
 storage.clear();const requests=[];
 globalThis.fetch=async(_url,opts)=>new Promise(resolve=>requests.push({body:JSON.parse(opts.body),resolve}));
 api.savePlaylistKeywordRules([{keyword:'M_',enabled:true}]);
 api.savePlaylistKeywordRules([{keyword:'M_',enabled:true},{keyword:'N_',enabled:true}]);
 assert.equal(requests.length,2);
 requests[1].resolve(response({...requests[1].body,updatedAt:'2026-12-10T11:00:02Z'}));await tick();
 requests[0].resolve(response({...requests[0].body,updatedAt:'2026-12-10T11:00:01Z'}));await tick();
 assert.deepEqual(api.readPlaylistKeywordRules().map(r=>r.keyword),['M_','N_']);
});

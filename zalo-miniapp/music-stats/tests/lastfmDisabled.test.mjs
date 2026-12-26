import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({stdin:{contents:`export {loadNowPlaying,loadLastfmTrack,loadSimilarTracks,loadSimilarAlbums} from './src/lib/discovery';export {syncLastfm} from './src/lib/sync';export {reconcilePlayRecords} from './src/lib/play-reconciliation';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',define:{'import.meta.env':'{}'}});
globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}}};
const app=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
test('disabled client Last.fm paths never call fetch or native sync',async()=>{
 const original=globalThis.fetch;
 const forbidden=()=>{throw Error('Disabled path performed I/O');};
 globalThis.fetch=forbidden;
 try {
  const signal=new AbortController().signal;
  assert.equal(await app.loadNowPlaying(signal),null);
  assert.equal((await app.loadLastfmTrack({artist:'Band',title:'Song'},signal)).status,'not_found');
  assert.deepEqual(await app.loadSimilarTracks('TR00001',signal),[]);
  assert.deepEqual(await app.loadSimilarAlbums('Band','Album',signal),[]);
  assert.equal(await app.syncLastfm(false,forbidden,()=>{}),false);

 } finally {globalThis.fetch=original;}
});

test('explicit deletion works independently of disabled Last.fm and duplicate review',async()=>{
 const requests=[];
 const result=await app.reconcilePlayRecords('delete',[17],{
  post:async(path,body)=>{requests.push({path,body});return {status:200,data:{ok:true,deleted:1,syncCursor:12},code:''};},
  sync:async()=>({ok:true,cursor:12}),commandId:()=> 'delete-test',
 });
 assert.equal(result.ok,true);
 assert.deepEqual(requests,[{path:'/plays/reconcile',body:{action:'delete',playIds:[17],commandId:'delete-test'}}]);
});

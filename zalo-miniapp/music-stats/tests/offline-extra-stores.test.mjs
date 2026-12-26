import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({stdin:{contents:`export * from './src/lib/discovery';export * from './src/lib/notifications';export {restoreOfflineStores} from './src/lib/offline-snapshot';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',define:{'import.meta.env':'{}'},plugins:[{name:'offline-native',setup(b){
 b.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'fixture'}));
 b.onResolve({filter:/^@capacitor\/filesystem$/},()=>({path:'filesystem',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='config'?`export const API_BASE="https://test.invalid",API_TOKEN="test",IOS_APP=true,MAC_APP=false;
   export const BROWSER_PREVIEW=false,FETCH_TIMEOUT_MS=1000,DATA_SOURCE="server",CAN_WRITE=false;
   export const MAC_NATIVE_BRIDGE=false,NATIVE_LOOPBACK_ORIGIN="http://127.0.0.1:0";`:`export const Directory={Data:'DATA'},Encoding={UTF8:'utf8'},Filesystem={readFile:async()=>({data:JSON.stringify(globalThis.nativeOfflineFixture)}),writeFile:async()=>{}};`}));
}}]});
let serial=0;
const old={id:'11111111-1111-1111-1111-111111111111',artist:'Band',title:'Saved album',date:'2026-11-01',type:'Album',owned:false,url:'https://musicbrainz.org/release-group/11111111-1111-1111-1111-111111111111',cover:'',sources:['MusicBrainz']};
async function setup(){
 globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}}};
 Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
 globalThis.fetch=async()=>assert.fail('saved offline content must not call network');
 const entry=data=>({at:1,data});
 globalThis.nativeOfflineFixture={version:1,savedAt:Date.now(),stores:{
  discovery:{'discovery:lyrics:TR1':entry({status:'found',text:'Saved lyrics'}),'discovery:similar:v3:TR1':entry([{title:'Song',artist:'Band',url:'https://www.last.fm/music/Band/Song',match:1}]),'discovery:album-recommendations:v5':entry({rows:[],seeds:[],source:'Last.fm'})},
  releases:{'discovery:releases:v6':entry({rows:[old],asOf:'2026-11-01',checked:1,total:1,next:null,failed:[],unverified:0})},
  notifications:{latest:entry({rows:[{id:'n1',title:'Saved notification'}],unread:1,settings:{},next:null})},
  'saved-releases':{albums:entry([old]),exclusions:entry([])}
 }};
 const app=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n//'+serial++).toString('base64'));
 await app.restoreOfflineStores();return app;
}
test('cold native-file restoration restores feeds when localStorage is empty',async()=>{
 const app=await setup();
 assert.equal(app.notificationSnapshot().rows[0].title,'Saved notification');
 assert.equal(app.notificationSnapshot().unread,1);
 assert.equal(app.releaseSnapshot().rows[0].title,'Saved album');
 await app.openReleases();assert.equal(app.releaseSnapshot().rows.length,1);
});
test('expired saved lyrics, similar songs and recommendations remain readable offline',async()=>{
 const app=await setup(),signal=new AbortController().signal;
 assert.equal((await app.loadLyrics('TR1',signal)).text,'Saved lyrics');
 assert.equal((await app.loadSimilarTracks('TR1',signal))[0].title,'Song');
 assert.deepEqual((await app.loadAlbumRecommendations(signal,true)).rows,[]);
 await assert.rejects(app.loadLyrics('TR2',signal),/offline/);
});

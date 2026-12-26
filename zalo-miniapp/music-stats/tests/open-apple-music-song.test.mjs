import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['src/lib/open-apple-music-song.ts'],bundle:true,write:false,platform:'node',format:'esm',define:{'import.meta.env':'{}'},plugins:[{
  name:'apple-music-open-fixture',setup(build){
    build.onResolve({filter:/^\.\/(discovery|ios-bridge)$/},args=>({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='./discovery'
      ? `export async function loadAppleDetail(query){globalThis.lookups.push(query);if(globalThis.lookupError)throw new Error('Network unavailable');return{url:'https://music.apple.com/vn/song/456'};}`
      : `export async function openLocalLibraryMusicInNativeApp(track,offlineOnly=true){globalThis.localOpens.push({track,offlineOnly});return globalThis.offlineLocal || (!offlineOnly && globalThis.fallbackLocal);};export async function openAppleMusicInNativeApp(url){globalThis.opens.push(url);if(globalThis.openError)throw new Error('Cannot open');return globalThis.nativeResult;}`}));
  },
}]});
const {openAppleMusicSong}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const song={trackId:'TR03165',title:'Dead Eternity',artist:'In Flames',album:'The Jester Race'};
function reset(){globalThis.lookups=[];globalThis.opens=[];globalThis.localOpens=[];globalThis.offlineLocal=false;globalThis.fallbackLocal=false;globalThis.lookupError=false;globalThis.openError=false;globalThis.nativeResult=true;}

test('known library catalog IDs open Apple Music without a lookup or playback command',async()=>{
  reset();await openAppleMusicSong({...song,storeId:'1497664130'},assert.fail);
  assert.deepEqual(globalThis.lookups,[]);
  assert.deepEqual(globalThis.opens,['https://music.apple.com/vn/song/1497664130']);
});
test('missing catalog IDs resolve the exact library edition and browser fallback opens its URL',async()=>{
  reset();globalThis.nativeResult=false;const browser=[];
  globalThis.window={open:(...args)=>browser.push(args)};
  await openAppleMusicSong({...song,storeId:'0'},assert.fail);
  assert.deepEqual(globalThis.lookups,[{kind:'song',...song}]);
  assert.deepEqual(browser,[['https://music.apple.com/vn/song/456','_blank','noopener,noreferrer']]);
});
test('open failures are reported and leave the song retryable',async()=>{
  reset();globalThis.openError=true;const errors=[];
  await openAppleMusicSong({...song,storeId:'123'},message=>errors.push(message));
  assert.deepEqual(errors,['Cannot open']);
  globalThis.openError=false;
  await openAppleMusicSong({...song,storeId:'123'},assert.fail);
  assert.equal(globalThis.opens.length,2);
});

test('offline local song opens Music without a catalog request or song URL',async()=>{
  reset();globalThis.offlineLocal=true;
  await openAppleMusicSong(song,assert.fail);
  assert.equal(globalThis.localOpens.length,1);
  assert.equal(globalThis.localOpens[0].offlineOnly,true);
  assert.deepEqual(globalThis.lookups,[]);assert.deepEqual(globalThis.opens,[]);
});
test('network failure can fall back to opening Music for a verified local song',async()=>{
  reset();globalThis.lookupError=true;globalThis.fallbackLocal=true;
  await openAppleMusicSong(song,assert.fail);
  assert.deepEqual(globalThis.localOpens.map(x=>x.offlineOnly),[true,false]);
  assert.deepEqual(globalThis.opens,[]);
});

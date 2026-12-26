import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {transform} from 'esbuild';
const source=fs.readFileSync('src/lib/ios-bridge.ts','utf8');
const body=source.slice(source.indexOf('export async function playPlaylistInNativeApp('),source.indexOf('export async function playSectionFromHereInNativeApp(')).replaceAll('export async','async');
const {code}=await transform(body,{loader:'ts'});
function bridge(preview,calls){return new Function('PREVIEW_PLAYER','NATIVE_APP','previewPlayerCommand','notifyNativePlaybackChanged','previewPlaybackTimestamp','nativePlayerRequest','notifyNativeQueuePlanned',`${code};return {playlist:playPlaylistInNativeApp,album:playAlbumInNativeApp};`)(preview,true,x=>calls.push(x),()=>{},()=>'',async(path,params)=>{calls.push({path,...params});return {};},()=>{});}
for(const preview of [false,true])for(const kind of ['playlist','album'])test(`${kind} menu randomizes first track by default (${preview?'preview':'native'})`,async()=>{
 const calls=[],api=bridge(preview,calls)[kind],prefix=kind==='playlist'?['123']:['Artist','Album'];
 await api(...prefix,'shuffle');
 assert.equal(calls.at(-1).randomStart,preview?true:'1');
 await api(...prefix,'shuffle',{},['excluded']);
 assert.equal(calls.at(-1).randomStart,preview?true:'1');
 if(!preview)assert.equal(calls.at(-1).exclude,'excluded');
 for(const start of [{persistentId:'selected'},{title:'Selected',artist:'Artist'}]){
  await api(...prefix,'shuffle',start);
  assert.equal(calls.at(-1).randomStart,preview?false:undefined);
 }
 await api(...prefix,'play');assert.equal(calls.at(-1).randomStart,preview?false:undefined);
 await api(...prefix,'shuffle',{},[],undefined,false,false);assert.equal(calls.at(-1).randomStart,preview?false:undefined);
});

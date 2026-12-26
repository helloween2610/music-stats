import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {transform} from 'esbuild';
const source=fs.readFileSync(new URL('../src/components/shortcuts.tsx',import.meta.url),'utf8');
const body=source.slice(source.indexOf('async function openShortcutInMusic('),source.indexOf('/** Clone a DOM target'));
const {code}=await transform(body,{loader:'ts'});
const url='https://music.apple.com/us/artist/in-flames/152193';
function opener(native,preview,opened){return new Function('openLocalLibraryMusicInNativeApp','loadAppleDetail','openAppleMusicInNativeApp','BROWSER_PREVIEW','window',`${code};return openShortcutInMusic;`)(async()=>false,async()=>({url}),native,preview,{open:(...args)=>opened.push(args)});}
test('artist opens Music directly or browser link without share fallback',async()=>{
 const calls=[];const entity={kind:'artist',artist:'In Flames',title:'In Flames'};
 await opener(async value=>{calls.push(value);return true},false,[])(entity);assert.deepEqual(calls,[url]);
 const opened=[];await opener(async()=>false,true,opened)(entity);assert.equal(opened[0][0],url);
 await assert.rejects(opener(async()=>false,false,[])(entity),/Chưa mở/);
 const menu=source.slice(source.indexOf('  async function music()'),source.indexOf('  async function addToLibrary()'));
 assert.match(menu,/await openShortcutInMusic\(e\)/);assert.doesNotMatch(menu,/navigator\.share|shareUrlInNativeApp|clipboard/);
});

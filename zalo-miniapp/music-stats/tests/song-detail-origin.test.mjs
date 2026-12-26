import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {transform} from 'esbuild';
const source=fs.readFileSync(new URL('../src/components/shortcuts.tsx',import.meta.url),'utf8');
const body=source.slice(source.indexOf('export function songDetailOrigin('),source.indexOf('export const shortcutKey')).replace('export function','function');
const {code}=await transform(body,{loader:'ts'});
const remember=new Function(`${code};return songDetailOrigin;`)();
test('detail preserves exact playlist occurrence, count and exclusions independently of source mutations',()=>{
 const entity={applePid:'abc',queueContext:{kind:'playlist',playlistId:'p',index:4,itemCount:12,excludedPersistentIds:['x']}};
 const origin=remember(entity,'TR1');
 entity.queueContext.index=0;entity.queueContext.excludedPersistentIds.push('y');
 assert.equal(origin.trackId,'TR1');assert.equal(origin.applePid,'abc');
 assert.equal(origin.queueContext.index,4);assert.equal(origin.queueContext.itemCount,12);
 assert.deepEqual(origin.queueContext.excludedPersistentIds,['x']);
});
test('album and ordered section contexts survive; live queue and direct entry do not leak',()=>{
 const album={kind:'album',artist:'a',album:'b',index:2,itemCount:8};
 assert.deepEqual(remember({queueContext:album},'t').queueContext,album);
 const section={kind:'section',index:1,items:[{persistentId:'a'},{persistentId:'a'},{persistentId:'b'}]};
 assert.deepEqual(remember({queueContext:section},'t').queueContext,section);
 assert.equal(remember({queueContext:{...section,kind:'nativeQueue'}},'t'),undefined);
 assert.equal(remember({},'t'),undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {transform} from 'esbuild';
const source=fs.readFileSync(new URL('../src/screens/discovery.tsx',import.meta.url),'utf8');
const body=source.slice(source.indexOf('function rememberPlaylistFirstSeen('),source.indexOf('// Resolve visible missing covers'));
const {code}=await transform(body,{loader:'ts'});
const dates=new Function('moment',`${code};return rememberPlaylistFirstSeen;`)(value=>Date.parse(value)||0);
test('unknown and renamed playlists are not treated as newly created',()=>{
 assert.deepEqual(dates([{id:'a',name:'Sweet Vocal'},{id:'b',name:'05 LCTL Collect',dateModified:'2026-12-11'}]),{a:0,b:0});
 const original={id:'c',name:'Old name',dateCreated:'2024-01-01',dateAdded:'2026-12-11'};
 assert.equal(dates([original]).c,Date.parse('2024-01-01'));
 assert.equal(dates([{...original,name:'New name'}]).c,Date.parse('2024-01-01'));
 assert.equal(dates([{id:'d',dateAdded:'2026-12-11'}]).d,Date.parse('2026-12-11'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['src/lib/synced-lyrics.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {parseSyncedLyrics,activeLyricIndex,lyricWaitingIndex}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('LRC handles repeated timestamps, fractions, metadata, offsets and instrumental gaps',()=>{
 const rows=parseSyncedLyrics('[ar:Test]\n[offset:500]\n[00:02.50][00:10.500]Repeat\n[00:05.00]\n[00:10.50]Harmony');
 assert.deepEqual(rows,[{at:2,text:'Repeat'},{at:4.5,text:''},{at:10,text:'Repeat\nHarmony'}]);
 assert.equal(activeLyricIndex(rows,1),-1);assert.equal(activeLyricIndex(rows,2),0);assert.equal(activeLyricIndex(rows,8),1);assert.equal(activeLyricIndex(rows,11),2);assert.equal(activeLyricIndex(rows,3),0);
});
test('plain or malformed lyrics never receive fabricated timing',()=>{
 assert.deepEqual(parseSyncedLyrics('plain words'),[]);assert.deepEqual(parseSyncedLyrics('[00:99]bad'),[]);assert.equal(activeLyricIndex([],10),-1);assert.equal(activeLyricIndex([{at:0,text:'a'}],NaN),-1);
});

test('waiting respects explicit blank cues and long-gap timeout, resets on seek/next line',()=>{
 const rows=[{at:0,text:'a'},{at:120,text:'b'},{at:126,text:''},{at:140,text:'c'}];
 assert.equal(lyricWaitingIndex(rows,9.99),-1);
 assert.equal(lyricWaitingIndex(rows,10),0);
 assert.equal(lyricWaitingIndex(rows,119),0);
 assert.equal(lyricWaitingIndex(rows,120),-1);
 assert.equal(lyricWaitingIndex(rows,126),2);
 assert.equal(lyricWaitingIndex(rows,140),-1);
 assert.equal(lyricWaitingIndex(rows,3),-1);
 assert.equal(lyricWaitingIndex(rows,200),-1);
 assert.equal(lyricWaitingIndex([{at:0,text:'a'},{at:20,text:'b'}],15),-1);
 assert.equal(lyricWaitingIndex([],15),-1);
 assert.equal(lyricWaitingIndex(rows,NaN),-1);
});

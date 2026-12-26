import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
const compiled=await build({entryPoints:['src/discovery.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {lyrics}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const track={id:'TR1',title:'Example',artist:'Band',album:'Album',duration_s:200};
async function load(extra={}){const store={async get(){return null},async put(){},async acquire(){return true}};return lyrics(track,store,async()=>Response.json([{artistName:'Band',trackName:'Example',albumName:'Album',duration:200,plainLyrics:'First\nSecond',syncedLyrics:'[00:01.00]First\n[00:04.50]Second',...extra}]))}
test('matching recording keeps both timestamped and plain lyrics',async()=>{const r=await load();assert.equal(r.status,'found');assert.ok(r.syncedLyrics.includes('[00:04.50]'));assert.equal(r.text,'First\nSecond')});
test('wrong duration, live version or missing timecodes keeps static lyrics',async()=>{for(const extra of [{duration:220},{trackName:'Example (Live)'},{syncedLyrics:null}]){const r=await load(extra);assert.equal(r.syncedLyrics,undefined);assert.equal(r.text,'First\nSecond')}});
test('timestamped-only result can supply a readable fallback',async()=>{const r=await load({plainLyrics:null});assert.equal(r.text,'First\nSecond')});

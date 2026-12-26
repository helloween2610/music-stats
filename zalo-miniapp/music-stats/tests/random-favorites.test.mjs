import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
const b=await build({entryPoints:['../../shared/random-playback.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const api=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
test('uniform collection selection uses every item once across equal intervals; empty safe',()=>{
 const rows=[{kind:'album',artist:'A',title:'One'},{kind:'playlist',id:'2',title:'Two'},{kind:'playlist',id:'3',title:'Three'}];
 for(let i=0;i<3;i++)assert.equal(api.chooseRandomCollection(rows,()=>i/3),rows[i]);
 assert.equal(api.chooseRandomCollection([],()=>0),undefined);
});
test('shuffle preference is separate for album and playlist and latest off wins',()=>{
 const a={kind:'album',artist:'A',title:'One',shuffle:true,updatedAt:10,commandId:'a'},off={...a,shuffle:false,updatedAt:11,commandId:'b'};
 const p={...a,kind:'playlist',id:'2'};
 const rows=api.mergeRandomPreferences([off,p],[a]);assert.equal(rows.length,2);assert.equal(rows.find(r=>r.kind==='album').shuffle,false);assert.equal(rows.find(r=>r.kind==='playlist').shuffle,true);
 assert.equal(api.randomCollectionKey({...p,id:'phone'}),api.randomCollectionKey({...p,id:'mac'}));
});
test('random dispatch uses full collection from start and explicit play/shuffle; no bonus or tail action',()=>{
 const source=readFileSync('src/components/random-favorite-play.tsx','utf8');
 assert.match(source,/isRandomShuffle\(selected\)\?'shuffle':'play'/);
 assert.match(source,/playPlaylistInNativeApp\(selected.id!,mode,\{\},excluded,undefined,true,mode==='shuffle',group==='sleep'\|\|group==='work'\?group:'',length\)/);
 assert.match(source,/playAlbumInNativeApp\(selected.artist!,selected.title,mode,\{\},excluded,undefined,true,mode==='shuffle'\)/);
 assert.match(source,/pending.current\|\|randomPlayPending\)return/);
});

test('Sleep candidates match description case-insensitively, not name or favorite status',()=>{
 for(const text of ['Sleep','sleep','For SLEEP tonight'])assert.equal(api.isSleepPlaylistDescription(text),true);
 for(const text of [undefined,null,'','relax'])assert.equal(api.isSleepPlaylistDescription(text),false);
});

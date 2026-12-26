import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({entryPoints:['src/lib/playlists.ts'],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
const {resolveSharedPlaylistFolder:resolve}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
test('iPhone follows a unique Mac playlist through folder changes despite different IDs',()=>{
 const phone={id:'ios-new',name:'New playlist'};
 const folders=[{id:'mac-new',name:'New playlist',folder:'01_CREATIVE / Bands'}];
 assert.equal(resolve(phone,[phone],folders),'01_CREATIVE / Bands');
 folders[0].folder='Apple Music';
 assert.equal(resolve(phone,[phone],folders),'Apple Music');
});
test('ambiguous names never move an unrelated playlist, while exact IDs tolerate rename',()=>{
 const phone={id:'phone',name:'Same'};
 assert.equal(resolve(phone,[phone],[{id:'a',name:'Same',folder:'A'},{id:'b',name:'Same',folder:'B'}]),undefined);
 assert.equal(resolve(phone,[phone,{id:'other',name:'Same'}],[{id:'a',name:'Same',folder:'A'}]),undefined);
 assert.equal(resolve({id:'12',name:'Renamed'},[],[{id:'C',name:'Old',folder:'A'}]),'A');
});

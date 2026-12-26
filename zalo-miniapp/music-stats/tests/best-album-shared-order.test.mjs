import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}},addEventListener:()=>{},dispatchEvent:()=>{},location:{pathname:'/',search:''}};
const b=await build({entryPoints:['src/lib/playlist-albums.ts'],bundle:true,write:false,platform:'node',format:'esm',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
const {playlistAlbums}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
const tracks={a:{title:'A',artist:'In Flames',album:'The Jester Race'},b:{title:'B',artist:'Aephanemer',album:'Prokopton'}};
const snapshot={playlists:[],tracks,bestAlbumPlaylist:{id:'best',name:'_best album',items:['a','b']}};
const library=(reverse)=>Object.entries(tracks).map(([id,t],i)=>({id,...t,last_played:reverse===Boolean(i)?'2099-01-01':'2000-01-01'}));
test('native dates cannot reorder shared album history; ties are independent of membership order',()=>{
 const history=[{artist:'In Flames',album:'The Jester Race',lastPlayedAt:100},{artist:'Aephanemer',album:'Prokopton',lastPlayedAt:200}];
 const order=(s,l,h)=>playlistAlbums(s,l,undefined,{},h).albums.map(x=>x.title);
 assert.deepEqual(order(snapshot,library(false),history),['Prokopton','The Jester Race']);
 assert.deepEqual(order(snapshot,library(true),history),order(snapshot,library(false),history));
 const flipped={...snapshot,bestAlbumPlaylist:{...snapshot.bestAlbumPlaylist,items:['b','a']}};
 assert.deepEqual(order(flipped,library(true),[]),order(snapshot,library(false),[]));
 assert.ok(playlistAlbums(snapshot,library(true),undefined,{},[]).albums.every(x=>x.lastPlayed===0));
});
test('album artwork reuses another song of the same album and carries its native identity',()=>{
 const songs=[{id:'a',title:'A',artist:'In Flames',album:'The Jester Race'},
 {id:'other',title:'Other',artist:'In Flames',albumArtist:'In Flames',album:'The Jester Race',image:'song-cover.jpg',persistentId:'ABC'}];
 const result=playlistAlbums(snapshot,songs,undefined,{},[]).albums.find(x=>x.title==='The Jester Race');
 assert.equal(result.img,'song-cover.jpg');
 assert.equal(result.artworkPid,'ABC');
});
test('Best album keeps snapshot artwork identity before native library enrichment',()=>{
 const s={playlists:[],bestAlbumPlaylist:{id:'best',name:'_best album',items:['pirates']},tracks:{pirates:{title:'Pirates Will Return',artist:'Visions of Atlantis',album:'Pirates',persistentId:'ABC123'}}};
 const result=playlistAlbums(s,[],undefined,{},[]).albums[0];
 assert.equal(result.title,'Pirates');
 assert.equal(result.artworkPid,'ABC123');
});

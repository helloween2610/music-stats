import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
let version=0;
async function compile(entry,plugins=[]){
 const result=await build({entryPoints:[entry],bundle:true,write:false,format:'esm',platform:'browser',alias:{'@':'./src'},define:{'import.meta.env':'{}'},plugins});
 return import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text+`\n// ${version++}`).toString('base64'));
}
test('bounded cache evicts least recently read inactive responses, preserving active/in-flight data',async()=>{
 const {BoundedReadCache}=await compile('src/lib/bounded-read-cache.ts');
 const pinned=new Set(['active']);const cache=new BoundedReadCache(3,key=>pinned.has(key));
 cache.set('old',{st:'ok'});cache.set('active',{st:'ok'});cache.set('pending',{st:'loading'});cache.set('new',{st:'ok'});
 assert.equal(cache.has('old'),false);assert.equal(cache.has('active'),true);assert.equal(cache.has('pending'),true);
 cache.get('new');cache.set('newer',{st:'ok'});assert.equal(cache.has('new'),false);
 pinned.clear();cache.set('last',{st:'ok'});assert.equal(cache.has('active'),false);assert.equal(cache.size,3);
 const allLoading=new BoundedReadCache(2);for(let i=0;i<5;i++)allLoading.set(String(i),{st:'loading'});
 assert.equal(allLoading.size,5);for(const row of allLoading.values())row.st='ok';allLoading.trim();assert.equal(allLoading.size,2);
});
test('covers restore offline, skip unchanged image downloads, replace versions and honor server deletion',async()=>{
 globalThis.window={localStorage:{getItem:()=>null,setItem(){}},dispatchEvent(){}};
 globalThis.__coverDisk=new Map();let images=0,manifest=[{key:'mono best',updatedAt:'2026-12-02T00:00:00Z'}];
 const plugin={name:'cover-disk',setup(b){b.onResolve({filter:/playlist-cover-store$/},()=>({path:'disk',namespace:'test'}));b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:`export const readSavedPlaylistCovers=async()=>[...globalThis.__coverDisk.values()];export const savePlaylistCover=async r=>{globalThis.__coverDisk.set(r.key,r)};export const removeSavedPlaylistCover=async k=>{globalThis.__coverDisk.delete(k)};`,loader:'js'}));}};
 const online=async url=>url.includes('/image?')?(images++,new Response(new Blob(['image']))):new Response(JSON.stringify({rows:manifest}));
 globalThis.fetch=online;let covers=await compile('src/lib/playlist-cover-artwork.ts',[plugin]);await covers.loadCustomPlaylistCovers();assert.equal(images,1);assert.match(covers.fixedPlaylistCover({name:'MONO Best'}),/^blob:/);
 globalThis.fetch=async()=>{throw Error('offline')};covers=await compile('src/lib/playlist-cover-artwork.ts',[plugin]);await covers.loadCustomPlaylistCovers();assert.match(covers.fixedPlaylistCover({name:'MONO Best'}),/^blob:/);assert.equal(images,1);
 globalThis.fetch=online;await covers.loadCustomPlaylistCovers(true);assert.equal(images,1);
 manifest=[{key:'mono best',updatedAt:'2026-12-02T01:00:00Z'}];await covers.loadCustomPlaylistCovers(true);assert.equal(images,2);
 manifest=[];await covers.loadCustomPlaylistCovers(true);assert.equal(globalThis.__coverDisk.size,0);assert.match(covers.fixedPlaylistCover({name:'MONO Best'}),/mono-best-v1.jpg$/);
});

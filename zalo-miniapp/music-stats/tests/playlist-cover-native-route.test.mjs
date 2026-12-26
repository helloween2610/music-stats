import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source=fs.readFileSync('src/lib/playlist-cover-artwork.ts','utf8');
const fn=source.slice(source.indexOf('export function fixedPlaylistCover('),source.indexOf('export function fixedPlaylistTile('))
  .replace('export function','function').replaceAll('import.meta.env.BASE_URL',"'./'");
const code=ts.transpileModule(fn,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText;
for(const platform of ['Mac','iPhone','Web'])test(`${platform} bundled cover is independent of playlist route`,()=>{
  const cover=new Function('IOS_APP','MAC_APP','BROWSER_PREVIEW',`const customCovers={};const coverKey=x=>x;const FIXED_PLAYLIST_COVERS={'name:04.3 sweet vocal':'04-3-sweet-vocal-v1.jpg'};${code};return fixedPlaylistCover;`)(platform==='iPhone',platform==='Mac',platform==='Web');
  const path=cover({name:'04.3 Sweet Vocal'});
  for(const route of ['/','/playlist/1246328149749815365','/artist/Example']){
    assert.equal(new URL(path,'http://localhost:1234'+route).pathname,'/playlist-covers/04-3-sweet-vocal-v1.jpg');
    assert.equal(new URL(path,'capacitor://localhost'+route).pathname,'/playlist-covers/04-3-sweet-vocal-v1.jpg');
  }
  assert.ok(fs.existsSync('public'+path));
});

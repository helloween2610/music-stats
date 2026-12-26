import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read=path=>fs.readFileSync(path,'utf8');

test('every playlist long-press menu places AI cover generation after favorite',()=>{
  for(const file of ['src/screens/playlists.tsx','src/screens/main.tsx','src/components/shortcuts.tsx']){
    const source=read(file),favorite=source.lastIndexOf('kind="favorite"'),generate=source.lastIndexOf('kind="generate"');
    assert.ok(favorite>=0,`${file} has favorite action`);
    assert.ok(generate>favorite,`${file} places cover generation to the right of favorite`);
    assert.match(source,/generateAndAssignPlaylistCover\(playlist\)/);
  }
});

test('custom playlist covers override bundled artwork and notify mounted tiles',()=>{
  const source=read('src/lib/playlist-cover-artwork.ts');
  assert.match(source,/const custom=customCovers\[coverKey\(row\.name\)\]\?\.src;/);
  assert.match(source,/if\(custom\)return custom;/);
  assert.match(source,/listeners\.forEach\(listener=>listener\(\)\)/);
  assert.match(source,/const blob=await image\.blob\(\),src=URL\.createObjectURL\(blob\)/);
  assert.match(source,/releaseCover=\(cover\?:Partial<CustomCover>\)/);
  assert.match(source,/cache:'no-store'/);
  assert.match(source,/ensurePlaylistTile\(key,custom\)/);
  assert.match(source,/buildPlaylistTile\(cover\.blob\)/);
  assert.match(source,/tileJobs\.set\(key,job\)/);
  assert.match(source,/releaseCover\(customCovers\[key\]\)/);
  assert.match(source,/if\(!remoteKeys\.has\(key\)\)\{changed=removeCover\(key\)\|\|changed;await removeSavedPlaylistCover\(key\)/);
});

test('generated cover is saved by the Worker without round-tripping base64 through the iPhone',()=>{
  const source=read('src/lib/playlist-cover-generation.ts');
  assert.match(source,/refreshCustomPlaylistCover\(playlist\.name,key,updatedAt\)/);
  assert.doesNotMatch(source,/canvas\.toDataURL|generated\.data\?\.image|postJson\('\/playlist-covers'/);
});

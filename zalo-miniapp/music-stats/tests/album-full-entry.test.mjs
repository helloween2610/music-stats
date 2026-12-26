import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=path=>fs.readFileSync(`src/${path}`,'utf8');

test('album automatic catalog loading requires the current entry opt-in, regardless of catalog metadata',()=>{
  const source=read('screens/album.tsx');
  const condition=source.match(/setLoadRequested\(([^;]+)\);/)[1];
  const requested=new Function('c','album',`return ${condition}`);
  for(const album of [{catalogOnly:true},{releaseId:'itunes:123'},{}]){
    assert.equal(requested({id:'local',p:{}},album),false);
    assert.equal(requested({id:'local',p:{albumFullId:'other'}},album),false);
    assert.equal(requested({id:'local',p:{albumFullId:'local'}},album),true);
  }
  assert.match(source,/else setLoadRequested\(true\)/,'manual full album action remains available');
});

test('only releases and artist Apple Music entries opt into full album',()=>{
  const discovery=read('screens/discovery.tsx');
  assert.equal((discovery.match(/albumFullId:/g)||[]).length,1);
  assert.match(discovery,/albumFullId:c.screen==='releases'\?albumId\(r.artist,r.title\):undefined/);
  assert.match(read('screens/detail.tsx'),/albumFullId: albumId\(album.artist, album.title, album.id\)/);
});

test('navigation clears a previous full-album entry when opening from another surface',()=>{
  const source=read('components/layout.tsx');
  assert.match(source,/\.\.\.view, albumFullId: s==='album' \? view\?\.albumFullId : undefined/);
});

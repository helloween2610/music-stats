import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const vm=fs.readFileSync(new URL('../src/vm.ts',import.meta.url),'utf8');
const discovery=fs.readFileSync(new URL('../src/screens/discovery.tsx',import.meta.url),'utf8');
const styles=fs.readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');

test('Today paints the bounded 15-day cache first and never substitutes all-time rows',()=>{
  assert.match(vm,/pull\("rollingSongsVisible", "\/charts\/songs\?window=15d&limit=50", true, false, true\)/);
  assert.match(vm,/pull\("rollingSongs", "\/charts\/songs\?window=15d&limit=5000", true, false, true\)/);
  assert.match(vm,/if \(!D\.rollingSongsVisible\) D\.rollingSongsVisible = \{ rows: \[\] \}/);
  assert.doesNotMatch(vm,/D\.rollingSongs\s*=\s*localRolling\(\)/);
});

test('Saved navigation separates Recently Added from Listen Later in four tabs',()=>{
  assert.match(discovery,/standaloneSaved\?'recentAdded':'all'/);
  assert.match(discovery,/\['recentAdded','Mới thêm'\]/);
  assert.match(discovery,/\['newPlaylists',`Nghe sau \$\{newPlaylists\.length\}`\]/);
  assert.match(discovery,/RecentlyAddedDashboard snapshot=\{playlistSnapshot\}/);
  assert.match(discovery,/const snapshotLibrary=Object\.entries\(snapshot\.tracks\)/);
  assert.match(discovery,/for\(const track of \[\.\.\.snapshotLibrary,\.\.\.library\]\)/);
  assert.match(discovery,/cutoff\.setMonth\(cutoff\.getMonth\(\)-3\)/);
  assert.doesNotMatch(discovery,/recent-playlist-name-first-seen:v3/);
  assert.doesNotMatch(vm,/if \(c\.screen === "releases"\) return/);
  assert.match(discovery,/moment\(playlist\.dateCreated \|\| playlist\.dateAdded\)/);
  assert.match(discovery,/const added=playlistFirstSeen\[playlist\.id\] \|\| 0/);
  assert.doesNotMatch(discovery,/const added=moment\(playlist\.dateModified\)/);
  assert.match(styles,/\.new-album-cover \.thumb\.has-image:not\(\.image-error\) \+ \.new-album-cover-copy \{ display:none; \}/);
  assert.match(styles,/\.settings-tabs\.saved-source-tabs \{ grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(styles,/\.recently-added-grid \{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
});

test('Recently Added uses square covers and standard album/playlist metadata',()=>{
  assert.match(discovery,/collectionMetadata\([^\n]+vnToday\(\),true,stats\.members\.size\)/);
  assert.match(discovery,/\['Số bài đã nghe trong kỳ \/ tổng số track của album theo thư viện Apple Music',0\],\['Năm phát hành',1\]/);
  assert.match(discovery,/item\.title==='Số bài'/);
  assert.match(discovery,/item\.title==='Lần nghe cuối'/);
  assert.match(discovery,/<MusicMetadata items=\{row\.metadata\}\/>/);
  assert.match(styles,/\.recently-added-cover \{[^}]*border-radius:0;/);
  assert.match(styles,/\.recently-added-cover \.thumb,\.recently-added-cover \.thumb img \{[^}]*border-radius:0!important;/);
});

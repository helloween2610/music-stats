import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';

const bundle=await build({stdin:{contents:`export * from './src/lib/album-groups'; export * from './src/lib/album-merge';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'browser',format:'esm',define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}});
const mod=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);

test('album merge registry groups editions without changing canonical track rows',()=>{
  mod.configureAlbumGroups({version:1,groups:[{artist:'Aephanemer',target:'Memento Mori',editions:['Memento Mori 2026 Remaster']}]});
  assert.equal(mod.canonicalAlbum('Aephanemer','Memento Mori 2026 Remaster'),'Memento Mori');
  assert.equal(mod.canonicalAlbum('Aephanemer','Memento Mori'),'Memento Mori');
  assert.equal(mod.canonicalAlbum('Other','Memento Mori 2026 Remaster'),'Memento Mori 2026 Remaster');
  const tracks=[
    ...Array.from({length:6},(_,i)=>({id:`O${i}`,album_artist:'Aephanemer',album:'Memento Mori',duration_s:200})),
    ...Array.from({length:5},(_,i)=>({id:`R${i}`,album_artist:'Aephanemer',album:'Memento Mori 2026 Remaster',duration_s:210})),
  ];
  const stats=tracks.map((row,i)=>({track_id:row.id,plays:i+1}));
  const grouped=mod.allTimeAlbumRanks(tracks,stats);
  assert.equal(grouped.length,1);
  assert.equal(grouped[0].album,'Memento Mori');
  assert.equal(grouped[0].tracks,11,'counts distinct canonical Stats rows, not 18+10 edition metadata');
});

test('candidate picker is same-artist, deterministic and previews an explicit non-destructive merge',()=>{
  mod.configureAlbumGroups({version:1,groups:[]});
  const rows=[
    ...Array.from({length:5},(_,i)=>({id:`R${i}`,album_artist:'Aephanemer',album:'Memento Mori 2026 Remaster',year:2026})),
    ...Array.from({length:6},(_,i)=>({id:`O${i}`,album_artist:'Aephanemer',album:'Memento Mori',year:2016})),
    {id:'X',album_artist:'Aephanemer',album:'Prokopton',year:2019},
    {id:'Y',album_artist:'Other',album:'Memento Mori',year:2016},
  ];
  const candidates=mod.albumMergeCandidates(rows,'Aephanemer','Memento Mori 2026 Remaster');
  assert.equal(candidates[0].title,'Memento Mori');
  assert.equal(candidates[0].tracks,6);
  assert.ok(!candidates.some(row=>row.artist==='Other'));
  assert.deepEqual(mod.albumMergePreview({artist:'Aephanemer',title:'Memento Mori 2026 Remaster',tracks:5},candidates[0]),{
    artist:'Aephanemer',edition:'Memento Mori 2026 Remaster',target:'Memento Mori',sourceTracks:5,targetTracks:6,groupedTracks:11,
  });
});

test('album shortcut exposes merge below reload and only commits the selected target',()=>{
  const source=fs.readFileSync('src/components/shortcuts.tsx','utf8');
  const reload=source.indexOf('Tải lại album');
  const merge=source.indexOf('label="Merge album"');
  assert.ok(reload>=0&&merge>reload,'Merge album row follows Reload album');
  assert.match(source,/mergeAlbumEdition\(\{artist:e\.artist,target:albumMergeTarget\.title,edition:e\.title\}\)/);
  assert.match(source,/Xem trước/);
  assert.match(source,/Cần kết nối mạng để lưu gộp album/);
  assert.doesNotMatch(source,/void commitAlbumMerge\(\).*openAlbumMerge/s,'opening suggestions cannot auto-commit');
});

test('snapshot and settings deltas refresh the synchronous resolver from native SQLite',()=>{
  const sync=fs.readFileSync('src/lib/local-stats-sync.ts','utf8');
  assert.match(sync,/settings are part of the canonical snapshot/i);
  assert.match(sync,/entities\.has\('settings'\).*refreshAlbumGroups/s);
  const read=fs.readFileSync('src/lib/local-stats-read.ts','utf8');
  assert.match(read,/["']\/settings\/album-groups["']:\s*["']album_groups_v1["']/);
});

test('settings changes invalidate album aggregates without reloading library metadata',()=>{
  const source=fs.readFileSync('src/lib/album-group-settings.ts','utf8');
  assert.match(source,/invalidate\(albumGroupCachePath\)/);
  assert.match(source,/pathname==='\/charts\/albums'/);
  assert.match(source,/pathname==='\/history\/albums'/);
  assert.match(source,/pathname==='\/history\/albums-summary'/);
  assert.match(source,/pathname==='\/overview'/);
  assert.doesNotMatch(source,/pathname==='\/library\/metadata'/);
});

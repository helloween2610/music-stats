import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';

const compiled=await build({entryPoints:['src/lib/search-library-enrichment.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {verifiedSearchLibraryTracks}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const screen=await readFile('src/screens/playlists.tsx','utf8');
const native=await readFile('ios/App/App/CloudPlayStore.swift','utf8');

test('current native membership suppresses Add without guessing a different edition',()=>{
  const live={id:'D1D953163FB89247',persistentId:'D1D953163FB89247',title:'Crazy Nights',artist:'Therion',album:'Crowning of Atlantis',in_library:1};
  const rows=verifiedSearchLibraryTracks('Therion',[],[live,{...live,id:'OTHER',persistentId:'OTHER',album:'Live edition'}]);
  assert.equal(rows.length,2);
  assert.equal(rows.find(row=>row.album==='Crowning of Atlantis')?.in_library,1);
  const unknown=verifiedSearchLibraryTracks('Crazy Nights',[],[{...live,in_library:undefined,inLibrary:undefined}]);
  assert.deepEqual(unknown,[],'unknown membership must not be guessed as already in the library');
});

test('canonical ranking settings survive the native positive overlay',()=>{
  const canonical={track_id:'TR00100',title:"When You're Not Here",artist:'No Clear Mind',album:'Mets',in_library:1,apple_pid:'7219B948969F33E8',rank_weight:.75,no_rating:0};
  const live={id:'7219B948969F33E8',persistentId:'7219B948969F33E8',title:"When You're Not Here",artist:'No Clear Mind',album:'Mets',in_library:1};
  const [row]=verifiedSearchLibraryTracks('No Clear Mind',[canonical],[live]);
  assert.equal(row.track_id,'TR00100');
  assert.equal(row.rank_weight,.75);
  assert.equal(row.persistentId,'7219B948969F33E8');
});

test('search integration uses one local query and renders configured weight',()=>{
  assert.match(screen,/getSavedData\(`\/library\/search\?q=\$\{encodeURIComponent\(query\)\}&limit=50`\)/);
  assert.match(screen,/verifiedSearchLibraryTracks\(query/);
  assert.match(screen,/SongRankingBadges rankWeight=\{item\.rankWeight\}/);
  assert.match(native,/COALESCE\(t\.rank_weight_override,t\.rank_weight_custom,t\.rank_weight,1\) rank_weight/);
  assert.match(native,/folded\("\\\(title\) \\\(artist\) \\\(album \?\? ""\)"\)\.contains\(needle\)/);
});


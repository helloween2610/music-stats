import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';

function jpegSize(buffer){
  let offset=2;
  assert.equal(buffer[0],0xff);assert.equal(buffer[1],0xd8);
  while(offset+8<buffer.length){
    if(buffer[offset]!==0xff){offset++;continue;}
    const marker=buffer[offset+1];
    if(marker===0xd9||marker===0xda)break;
    const length=buffer.readUInt16BE(offset+2);
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){
      return {height:buffer.readUInt16BE(offset+5),width:buffer.readUInt16BE(offset+7)};
    }
    offset+=2+length;
  }
  throw new Error('JPEG dimensions not found');
}

test('playlist covers have optimized square and pre-baked tile variants',async()=>{
  const directory='public/playlist-covers';
  const files=(await readdir(directory)).filter(name=>name.endsWith('.jpg'));
  const mapping=await readFile('src/lib/playlist-cover-artwork.ts','utf8');
  const squares=[...new Set([...mapping.matchAll(/:'([^']+\.jpg)'/g)].map(match=>match[1]))];
  assert.ok(squares.length>=29);
  for(const square of squares){
    const size=jpegSize(await readFile(`${directory}/${square}`));
    assert.equal(size.width,size.height,square);
    const tile=square.replace(/\.jpg$/,'-tile.jpg');
    assert.ok(files.includes(tile),tile);
    assert.deepEqual(jpegSize(await readFile(`${directory}/${tile}`)),{width:512,height:655},tile);
  }
});

test('Loved tiles use one baked image while playlist detail keeps the square cover',async()=>{
  const [main,detail,styles,mapping]=await Promise.all([
    readFile('src/screens/main.tsx','utf8'),readFile('src/screens/playlists.tsx','utf8'),
    readFile('src/css/app.scss','utf8'),readFile('src/lib/playlist-cover-artwork.ts','utf8'),
  ]);
  assert.match(main,/fixedPlaylistTile\(r\)/);
  assert.doesNotMatch(main,/playlist-generated-artwork-footer/);
  assert.match(detail,/fixedPlaylistCover\(playlist\)/);
  assert.match(detail,/const generatedCover=fixedPlaylistCover\(playlist\)/);
  assert.match(detail,/prepareDetailAmbientNavigation\(pathOf\('playlist',playlist\.id\),playlistFixedCover\)/);
  assert.match(mapping,/replace\(\/\\\.jpg\$\/,'-tile\.jpg'\)/);
  assert.match(mapping,/const key=coverKey\(row\.name\),custom=customCovers\[key\];/);
  assert.match(mapping,/if\(custom\)\{ensurePlaylistTile\(key,custom\);return custom\.tileSrc\|\|custom\.src;\}/);
  assert.match(mapping,/buildPlaylistTile\(cover\.blob\)/);
  assert.match(mapping,/footerHeight=143/);
  assert.match(mapping,/blurFooter\(footerContext,size,footerHeight\)/);
  assert.doesNotMatch(styles,/playlist-generated-artwork-footer|filter:blur\(7px\)/);
  assert.match(styles,/\.playlist-generated-artwork \{[^}]*inset:0;[^}]*height:100%/);
  assert.match(styles,/today-custom-section\[data-today-section="playlists"\][\s\S]*?has-generated-artwork \.playlist-tile-name \{[\s\S]*?white-space:nowrap;[\s\S]*?text-overflow:ellipsis;[\s\S]*?-webkit-line-clamp:unset;[\s\S]*?transform:translateY\(1\.5px\)/);
});

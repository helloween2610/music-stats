import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { build } from 'esbuild';

globalThis.window={location:{pathname:'/',search:''},localStorage:{getItem:()=>null,setItem:()=>{}},addEventListener:()=>{},removeEventListener:()=>{}};
const bundle=await build({
  stdin:{contents:`export {songShortcut,shortcutLocalSongSearchHit} from './src/components/shortcuts';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const albumSource=readFileSync(new URL('../src/screens/album.tsx',import.meta.url),'utf8');

test('outside-library catalog tracks keep Apple identity separate from local Stats identity',()=>{
  const entity=app.songShortcut({
    title:'Catalog-only track',artist:'In Flames',album:'Catalog edition',
    releaseId:'itunes:vn:123456789',storeId:'987654321',
    catalogUrl:'https://music.apple.com/vn/album/catalog-edition/123456789?i=987654321',
    outsideLibrary:true,duration_s:245,
  });
  assert.equal(entity.id,undefined,'catalog store id must not trigger local song detail/ranking reads');
  assert.equal(entity.storeId,'987654321');
  assert.equal(entity.catalogUrl,'https://music.apple.com/vn/album/catalog-edition/123456789?i=987654321');
  assert.deepEqual(entity.addToLibrary,{
    kind:'song',artist:'In Flames',title:'Catalog-only track',album:'Catalog edition',
    releaseId:'itunes:vn:123456789',trackId:undefined,
  });
  assert.doesNotMatch(albumSource,/tid\s*:\s*r\.id/);
  assert.match(albumSource,/\.\.\.albumCatalogIdentity\(r\)/);
});

test('existing library tracks retain their local Stats id',()=>{
  const entity=app.songShortcut({
    tid:'TR00100',title:'When You’re Not Here',artist:'No Clear Mind',
    album:'Dream Is Destiny',in_library:1,applePid:'0123456789ABCDEF',
  });
  assert.equal(entity.id,'TR00100');
  assert.equal(entity.applePid,'0123456789ABCDEF');
  assert.equal(entity.addToLibrary,undefined);
});

test('catalog shortcut search does not borrow a local id from another album edition',()=>{
  const rows=[
    {track_id:'TR00001',title:'Dead Eternity',artist:'In Flames',album:'The Jester Race'},
    {track_id:'TR00002',title:'Dead Eternity',artist:'In Flames',album:'The Jester Race (Deluxe)'},
  ];
  assert.equal(app.shortcutLocalSongSearchHit(rows,{title:'Dead Eternity',artist:'In Flames',album:'The Jester Race (Re-Recorded)'}),undefined);
  assert.equal(app.shortcutLocalSongSearchHit(rows,{title:'Dead Eternity',artist:'In Flames',album:'The Jester Race (Deluxe)'})?.track_id,'TR00002');
  assert.equal(app.shortcutLocalSongSearchHit([...rows,{track_id:'TR00003',title:'Dead Eternity',artist:'In Flames',album:'The Jester Race (Deluxe)'}],{title:'Dead Eternity',artist:'In Flames',album:'The Jester Race (Deluxe)'}),undefined,'duplicate rows from the same edition stay unresolved');
  assert.equal(app.shortcutLocalSongSearchHit(rows,{title:'Dead Eternity',artist:'In Flames'}),undefined,'ambiguous album-less lookup stays unresolved');
  assert.equal(app.shortcutLocalSongSearchHit(rows.slice(0,1),{title:'Dead Eternity',artist:'In Flames'})?.track_id,'TR00001');
});

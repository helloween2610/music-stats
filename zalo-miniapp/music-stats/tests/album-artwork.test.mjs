import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';

const built=await build({
  stdin:{contents:`export {albumHeroArtworkUrl} from './src/lib/artwork-resolution'; export {songPlayedWithinWindow} from './src/lib/recent-play';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
});
const app=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('album hero upgrades only supported Last.fm 300px artwork',()=>{
  const lastfm='https://lastfm-img.freetls.fastly.net/i/u/300x300/cover.jpg';
  assert.equal(app.albumHeroArtworkUrl(lastfm),'https://lastfm-img.freetls.fastly.net/i/u/600x600/cover.jpg');
  assert.equal(app.albumHeroArtworkUrl(lastfm+'?v=1'),'https://lastfm-img.freetls.fastly.net/i/u/600x600/cover.jpg?v=1');
  assert.equal(app.albumHeroArtworkUrl('https://lastfm-img.freetls.fastly.net/i/u/600x600/cover.jpg'),'https://lastfm-img.freetls.fastly.net/i/u/600x600/cover.jpg');
  assert.equal(app.albumHeroArtworkUrl('https://e-cdns-images.dzcdn.net/images/cover/x/500x500.jpg'),'https://e-cdns-images.dzcdn.net/images/cover/x/500x500.jpg');
  assert.equal(app.albumHeroArtworkUrl(undefined),'');
});

test('album artwork uses an inclusive three-day clear window',()=>{
  const day=24*60*60*1000;
  const now=Date.UTC(2026,10,28,12);
  assert.equal(app.songPlayedWithinWindow({last_played:(now-3*day+1)/1000},3*day,now),true,'just below three days');
  assert.equal(app.songPlayedWithinWindow({last_played:(now-3*day)/1000},3*day,now),true,'exactly three days');
  assert.equal(app.songPlayedWithinWindow({last_played:(now-3*day-1)/1000},3*day,now),false,'just above three days');
  assert.equal(app.songPlayedWithinWindow({},3*day,now),false,'missing LP stays obscured');
});

test('album artwork parses SQLite Vietnam-local LP at the exact 72-hour boundary',()=>{
  const windowMs=72*60*60*1000;
  // 12:00 Vietnam is 05:00 UTC. SQLite stores the former without a zone.
  const now=Date.parse('2026-11-28T05:00:00Z');
  assert.equal(app.songPlayedWithinWindow({last_played:'2026-11-25 12:01'},windowMs,now),true,'71h59 remains clear');
  assert.equal(app.songPlayedWithinWindow({last_played:'2026-11-25 12:00'},windowMs,now),true,'exactly 72h remains clear');
  assert.equal(app.songPlayedWithinWindow({last_played:'2026-11-25 11:59'},windowMs,now),false,'72h01 is obscured');
  assert.equal(app.songPlayedWithinWindow({last_played:now-windowMs},windowMs,now),true,'numeric milliseconds remain supported');
});

test('album rows restore LP focus without changing playlist policy or removed-state cues',()=>{
  const album=fs.readFileSync('src/screens/album.tsx','utf8');
  const main=fs.readFileSync('src/screens/main.tsx','utf8');
  const playlists=fs.readFileSync('src/screens/playlists.tsx','utf8');
  const css=fs.readFileSync('src/css/app.scss','utf8');
  const layout=fs.readFileSync('src/components/layout.tsx','utf8');
  const shortcuts=fs.readFileSync('src/components/shortcuts.tsx','utf8');
  assert.match(album,/ALBUM_ARTWORK_RECENT_WINDOW_MS=3\*24\*60\*60\*1000/);
  assert.equal((album.match(/softFocusArtwork artworkRecentWindowMs=\{ALBUM_ARTWORK_RECENT_WINDOW_MS\}/g)||[]).length,2,'local and catalog Album rows share policy');
  assert.match(main,/is-current-native-song/,'current playback still overrides focus');
  assert.match(main,/songPlayedWithinWindow\(r,artworkRecentWindowMs\)/);
  assert.match(css,/song-artwork-soft-focus:is\(\.is-current-native-song,\.is-recently-played-song\)[\s\S]*?filter:none/);
  assert.match(album,/albumHeroArtworkUrl\(album\.img\)/);
  assert.match(album,/titleTone:unreleasedTrack\([^?]+\?'unreleased':r\.local\.gone\?'outside-library'/s);
  assert.match(album,/r\.local\.gone && <div className="album-removed t3">Không còn trong thư viện<\/div>/);
  assert.match(playlists,/SongListRow[^>]*softFocusArtwork/);
  assert.match(layout,/album:\s*AlbumScreen/,'direct routes use the same Album screen');
  assert.match(shortcuts,/c\.go\(['"]album['"],albumId\(/,'menu navigation uses the same Album route');
  assert.doesNotMatch(album,/\b(?:IOS_APP|MAC_DESKTOP)\b/,'iPhone and Mac share the policy');
});

test('missing artwork uses a flat fallback while real artwork and ambient remain untouched',()=>{
  const css=fs.readFileSync('src/css/app.scss','utf8');
  const ui=fs.readFileSync('src/components/ui.tsx','utf8');
  assert.match(ui,/<span className="thumb-fallback-label">\{label \?\? ini\}<\/span>/);
  assert.match(css,/\.thumb:not\(\.has-image\), \.thumb\.image-error \{[\s\S]*?border:0;[\s\S]*?background:transparent;[\s\S]*?color:var\(--missing-art-label-color,var\(--text\)\)/);
  assert.match(css,/\.thumb:not\(\.has-image\) > \.thumb-fallback-label,[\s\S]*?color:var\(--missing-art-label-color,var\(--text\)\);[\s\S]*?opacity:var\(--missing-art-label-opacity,1\)/);
  assert.match(css,/\.has-ambient-backdrop \.screen-foreground \{[\s\S]*?--missing-art-label-color:#fff;[\s\S]*?--missing-art-label-opacity:\.35/);
  assert.match(css,/\.thumb:not\(\.has-image\)::before, \.thumb\.image-error::before \{[\s\S]*?var\(--glass-bar[\s\S]*?opacity:\.5;[\s\S]*?backdrop-filter:blur\(18px\)/);
  assert.match(css,/@supports not \(\(-webkit-backdrop-filter:[\s\S]*?\.thumb:not\(\.has-image\)::before[\s\S]*?linear-gradient\(145deg,var\(--surface2\),var\(--surface\)\)/);
  assert.doesNotMatch(css,/\.thumb\s*\{[\s\S]{0,220}repeating-linear-gradient/);
  assert.doesNotMatch(css,/\.thumb\.has-image:not\(\.image-error\)[^{]*\{[^}]*backdrop-filter/);
  assert.match(css,/\.song-row \.song-artwork > \.thumb:not\(\.has-image\) > \.thumb-fallback-label,[\s\S]*?display:none/,'song placeholders hide initials only');
  assert.match(css,/\.song-row \.song-artwork > \.thumb:not\(\.has-image\)::before,[\s\S]*?filter:none;[\s\S]*?opacity:\.5;[\s\S]*?linear-gradient\(145deg,var\(--surface2\),var\(--surface\)\);[\s\S]*?mask-image:none/,'song placeholders keep flat half-opacity square edges');
  assert.doesNotMatch(css,/\.album[^\n,{]*\.thumb-fallback-label[^\{]*\{[^}]*display:none/,'album initials remain unchanged');
});

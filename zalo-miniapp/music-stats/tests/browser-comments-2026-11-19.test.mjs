import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('album ranking tiles keep year, artist, semantic metrics, and compact row spacing', () => {
  const grid=read('src/components/album-grid.tsx');
  const main=read('src/screens/main.tsx');
  const metadata=read('src/lib/metadata.ts');
  const styles=read('src/css/app.scss');
  assert.match(main,/<AlbumGrid albums=\{vm\.albums\.slice\(0,limit\)\} showRank inlineArtist variant="ranking"\/>/);
  assert.match(grid,/const albumVariant=variant \|\| \(showRank\?'ranking':'standard'\)/);
  assert.match(grid,/showArtist&&<div className=\{`album-row-artist/);
  assert.match(metadata,/a\.year = a\.years\.size \? Math\.min\(\.\.\.a\.years\) : null/);
  assert.match(grid,/row\.includes\('listening'\)/);
  assert.match(styles,/\.album-tile > \.music-metadata \{ margin-top:0; \}/);
});

test('collapsed Mac player cover stays inside the toggle', () => {
  const styles=read('src/css/desktop.scss');
  const block=styles.match(/\.mac-player-toggle-cover \{([^}]*)\}/)?.[1] || '';
  assert.match(block,/height:100%;/);
  assert.doesNotMatch(block,/height:100vh;/);
});

test('album rows align right metadata and mute disliked metadata', () => {
  const styles=read('src/css/app.scss');
  assert.match(styles,/\[data-song-variant="5"\] \.song-config-right \.artist-last-played \{ min-width:0; line-height:14px; \}/);
  assert.match(styles,/\[data-song-variant="5"\] \.song-config-right > \.song-play-next-metric \{ display:inline-flex; align-items:flex-end; line-height:14px; \}/);
  assert.match(styles,/\.song-row\.song-disliked \.song-configured-right,[\s\S]*?\.song-row\.song-disliked \.song-configured-right \* \{ color:#62626b!important; \}/);
});

test('playlist album artist and queue covers follow the configured recent-play threshold', () => {
  const main=read('src/screens/main.tsx');
  const album=read('src/screens/album.tsx');
  const albums=read('src/lib/albums.ts');
  const artist=read('src/screens/detail.tsx');
  const playlists=read('src/screens/playlists.tsx');
  const player=read('src/components/native-player.tsx');
  const recentPlay=read('src/lib/recent-play.ts');
  const currentSong=read('src/lib/current-native-song.ts');
  const ui=read('src/components/ui.tsx');
  const styles=read('src/css/app.scss');
  assert.match(main,/softFocusArtwork \? ' song-artwork-soft-focus' : ''/);
  assert.match(main,/isCurrentNativeSong \? ' is-current-native-song' : ''/);
  assert.match(main,/isRecentlyPlayedSong \? ' is-recently-played-song' : ''/);
  assert.match(album,/<SongListRow showPlayNext softFocusArtwork/);
  assert.match(albums,/last_played:t\.last_played \?\? t\.lastPlayed/);
  assert.match(artist,/showAlbumTrackPosition softFocusArtwork/);
  assert.match(playlists,/<SongListRow r=\{row\} hideArtist showPlayNext softFocusArtwork/);
  assert.match(playlists,/last_played:lastPlayedAt/);
  assert.match(playlists,/isRecentlyPlayed\?' is-recently-played-song':''/);
  assert.match(recentPlay,/readAppearancePreferences\(\)\.logic\.lastPlayed\.sageHours/);
  assert.match(recentPlay,/value\.logic\.lastPlayed\.sageHours/);
  assert.match(styles,/\.page-switcher-toggle \{[\s\S]*?background:#000;[\s\S]*?backdrop-filter:blur\(18px\) saturate\(1\.12\)/);
  assert.match(recentPlay,/age >= 0 && age < recentPlayWindowMs\(\)/);
  assert.match(player,/recentlyPlayed \? " recently-played" : ""/);
  assert.match(currentSong,/persistentIds\.some\(id => current\.persistentIds\.includes\(id\)\)/);
  assert.match(currentSong,/if \(comparedIdentity\) return false;/);
  const identityKey=currentSong.match(/const key = JSON\.stringify\(\[([^\]]+)\]\);/)?.[1] || '';
  assert.doesNotMatch(identityKey,/elapsed|playing/);
  assert.match(styles,/\.song-row\.song-artwork-soft-focus \.song-artwork > \.thumb > img \{[\s\S]*?filter:blur\(3px\) saturate\(\.7\);[\s\S]*?opacity:\.8;[\s\S]*?transform:scale\(1\.5\);/);
  assert.match(styles,/\.song-row\.song-artwork-soft-focus \.song-artwork > \.thumb > img \{[\s\S]*?-webkit-mask-image:linear-gradient\(to right,[^;]+\),linear-gradient\(to bottom,[^;]+\);[\s\S]*?mask-composite:intersect;/);
  assert.doesNotMatch(styles.match(/\.song-row\.song-artwork-soft-focus \.song-artwork > \.thumb > img \{([^}]*)\}/)?.[1] || '',/brightness/);
  assert.match(styles,/\.song-row\.song-artwork-soft-focus:is\(\.is-current-native-song,\.is-recently-played-song\) \.song-artwork > \.thumb > img \{[\s\S]*?filter:none;[\s\S]*?opacity:1;[\s\S]*?transform:scale\(1\);/);
  assert.match(ui,/\(img \? " has-image" : ""\)/);
  assert.match(ui,/parentElement\?\.classList\.add\("image-error"\)/);
  assert.match(styles,/\.song-row\.song-artwork-soft-focus \.song-artwork > \.thumb\.has-image:not\(\.image-error\) \{\s*overflow:visible!important;\s*background:transparent;\s*color:transparent;/);
  assert.match(styles,/\.card\.artist-song-list \{ border-radius:0; overflow:visible; \}/);
  assert.match(styles,/\.album-tracks \.card\.song-list,[\s\S]*?\.screen-playlist \.card\.playlist-song-list \{ border-radius:0; overflow:visible; \}/);
  assert.match(styles,/body\.ios-app :is\(\.screen-playlist \.playlist-detail-header,\.screen-album \.album-detail-header\) \{ margin-top:2px; \}/);
  assert.match(styles,/\.native-queue-row:not\(\.current\):not\(\.recently-played\):not\(\.is-current-native-song\) \.native-queue-art img \{[\s\S]*?filter:blur\(3px\) saturate\(\.7\);[\s\S]*?opacity:\.8;[\s\S]*?transform:scale\(1\.5\);/);
  assert.match(styles,/\.native-queue-row:not\(\.current\):not\(\.recently-played\):not\(\.is-current-native-song\) \.native-queue-art\.has-image \{\s*overflow:visible;\s*background:transparent;\s*color:transparent;/);
  assert.match(styles,/\.native-queue-row:is\(\.current,\.recently-played,\.is-current-native-song\) \.native-queue-art img \{[\s\S]*?filter:none;[\s\S]*?opacity:1;[\s\S]*?transform:scale\(1\);/);
  assert.match(styles,/\.artwork-rank \{[^}]*background:rgba\(8,9,13,\.75\);/);
  assert.match(styles,/\.playlist-rank-badge \{[^}]*background:rgba\(8,9,13,\.75\);/);
  assert.match(styles,/\.widget-preview-artwork-rank \{[^}]*background:rgba\(8,9,13,\.75\);/);
  assert.match(styles,/\.native-art-rank\.artwork-rank \{[^}]*background:rgba\(8,9,13,\.75\);/);
  assert.match(styles,/\.song-row\.song-artwork-soft-focus \.song-artwork > \.thumb\.has-image:not\(\.image-error\) \+ \.artwork-rank \{[^}]*background:rgba\(8,9,13,\.5\);/);
  assert.match(playlists,/track\.lastPlayed\]\.map\(playlistLastPlayedSeconds\)/);
  assert.match(playlists,/artwork\[track\.persistentId\] \|\| nativePlayerArtworkUrl\(track\.persistentId\)/);
  assert.match(playlists,/historyLastPlayedAt,track\.lastPlayed\]/);
});

test('the current song shows a live remaining-time marker in every song list', () => {
  const main=read('src/screens/main.tsx');
  const playlists=read('src/screens/playlists.tsx');
  const player=read('src/components/native-player.tsx');
  const currentSong=read('src/lib/current-native-song.ts');
  const styles=read('src/css/app.scss');
  assert.match(main,/useCurrentNativeSong\(r,true\)/);
  assert.match(main,/export function CurrentNativePlaybackMetric/);
  assert.match(main,/playback\.playing&&<span className="song-current-equalizer"/);
  assert.match(main,/currentPlayback\|\|renderConfiguredZone\('right'\)/);
  assert.match(playlists,/isCurrentNativeSong\?<CurrentNativePlaybackMetric active\/>/);
  assert.match(player,/useCurrentNativeSong\(item,true\)/);
  assert.match(player,/zone==='right'&&matchesCurrentNativeSong/);
  assert.match(player,/currentPlayback\.playing&&<span className="song-current-equalizer"/);
  assert.match(currentSong,/enabled \? subscribeNativePlayer : idleSubscribe/);
  assert.match(currentSong,/Math\.ceil\(\(Number\(now\.duration\) \|\| 0\) - \(Number\(now\.elapsed\) \|\| 0\)\)/);
  assert.doesNotMatch(styles,/\.song-row\.is-current-native-song \{/);
  assert.doesNotMatch(styles,/\.native-queue-row\.is-current-native-song \.native-queue-play/);
  assert.match(styles,/\.song-current-playback \{[^}]*color:var\(--up\);[^}]*font-size:10\.5px;/);
  assert.match(styles,/@keyframes song-current-level/);
  const album=read('src/screens/album.tsx');
  assert.match(album,/<SongListRow key=\{r\.id\}[\s\S]*?softFocusArtwork[\s\S]*?img:album\.img/);
});

test('album artist strip shows library tracks, year, added date, and last play in order', () => {
  const albumScreen=read('src/screens/album.tsx');
  const vm=read('src/vm.ts');
  const metadata=read('src/lib/metadata.ts');
  const listDisplay=read('src/lib/list-display.ts');
  assert.match(albumScreen,/<AlbumGrid albums=\{albums\} hideArtist variant="standard"\/>/);
  assert.match(vm,/text:`\$\{group\.libraryTracks\}\/\$\{group\.totalTracks\}♪`/);
  assert.match(vm,/r\.artistTone=artistTone\(index\.artists\[albumArtist\]\?\.allHours \|\| 0\)/);
  assert.match(metadata,/title: 'Lần nghe cuối'/);
  assert.ok(listDisplay.indexOf("title.includes('so bai')") < listDisplay.indexOf("title.includes('album')"));
});

test('iPhone album sections, Today metrics, and album ranking metadata follow the requested layout', () => {
  const albumScreen=read('src/screens/album.tsx');
  const main=read('src/screens/main.tsx');
  const styles=read('src/css/app.scss');
  assert.match(albumScreen,/className="album-related-sections" style=\{\{order:albumSections\.findIndex\(section=>section\.id==='similar'\)\}\}/);
  assert.match(albumScreen,/album-related-sections[\s\S]*?placement="mobile"[\s\S]*?SimilarAlbumsSection/);
  assert.match(main,/showRank inlineArtist variant="ranking"/);
  assert.match(styles,/today-custom-section\[data-today-section="topSongs"\][^\n]+font-size:var\(--list-metadata-size,10px\) !important/);
  assert.doesNotMatch(styles,/today-custom-section\[data-today-section="topSongs"\][^\n]+font-size:calc\(var\(--list-metadata-size,10px\) - 1px\)/);
  assert.match(styles,/\.has-ambient-backdrop \.screen-foreground \{ z-index:auto; \}/);
  assert.match(styles,/\.has-ambient-backdrop \.screen-foreground:has\(> :is\(\.native-app-backdrop,\.mac-detail-artwork-backdrop\)\) \{ isolation:isolate; \}/);
  assert.match(styles,/\.has-ambient-backdrop \.screen-foreground > :is\(\.native-app-backdrop,\.mac-detail-artwork-backdrop\) \{ z-index:0; \}/);
  assert.match(styles,/\.has-ambient-backdrop \.screen-foreground > :not\(\.native-app-backdrop\):not\(\.mac-detail-artwork-backdrop\) \{ position:relative; z-index:auto; \}/);
  assert.match(styles,/\.has-ambient-backdrop > \.app-content \{ z-index:auto; \}/);
  assert.match(styles,/\.has-ambient-backdrop \.sc:not\(\.screen-player\):not\(\.screen-widgetPreview\) \{ isolation:auto; \}/);
  const ambientTitleRule=styles.match(/\.has-ambient-backdrop :is\(([\s\S]*?)\) \{\s*color:#fff!important;\s*opacity:\.35;[\s\S]*?mix-blend-mode:normal;/);
  assert.ok(ambientTitleRule);
  for(const selector of [
    '.screen-foreground .sec',
    '.screen-foreground h2',
    '.screen-foreground h3',
    '.screen-foreground h4',
    '.screen-foreground .today-artist-prelude-head > :first-child',
    '.screen-foreground .sec-row > .link',
    '.screen-foreground .new-dashboard-heading',
  ]) assert.match(ambientTitleRule[1],new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  assert.doesNotMatch(ambientTitleRule[1],/\.screen-foreground \.title15/);
  assert.match(styles,/\.screen-foreground \.song-title-line > \.title15,[\s\S]*?mix-blend-mode:normal!important;/);
  assert.doesNotMatch(styles,/body\[data-interface-version="3"\] \.has-ambient-backdrop :is\(/);
  assert.doesNotMatch(styles,/ambient-title-color|body\[data-interface-version="3"\]:is\(\.ios-app,\.browser-desktop\.mac-ipad-desktop\)[\s\S]*?mix-blend-mode:normal;/);
  assert.match(read('src/components/layout.tsx'),/MacDetailArtworkBackdrop[\s\S]*?applyAmbientPlaylistPalette\(event\.currentTarget\)/);
  assert.match(read('src/components/layout.tsx'),/<div ref=\{content\} className="screen-foreground">[\s\S]*?<NativeAppBackdrop\/>/);
  assert.match(read('src/components/layout.tsx'),/IOS_APP \|\| BROWSER_PREVIEW \|\| MAC_DESKTOP/);
  assert.doesNotMatch(styles,/\.has-ambient-backdrop :is\([\s\S]*?\.screen-foreground h1,/);
  assert.match(styles,/\.screen-foreground \.playlist-detail-copy \.playlist-heading-row > \.sec \{\s*color:var\(--text\)!important;\s*opacity:1!important;[\s\S]*?mix-blend-mode:normal!important;/);
});

test('display settings hide redundant card subtitles and the display filter cap',()=>{
  const source=read('src/screens/detail.tsx');
  const styles=read('src/css/app.scss');
  assert.doesNotMatch(source,/className="cap">Hiển thị & lọc/);
  assert.match(styles,/\.interface-list-defaults > \.appearance-settings-head \.sub13,[\s\S]*?\.interface-section-settings > \.appearance-settings-head \.sub13,[\s\S]*?\.appearance-settings > \.appearance-settings-head \.sub13 \{ display:none; \}/);
});

test('album standard and ranking metadata are independently configurable', () => {
  const preferences=read('src/lib/interface-preferences.ts');
  const settings=read('src/screens/detail.tsx');
  const grid=read('src/components/album-grid.tsx');
  const main=read('src/screens/main.tsx');
  assert.match(preferences,/standard:albumVariantDefault\('standard'\)/);
  assert.match(preferences,/ranking:albumVariantDefault\('ranking'\)/);
  assert.match(preferences,/\? \['index','title','tracks','year','added','lastPlayed'\]/);
  assert.match(preferences,/: \['index','title','tracks','artist','year','added','listening','plays'\]/);
  assert.match(settings,/ALBUM_LIST_VARIANTS\.map/);
  assert.match(settings,/preferences\.albumVariants\[variant\.id\]/);
  assert.match(settings,/variant\.id==='ranking'\?'3 hàng':'2 hàng'/);
  assert.match(preferences,/{ id: 'index', label: 'Số thứ tự' }/);
  assert.match(preferences,/{ id: 'title', label: 'Tên album' }/);
  assert.match(settings,/<strong>Hàng \{rowIndex\+1\}<\/strong>/);
  assert.match(settings,/onClick=\{\(\)=>toggleAlbumVariantMetadata\(variant\.id,key\)\}/);
  assert.match(settings,/aria-label="Mẫu album"/);
  assert.match(settings,/setSectionAlbumVariant/);
  assert.match(settings,/interface-section-album-metadata-zones/);
  assert.match(settings,/stepSectionAlbumMetadata/);
  assert.match(settings,/<strong>Hàng \{rowIndex\+1\}<\/strong>/);
  assert.match(settings,/aria-label=\{`Đưa \$\{labels\.get\(id\)\|\|id\} xuống`\}/);
  assert.match(grid,/data-album-variant=\{albumVariant\}/);
  assert.match(preferences,/albumRows\?: AlbumMetadataRows/);
  assert.match(preferences,/albumMetadataRows=/);
  assert.match(settings,/moveSectionAlbumMetadata/);
  assert.match(grid,/useAlbumMetadataRows/);
  assert.match(grid,/row\.includes\('artist'\)/);
  assert.match(main,/albumRows\.length \? <AlbumGrid albums=\{albumRows\}\/>/);
});

test('artist last played uses the shared relative age label and color', () => {
  const main=read('src/screens/main.tsx');
  const vm=read('src/vm.ts');
  assert.match(main,/lastPlayedLabel=r\.lastPlayedAt\?elapsedAgeLabel\(r\.lastPlayedAt\):r\.lastPlayed/);
  assert.match(main,/color:lastPlayedColor\(r\.lastPlayedAt\)/);
  assert.match(vm,/lastPlayed: elapsedAgeLabel\(r\.lastPlayed\), lastPlayedAt:r\.lastPlayed/);
});

test('shortcut headers use ranking templates without duplicate metrics', () => {
  const shortcuts=read('src/components/shortcuts.tsx');
  const grid=read('src/components/album-grid.tsx');
  const styles=read('src/css/app.scss');
  assert.match(shortcuts,/e\.kind==='song'\?preferences\.songVariants\['4'\]/);
  assert.match(shortcuts,/e\.kind==='album'\?preferences\.albumVariants\.ranking/);
  assert.match(shortcuts,/const artistRankOrder=\['tracks','added','lastPlayed'/);
  assert.match(shortcuts,/prepareListMetadata\(e\.metadata,template\)/);
  assert.match(shortcuts,/key!=='plays'&&key!=='listening'/);
  assert.match(shortcuts,/data-shortcut-variant=\{`\$\{e\.kind\}-rank`\}/);
  assert.match(shortcuts,/const rawMetadata=trackMetadata/);
  assert.match(shortcuts,/const zones=preferences\.songVariantZones\['4'\]/);
  assert.match(shortcuts,/renderZone\('row1'\).*renderZone\('row2'\).*renderZone\('row3'\)/);
  assert.match(shortcuts,/zones\.right\.includes\('rankHistory'\)/);
  assert.match(shortcuts,/className="shortcut-song-metric-line"/);
  assert.match(shortcuts,/sparkGap\(songRankTimeline\(rows,vnToday\(\),currentRank\)\.ranks/);
  assert.match(shortcuts,/ShortcutRankHistoryLine rows=\{songHistoryDetail\.rankHistory\} currentRank=/);
  assert.match(styles,/\.shortcut-song-zone \.shortcut-song-label-artist\[class\*="tone-"\] \{[^}]*font-size:var\(--rule-metadata-size,var\(--type-caption,10px\)\)/);
  assert.match(styles,/\.shortcut-song-metric-line \{[^}]*display:flex;[^}]*gap:6px/);
  assert.match(shortcuts,/`\$\{r\.listenedTracks\}\/\$\{r\.libraryTracks\}♪`/);
  assert.match(shortcuts,/upsert\('lastPlayed'/);
  assert.match(grid,/rowIndex>0&&!showTitle\?'album-row-index':'album-title'/);
  assert.match(styles,/\.album-row-index \{[^}]*font-size:var\(--list-metadata-size,10px\)/);
});

test('long song shortcuts prioritize listening time and artist rows expose queue actions', () => {
  const shortcuts=read('src/components/shortcuts.tsx');
  const detail=read('src/screens/detail.tsx');
  assert.match(shortcuts,/durationSeconds:Number\(r\.duration_s \|\| r\.durationSeconds \|\| r\.duration\) \|\| undefined/);
  assert.match(shortcuts,/const prioritizeListening=Number\(e\.durationSeconds\)>360/);
  assert.match(shortcuts,/prioritizeListening\?<[\s\S]*?shortcut-song-listening-primary[\s\S]*?\{e\.listening\}[\s\S]*?\{e\.plays\}/);
  assert.match(detail,/function artistSongQueueContext\(rows:Any\[\],index:number,fallbackArtist:string,label=fallbackArtist\)/);
  assert.match(detail,/queueContext:artistSongQueueContext\(artistSongs,k,a\.name\)/);
  assert.match(detail,/queueContext:artistSongQueueContext\(songs,index,artist\?\.name \|\| '',`Top 10 · \$\{artist\?\.name \|\| 'Nghệ sĩ'\}`\)/);
  assert.match(shortcuts,/e\.queueContext\?<div className="shortcut-native-play-row">/);
});

test('artist detail separates songs and albums and preserves album shortcut totals', () => {
  const preferences=read('src/lib/interface-preferences.ts');
  const detail=read('src/screens/detail.tsx');
  const albumScreen=read('src/screens/album.tsx');
  const playlistAlbums=read('src/lib/playlist-albums.ts');
  const styles=read('src/css/app.scss');
  assert.match(preferences,/ArtistDetailSectionId = 'header' \| 'songs' \| 'albums' \| 'score'/);
  assert.match(preferences,/{ id: 'songs', label: 'Bài hát'/);
  assert.match(preferences,/{ id: 'albums', label: 'Album'/);
  assert.match(preferences,/sourceOverrides\['details\.artist\.content'\]/);
  assert.match(detail,/sectionKey="details\.artist\.songs"/);
  assert.match(detail,/sectionKey="details\.artist\.albums"/);
  assert.match(albumScreen,/function ArtistAlbumsSection[\s\S]*?<ListSectionScope sectionKey="details\.artist\.albums">/);
  assert.match(detail,/<AlbumGrid albums=\{a\.albums\} hideArtist variant="standard"\/>/);
  assert.match(playlistAlbums,/allTimeMetric:total\?\.plays/);
  assert.match(playlistAlbums,/allTimeListening:total\?\.hours/);
  assert.match(styles,/\.artist-monthly-history-chart \{[^}]*margin:14px var\(--screen-gutter\) 16px/);
  assert.match(styles,/data-overview-section="albums"[^}]*margin-top:4px/);
  assert.match(styles,/\.artist-detail-albums \.album-cover \+ \.album-config-row \{ margin-top:4px; \}/);
  assert.match(styles,/\.album-artist-albums \.album-cover \+ \.album-config-row \{ margin-top:4px; \}/);
});

test('Saved has a NEW tab for playlists in the New Music folder', () => {
  const discovery=read('src/screens/discovery.tsx');
  const playlists=read('src/lib/playlists.ts');
  const styles=read('src/css/app.scss');
  const vm=read('src/vm.ts');
  const newSongSection=discovery.slice(discovery.indexOf('function NewSongSection'),discovery.indexOf('const moment='));
  assert.match(discovery,/isNewPlaylistFolder=.*\^_\?new\(\?: music\)\?\$/);
  assert.match(discovery,/label:`NEW \$\{newPlaylists\.length\}`/);
  assert.match(discovery,/SavedNewDashboard rows=\{newPlaylists\}/);
  assert.match(discovery,/c\.go\('playlist',playlist\.id\)/);
  assert.match(discovery,/source\('A_Recommend songs'\)/);
  assert.match(discovery,/source\('A_Recommend albums'\)/);
  assert.match(discovery,/savedRecentRows=visibleSavedRows\.filter/);
  assert.match(discovery,/title="Songs To Play"/);
  assert.match(discovery,/title="Recommend Albums"/);
  assert.match(discovery,/title="New Albums"/);
  assert.match(discovery,/title="Artists To Play"/);
  assert.match(discovery,/title="Playlists To Play"/);
  assert.doesNotMatch(discovery,/title="Archive Songs"/);
  assert.match(discovery,/new-album-cover-copy/);
  assert.match(discovery,/new-album-cover" style=\{playlistTileToneStyle/);
  assert.match(discovery,/<strong>\{album\.title\}<\/strong><span>\{album\.artist\}/);
  assert.match(discovery,/playlist-tile overview-playlist-tile list-display-playlist new-playlist-tile/);
  assert.match(discovery,/row song-row list-display-song new-song-row/);
  assert.match(discovery,/buildPlaylistMetaRows\(snapshot,library\)/);
  assert.match(discovery,/className="new-playlist-meta num"/);
  assert.match(discovery,/\{vn\(trackCount\)\}♪/);
  assert.match(discovery,/item\.title==='Lần nghe cuối'/);
  assert.doesNotMatch(discovery,/new-dashboard-summary/);
  assert.match(styles,/\.new-album-strip \{[^}]*gap:0/);
  assert.match(styles,/\.new-playlist-strip \{[^}]*grid-auto-flow:column;[^}]*grid-template-rows:repeat\(3,minmax\(78px,auto\)\);[^}]*overflow-x:auto/);
  assert.match(styles,/\.new-playlist-meta \{[^}]*position:absolute;[^}]*left:10px;[^}]*bottom:8px;[^}]*font-size:9px/);
  assert.match(discovery,/className="settings-tabs saved-source-tabs"/);
  assert.match(styles,/\.settings-tabs\.saved-source-tabs \{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.doesNotMatch(discovery,/\['recommend',`Gợi ý \$\{savedCounts\.recommend\}`\]/);
  assert.match(discovery,/\['newPlaylists',`NEW \$\{newPlaylists\.length\}`\],[\s\S]*\['upcoming',`Sắp ra mắt \$\{savedCounts\.upcoming\}`\],[\s\S]*\['other',`Khác \$\{savedCounts\.other\}`\]/);
  assert.match(styles,/\.new-album-cover-copy strong \{[^}]*font-size:11px/);
  assert.match(styles,/\.new-album-cover-copy > span \{[^}]*font-size:10px/);
  assert.match(discovery,/!standaloneSaved&&<input type="search"/);
  assert.match(discovery,/!standaloneSaved&&<div className="release-status/);
  assert.match(discovery,/library=\{vm\?\.nowPlayingLibrary\?\.length\?vm\.nowPlayingLibrary:vm\?\.playlistLibrary \|\| \[\]\}/);
  assert.match(playlists,/if \(row\.in_library === 0\) continue/);
  assert.match(discovery,/tone=\{outsideLibrary\?'outside-library':'gray'\}/);
  assert.doesNotMatch(newSongSection,/song-artwork/);
  assert.match(styles,/\.new-song-row \{[^}]*grid-template-columns:46px minmax\(0,1fr\)/);
  assert.match(styles,/\.new-song-row \.title15 \{[^}]*font-size:var\(--rule-primary-size,var\(--type-body\)\)!important/);
  assert.match(styles,/body\[data-interface-version="3"\] \.list-display-song\.new-song-row :is\(\.song-album,\.song-duration,\.music-metadata,\.music-metadata > \*\) \{[^}]*font-size:10px!important/);
  assert.match(vm,/"releases", "savedReleases"/);
  assert.match(vm,/scr === "releases" \|\| scr === "savedReleases"/);
  assert.match(discovery,/right\.dateAdded-left\.dateAdded/);
  assert.match(discovery,/playlistMoment\(b,'modified'\)-playlistMoment\(a,'modified'\)/);
  assert.match(discovery,/playlistMoment\(b,'played'\)-playlistMoment\(a,'played'\)/);
  assert.doesNotMatch(discovery,/label:`Tất cả \$\{savedAllRows\.length\}`/);
  assert.doesNotMatch(discovery,/label:`Đề xuất \$\{savedCounts\.playlistRecommend\}`/);
  assert.doesNotMatch(discovery,/label:`Mới phát hành \$\{savedCounts\.recent\}`/);
  assert.match(discovery,/\^M_/);
  assert.match(discovery,/\^N_/);
  assert.match(discovery,/useState<'all'\|SavedReleaseSource\|'newPlaylists'>\(standaloneSaved\?'newPlaylists':'all'\)/);
});

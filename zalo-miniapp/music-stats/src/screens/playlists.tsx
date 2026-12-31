import {type PlayPresentation} from '@/lib/play-presentation';
import { capturePlaylistVersion, captureSnapshotVersions } from '@/lib/playlist-evolution';
import { PlaylistEvolutionSheet } from '@/components/playlist-evolution-panel';
import {PlaylistManagementActions,PlaylistCreateActions,requestPlaylistManagement,usePlaylistFolderDrag} from '@/components/playlist-management';
import {MacPlaylistReorder} from '@/components/mac-playlist-reorder';
import {usePlaylistTopMenu} from '@/components/use-playlist-top-menu';
import {ListeningPlanButton} from '@/components/listening-plan-button';
import {PlaylistMenuMetadata} from '@/components/playlist-menu-metadata';
import {currentSongStreakDays} from '@/lib/song-streak';
import {isOldestFirst,isOneSongPerArtist,randomPlaybackSnapshot,subscribeRandomPlayback} from '@/lib/random-playback';
import {FavoriteAction} from '@/components/favorite-action';
import {DetailSongScroll} from '@/components/detail-song-scroll';
import { relatedPlaylists } from '@/lib/related-playlists';
import {loadMacModeTags} from '@/lib/ios-bridge';
import {matchesPlaylistMode,playlistModes,type PlaylistMode} from '@/lib/playlist-mode';
import {DAY_PICK_TAGS,dayPickDay,matchesDayPickForDay} from '@/lib/day-picks';
import { filterHiddenPlaylistsForDisplay, isPlaylistHidden, lovedPlaylists } from '@/lib/playlists';
import {playerDiagnostic} from '@/lib/player-diagnostics';
import {useAlbumStreams} from '@/components/album-streams';
import {SongFileIndicator} from '@/components/song-file-indicator';
import { canonicalAlbum } from '@/lib/album-groups';
import { albumId } from '@/lib/albums';
import { dislikedPersistentIds, isArchivedSong, isDislikedSong, nativeDislikeState, persistentIdKey, sortArtistSongs } from '@/lib/song-visibility';
import { applyArtworkRanks } from '@/lib/artwork-ranks';
import { fetchJson, getSavedData, refreshMissingLibraryArtwork, useApiRefresh } from '@/lib/api';
import { SongListeningMetrics } from '@/components/song-listening-metrics';
import { presentCollectionPlayback, FromHereActions, appendPlaylistToQueue, playPlaylistOneSongPerArtistInNativeApp, playPlaylistWithShuffleStrategyInNativeApp, albumShortcut, artistShortcut, shortcutLocalSongSearchHit, ShortcutTarget, songShortcut, useShortcutMenu } from '@/components/shortcuts';
import { ShortcutIconLabel } from '@/components/shortcut-action-icon';
import { ShortcutSheetNav, useSheetMotion, useSheetSwipeDismiss } from '@/components/shortcut-sheet-controls';
import { PlaylistMenuTarget } from '@/components/playlist-menu-target';
import { PlaylistMenuCover } from '@/components/playlist-menu-cover';
import { fixedPlaylistCover, playlistCoverSnapshot, subscribePlaylistCovers } from '@/lib/playlist-cover-artwork';
import { generateAndAssignPlaylistCover } from '@/lib/playlist-cover-generation';
import { prepareDetailAmbientNavigation } from '@/lib/detail-ambient';
import { pathOf } from '@/state';
import { ArtworkRank } from '@/components/artwork-rank';
import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react';
import type { Ctx, VM } from '@/vm';
import { EmptyState, Thumb } from '@/components/ui';
import { AppleMusicArtwork } from '@/components/apple-music-artwork';
import { LastfmScrobbleRefreshButton, LastfmTrackMetrics } from '@/components/lastfm-track-metrics';
import { LastPlayedText, MusicMetadata, SongRankingBadges, SongTitle } from '@/components/music-metadata';
import { searchAppleMusic, type AppleSearchResult } from '@/lib/discovery';
import { SongListRow, PlaylistRankGrid } from './main';
import { collectionDurationTone, durationLabel, elapsedAgeLabel, lastPlayedColor, releaseTone, type Tone } from '@/lib/metadata';
import { fmtH, fmtPlays, fmtWhen, ini, vn } from '@/lib/fmt';
import { sharedPlaylistLastPlayed, playlistSettingEventAffects, PLAYLIST_KEYWORDS_EVENT, PLAYLIST_PREFERENCES_EVENT, PLAYLIST_RANK_EXCLUDES_EVENT, PLAYLIST_RANK_HISTORY_EVENT, PLAYLIST_SNAPSHOT_EVENT, addPlaylistRankExclude, buildPlaylistMetaRows, buildPlaylistRankRows, invalidatePlaylistSnapshot, isPlaylistFavorite, isPlaylistRankExcluded, peekPlaylistSnapshot, playlistMetadataInclusionCounts, playlistLastPlayedSeconds, playlistTileToneStyle, readPlaylistRankExcludes, syncPlaylistRankingSettings, togglePlaylistFavorite, togglePlaylistHidden, togglePlaylistRankExclude, type Playlist, type PlaylistMetaRow, type PlaylistRankRow, loadPlaylistSnapshot, playlistLibraryIndex, playlistMetricMode, playlistTrackLibraryState, type PlaylistSnapshot, type PlaylistTrack } from '@/lib/playlists';
import { loadLocalSettingInNativeApp, consumeWidgetPlaylistSelectionInNativeApp, loadNativePlaylistTracksInNativeApp, loadPlaylistFavoriteIdsInNativeApp, loadPreviewNativePlaybackStarts, nativePlayerArtworkUrl, NATIVE_PLAYBACK_CHANGED_EVENT, openAppleMusicInNativeApp, openPlaylistInMusicNativeApp, playPlaylistInNativeApp, setPlaylistFavoriteInNativeApp, type NativePlaylistTrackSummary } from '@/lib/ios-bridge';
import { longPress } from '@/lib/long-press';
import {usePanePortalTarget} from '@/components/pane-portal';
import { lockTextSelection } from '@/lib/selection-lock';
import { BROWSER_PREVIEW, IOS_APP, MAC_APP, MAC_DESKTOP } from '@/config';
import { groupPlaylistAuditions, isAuditionPlaylist } from '@/lib/playlists';
import { useSortReorderAnimation } from '@/components/use-sort-reorder-animation';
import { PlaylistRankBadge } from '@/components/playlist-rank-badge';
import { readInterfacePreferences, subscribeInterfacePreferences, type PlaylistDetailSectionId } from '@/lib/interface-preferences';
import { readPlaylistRankingFormula, subscribePlaylistRankingFormula } from '@/lib/ranking-preferences';
import { ListSectionScope, listDisplayStyle, useListDisplayPreference } from '@/lib/list-display';
import { useCurrentNativeSong } from '@/lib/current-native-song';
import { subscribeAppForeground } from '@/lib/foreground';
import { getNativeLibrarySnapshot, refreshLocalLibrary } from '@/lib/local-library';
import { verifiedSearchLibraryTracks, type SearchLibraryTrack } from '@/lib/search-library-enrichment';
import { artworkBlurTierFromValue, playedWithinRecentThreshold } from '@/lib/recent-play';
import { playlistCountMetadata as buildPlaylistCountMetadata } from '@/lib/playlist-membership';
import { PlaylistModeMarks, PlaylistName, playlistRuleGroup, type PlaylistRuleGroup } from '@/components/playlist-name';
import { PlaylistOverlapSection } from '@/components/playlist-overlap';
import {
  buildMoodTimeline,
  computeMoodBiorhythm,
  currentPlaylistHour,
  PLAYLIST_MOOD_LABELS,
  playlistMatchesMood,
  readMoodSchedule,
  subscribeMoodSchedule,
  type MoodBiorhythmStats,
} from '@/lib/playlist-mood';
import { MoodBiorhythmSheet, useMoodTrackHours } from '@/components/mood-biorhythm-sheet';
import { PlaylistHealthSheet } from '@/components/playlist-health-sheet';

type P = {vm:VM; c:Ctx};
type PlaylistTrackSort='default'|'title'|'topSong'|'artist'|'album'|'year'|'lastPlayed'|'plays'|'library'|'streams';
const PLAYLIST_TRACK_SORTS:[PlaylistTrackSort,string][]=[['default','Mặc định'],['topSong','Top song'],['streams','Streams'],['title','Tên bài'],['artist','Nghệ sĩ'],['album','Album'],['year','Năm'],['lastPlayed','Last played ↑'],['plays','Last played ↓'],['library','Trong thư viện']];
function nativeTrackKey(value: unknown) {
  const raw=String(value || '').trim().replace(/^0x/i,'');
  if(!raw)return '';
  if(/^\d+$/.test(raw)) {
    try { return BigInt(raw).toString(16).toUpperCase(); } catch {}
  }
  return raw.toUpperCase();
}
function useSnapshot(enabled = true) {
  const [data,setData]=useState<PlaylistSnapshot|null>(()=>peekPlaylistSnapshot()),[error,setError]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!enabled)return;
    const sync=(event:Event)=>{if(!playlistSettingEventAffects(event,'keywords')&&!playlistSettingEventAffects(event,'preferences'))return;invalidatePlaylistSnapshot();setAttempt(n=>n+1);};
    const refresh=()=>void loadPlaylistSnapshot().then(value=>setData(value)).catch(()=>{});
    window.addEventListener(PLAYLIST_KEYWORDS_EVENT,sync);
    window.addEventListener(PLAYLIST_PREFERENCES_EVENT,sync);
    window.addEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);
    window.addEventListener('storage',sync);
    return()=>{window.removeEventListener(PLAYLIST_KEYWORDS_EVENT,sync);window.removeEventListener(PLAYLIST_PREFERENCES_EVENT,sync);window.removeEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);window.removeEventListener('storage',sync);};
  },[enabled]);
  useEffect(()=>{
    if(!enabled)return;
    let active=true;setError(false);
    loadPlaylistSnapshot().then(value=>{if(active)setData(value);}).catch(()=>{if(active&&!peekPlaylistSnapshot())setError(true);});
    return ()=>{active=false;};
  },[attempt,enabled]);
  return {data,error,retry:()=>setAttempt(n=>n+1)};
}
const folded=(value:string)=>value.normalize('NFC').toLocaleLowerCase('vi');
const containsArchive=(value:unknown)=>folded(String(value || '')).includes('archive');
const SEARCH_HISTORY_KEY='music-stats:search-history:v1';
const SEARCH_MATCH_MODE_KEY='music-stats:search-match-mode:v1';
function readSearchHistory(source:'library'|'apple') {
  try {
    const value=JSON.parse(window.localStorage.getItem(`${SEARCH_HISTORY_KEY}:${source}`) || '[]');
    return Array.isArray(value) ? value.filter((item):item is string=>typeof item==='string'&&item.trim().length>0).slice(0,8) : [];
  } catch { return []; }
}
function writeSearchHistory(source:'library'|'apple',query:string) {
  const value=query.trim();
  if(!value)return [];
  const history=readSearchHistory(source).filter(item=>searchKey(item)!==searchKey(value));
  const next=[value,...history].slice(0,8);
  try { window.localStorage.setItem(`${SEARCH_HISTORY_KEY}:${source}`,JSON.stringify(next)); } catch {}
  return next;
}

type GlobalSearchItem = { kind:'Bài hát'|'Nghệ sĩ'|'Album'|'Playlist'; playlistId?:string; playlistAverage?:number; title:string; subtitle?:string; artist?:string; album?:string; titleTone?:string; artistTone?:string; meta?:string; ini:string; img?:string; images?:string[]; round?:boolean; sortAlbum?:string; sortDisc?:number; sortTrack?:number; sortRelevance?:number; rankWeight?:number; noRating?:boolean; stopRating?:boolean; open:()=>void; shortcut?:any };
const searchKey=(value:unknown)=>folded(String(value || '').trim()).replace(/[‘’ʼ＇]/g,"'");
const escapeSearchPattern=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const searchSongShortcut=(row:any)=>songShortcut({...row,primaryPlay:true,duration_s:row.duration_s??row.duration,last_played:row.last_played??row.lastPlayedAt??row.lastPlayed});
export const searchTextMatches=(value:unknown,query:unknown,exactWord=false)=>{
  const haystack=searchKey(value), needle=searchKey(query);
  if(!haystack||!needle)return false;
  const tokens=needle.split(/\s+/).filter(Boolean);
  if(!exactWord)return tokens.every(token=>haystack.includes(token));
  return tokens.every(token=>new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeSearchPattern(token)}(?=$|[^\\p{L}\\p{N}])`,'u').test(haystack));
};
const searchYear=(row:any)=>{
  const source=row?.albumYear ?? row?.year ?? row?.releaseYear ?? row?.releaseDate ?? row?.release_date ?? '';
  return String(source).match(/(?:19|20)\d{2}/)?.[0] || '';
};
const searchTrackPosition=(row:any)=>{
  let metadata:any={};
  try { metadata=typeof row?.library_metadata==='string'?JSON.parse(row.library_metadata):row?.library_metadata || {}; } catch {}
  const number=(...values:unknown[])=>{
    for(const value of values) {
      const parsed=Number(value);
      if(Number.isFinite(parsed)&&parsed>0)return parsed;
    }
    return Number.MAX_SAFE_INTEGER;
  };
  return {
    disc:number(row?.disc,row?.discNumber,row?.disc_number,metadata.disc,metadata.discNumber),
    track:number(row?.trackNumber,row?.track,row?.track_number,metadata.trackNumber,metadata.track),
  };
};
const compareSearchTitle=(a:GlobalSearchItem,b:GlobalSearchItem)=>a.title.localeCompare(b.title,'vi',{sensitivity:'base'});
const compareSearchSongs=(a:GlobalSearchItem,b:GlobalSearchItem)=>
  searchKey(a.sortAlbum).localeCompare(searchKey(b.sortAlbum),'vi',{sensitivity:'base'})
  || (a.sortDisc ?? Number.MAX_SAFE_INTEGER)-(b.sortDisc ?? Number.MAX_SAFE_INTEGER)
  || (a.sortTrack ?? Number.MAX_SAFE_INTEGER)-(b.sortTrack ?? Number.MAX_SAFE_INTEGER)
  || compareSearchTitle(a,b);
const searchRelevance=(query:string,title:string,artist:string,album:string)=>{
  const q=searchKey(query), titleKey=searchKey(title), artistKey=searchKey(artist), albumKey=searchKey(album);
  const titleArtist=searchKey(`${title} ${artist}`), artistTitle=searchKey(`${artist} ${title}`);
  if(!q)return 99;
  if(titleArtist===q||artistTitle===q)return 0;
  if(titleKey===q)return 1;
  if(titleKey.startsWith(q))return 2;
  const tokens=q.split(/\s+/).filter(Boolean), primary=`${titleKey} ${artistKey}`;
  if(tokens.length&&tokens.every(token=>primary.includes(token)))return 3;
  if(primary.includes(q))return 4;
  if(`${primary} ${albumKey}`.includes(q))return 5;
  return 10;
};
const compareAppleSearchSongs=(a:GlobalSearchItem,b:GlobalSearchItem)=>
  (a.sortRelevance ?? 99)-(b.sortRelevance ?? 99) || compareSearchSongs(a,b);
const appleArtistMatches=(query:string,name:string,exactWord=false)=>{
  const q=searchKey(query), key=searchKey(name);
  if(!q||!key)return false;
  return searchTextMatches(key,q,exactWord) || (!exactWord && key.length>=Math.max(3,Math.ceil(q.length*.55)) && q.includes(key));
};
export function dedupeSearchLibrary(rows:any[]) {
  const groups=new Map<string,any[]>();
  const quality=(row:any)=>(row.date_added||row.dateAdded?4:0)+(row.last_played||row.lastPlayed||row.lastPlayedAt?2:0)+(/^TR\d+$/.test(String(row.id||row.track_id||''))?8:0);
  for(const row of rows){
    const key=[row.title,row.artist||row.album_artist,row.album].map(searchKey).join('\u001f');
    const group=groups.get(key)||[];
    const duration=Number(row.duration_s??row.duration)||0;
    const index=group.findIndex(old=>{const previous=Number(old.duration_s??old.duration)||0;return duration>0&&previous>0&&Math.abs(duration-previous)<=2;});
    if(index<0)group.push(row);
    else if(quality(row)>quality(group[index]))group[index]=row;
    groups.set(key,group);
  }
  return [...groups.values()].flat();
}
function buildGlobalSearchItems(query:string, data:PlaylistSnapshot, library:any[], artwork:any, exactWord:boolean, open:(kind:GlobalSearchItem['kind'], value:any)=>void) {
  const q=searchKey(query), items:Record<GlobalSearchItem['kind'],GlobalSearchItem[]>={
    'Bài hát':[], 'Nghệ sĩ':[], 'Album':[], 'Playlist':[],
  };
  const snapshotAlbumLibrary=new Map<string,boolean>();
  for(const track of Object.values(data.tracks || {})) {
    if(typeof track?.inLibrary!=='boolean')continue;
    const artist=String(track.albumArtist || track.artist || '').trim(), album=String(track.album || '').trim();
    if(!artist||!album)continue;
    const key=searchKey(`${artist}\u001f${canonicalAlbum(artist,album)}`);
    snapshotAlbumLibrary.set(key,(snapshotAlbumLibrary.get(key) || false) || track.inLibrary);
  }
  const explicitLibraryMembership=(row:any):boolean|undefined=>{
    if(row?.in_library===1||row?.in_library===true||row?.inLibrary===true)return true;
    if(row?.in_library===0||row?.in_library===false||row?.inLibrary===false||row?.gone||row?.outsideLibrary||row?.unmatched)return false;
    return undefined;
  };
  const libraryAlbumKeys=new Set((library || []).flatMap(row=>{
    const artist=String(row?.album_artist || row?.artist || '').trim(), album=String(row?.album || '').trim();
    if(!artist||!album)return [];
    const key=searchKey(`${artist}\u001f${canonicalAlbum(artist,album)}`);
    const membership=explicitLibraryMembership(row);
    return membership===true || (membership===undefined && snapshotAlbumLibrary.get(key)===true) ? [key] : [];
  }));
  const seen={song:new Set<string>(),artist:new Set<string>(),album:new Set<string>(),playlist:new Set<string>()};
  for(const row of dedupeSearchLibrary(library || [])) {
    const title=String(row.title || '').trim(), artist=String(row.artist || row.album_artist || '').trim(), album=String(row.album || '').trim();
    if(containsArchive(title)||containsArchive(album))continue;
    if(!title || !q || !searchTextMatches(`${title} ${artist} ${album}`,q,exactWord))continue;
    const id=String(row.id || row.libraryTrackId || row.tid || '').trim(), key=searchKey(`${title}\u001f${artist}\u001f${album}\u001f${id}`);
    if(!id || seen.song.has(key))continue;
    seen.song.add(key);
    const nativeImage=MAC_APP ? nativePlayerArtworkUrl(String(row.persistentId || row.apple_pid || '')) : '';
    const songImg=row.image || row.img || artwork?.tracks?.[id] || artwork?.albums?.[`${artist}\u001f${canonicalAlbum(artist,album)}`] || nativeImage;
    const year=searchYear(row), position=searchTrackPosition(row);
    items['Bài hát'].push({kind:'Bài hát',title,artist,album,subtitle:[artist,year].filter(Boolean).join(' · ') || 'Chưa rõ nghệ sĩ',titleTone:row.titleTone,artistTone:row.artistTone,ini:ini(title),img:songImg,sortAlbum:canonicalAlbum(artist,album),sortDisc:position.disc,sortTrack:position.track,shortcut:searchSongShortcut({...row,tid:id}),open:()=>open('Bài hát',row)});
    for(const name of [artist, String(row.album_artist || '').trim()]) {
      const artistKey=searchKey(name);
      if(!name || seen.artist.has(artistKey) || !searchTextMatches(artistKey,q,exactWord))continue;
      seen.artist.add(artistKey);
      items['Nghệ sĩ'].push({kind:'Nghệ sĩ',title:name,titleTone:row.artistTone,ini:ini(name),img:row.artistImage || artwork?.artists?.[name] || songImg,round:true,shortcut:artistShortcut({name}),open:()=>open('Nghệ sĩ',name)});
    }
    if(album && artist) {
      const albumTitle=canonicalAlbum(artist,album), albumKey=searchKey(`${artist}\u001f${albumTitle}`);
      if(containsArchive(albumTitle))continue;
      if(!seen.album.has(albumKey) && searchTextMatches(albumKey,q,exactWord)) {
        seen.album.add(albumKey);
        const inLibrary=libraryAlbumKeys.has(albumKey);
        items['Album'].push({kind:'Album',title:albumTitle,titleTone:inLibrary?row.albumTone:'outside-library',subtitle:[artist,year].filter(Boolean).join(' · '),ini:ini(albumTitle),img:row.image || row.img || artwork?.albums?.[`${artist}\u001f${albumTitle}`] || songImg,shortcut:albumShortcut({artist,title:albumTitle,albumTone:inLibrary?row.albumTone:'outside-library'}),open:()=>open('Album',{artist,title:albumTitle})});
      }
    }
  }
  const playlistAverages=new Map(buildPlaylistMetaRows(data,library).map(row=>[row.id,row.avg]));
  for(const row of buildPlaylistRankRows(data,library,data.playlists.length,undefined,false))playlistAverages.set(row.id,row.avg);
  const playlists=[...(data.bestAlbumPlaylist ? [data.bestAlbumPlaylist] : []),...data.playlists];
  for(const playlist of playlists) {
    const key=searchKey(`${playlist.name} ${playlist.path} ${playlist.folder}`);
    if(!searchTextMatches(key,q,exactWord) || seen.playlist.has(playlist.id))continue;
    seen.playlist.add(playlist.id);
    const images=[...new Set(playlist.items.flatMap(id=>{
      const track=data.tracks[id];
      if(!track)return [];
      const artist=String(track.albumArtist || track.artist || '').trim(), album=String(track.album || '').trim();
      const source=artwork?.tracks?.[id] || artwork?.tracks?.[track.persistentId || '']
        || artist&&album&&artwork?.albums?.[`${artist}\u001f${canonicalAlbum(artist,album)}`]
        || MAC_APP&&nativePlayerArtworkUrl(String(track.persistentId || id));
      return source ? [String(source)] : [];
    }))].slice(0,4);
    items.Playlist.push({kind:'Playlist',playlistId:playlist.id,playlistAverage:playlistAverages.get(playlist.id),title:playlist.name,subtitle:`${playlist.path || playlist.folder || 'Apple Music'} · ${playlist.items.length} bài`,ini:ini(playlist.name),images,open:()=>open('Playlist',playlist.id)});
  }
  (Object.keys(items) as GlobalSearchItem['kind'][]).forEach(kind=>items[kind].sort(kind==='Bài hát'?compareSearchSongs:compareSearchTitle));
  return items;
}

export function buildAppleSearchItems(query:string, data:PlaylistSnapshot|null, result:AppleSearchResult, exactWord:boolean, open:(kind:'Nghệ sĩ'|'Bài hát', value:any)=>void, verifiedLibrary:readonly SearchLibraryTrack[]=[]){
  const q=searchKey(query), items:Record<'Nghệ sĩ'|'Bài hát',GlobalSearchItem[]>={'Nghệ sĩ':[],'Bài hát':[]};
  const verifiedById=new Map(verifiedLibrary.map(row=>[String(row.track_id||row.id||''),row]));
  const snapshotRows=Object.entries(data?.tracks || {}).filter(([,track])=>track.inLibrary===true).map(([id,track])=>({...track,id,tid:id,libraryTrackId:id,in_library:1} as any));
  const snapshotIds=new Set(snapshotRows.map(row=>String(row.id)));
  const localRows=[...snapshotRows.map(row=>({...row,...(verifiedById.get(String(row.id))||{})})),...verifiedLibrary.filter(row=>!snapshotIds.has(String(row.track_id||row.id)))];
  const localArtists=new Map<string,any>();
  for(const row of localRows) {
    const artist=String(row.artist || row.album_artist || '').trim();
    if(artist && searchTextMatches(artist,q,exactWord) && !localArtists.has(searchKey(artist)))localArtists.set(searchKey(artist),row);
    const title=String(row.title || '').trim(), album=String(row.album || '').trim();
    if(title && searchTextMatches(`${title} ${artist} ${album}`,q,exactWord) && !containsArchive(title) && !containsArchive(album)) {
      const position=searchTrackPosition(row);
      const weight=Number(row.rank_weight??row.rankWeight);
      items['Bài hát'].push({kind:'Bài hát',title,artist,album,subtitle:[artist,searchYear(row)].filter(Boolean).join(' · '),ini:ini(title),sortAlbum:canonicalAlbum(artist,album),sortDisc:position.disc,sortTrack:position.track,sortRelevance:searchRelevance(query,title,artist,album),rankWeight:[.25,.5,.75].includes(weight)?weight:undefined,noRating:row.no_rating===1||row.no_rating===true,stopRating:!!row.stop_rating_at||/stop rating/i.test(String(row.comments||'')),shortcut:searchSongShortcut({...row,tid:row.track_id||row.id}),open:()=>open('Bài hát',row)});
    }
  }
  const seenArtists=new Set<string>();
  for(const row of result.artists || []) {
    const key=searchKey(row.name);
    if(!key || seenArtists.has(key) || !appleArtistMatches(query,row.name,exactWord))continue;
    seenArtists.add(key);
    const local=localArtists.get(key);
    items['Nghệ sĩ'].push({kind:'Nghệ sĩ',title:row.name,meta:row.genre,ini:ini(row.name),round:true,shortcut:artistShortcut({name:row.name}),open:()=>open('Nghệ sĩ',{name:row.name,url:row.url,external:!local})});
  }
  for(const [key,row] of localArtists) {
    if(seenArtists.has(key))continue;
    seenArtists.add(key);
    items['Nghệ sĩ'].push({kind:'Nghệ sĩ',title:row.artist,ini:ini(row.artist),round:true,shortcut:artistShortcut({name:row.artist}),open:()=>open('Nghệ sĩ',{name:row.artist,external:false})});
  }
  const seenSongs=new Set(items['Bài hát'].map(row=>searchKey(`${row.title}\u001f${row.artist || ''}\u001f${row.album || ''}`)));
  for(const row of result.songs || []) {
    if(containsArchive(row.title)||containsArchive(row.album))continue;
    if(!searchTextMatches(`${row.title} ${row.artist} ${row.album}`,q,exactWord))continue;
    const key=searchKey(`${row.title}\u001f${row.artist}\u001f${row.album}`);
    if(seenSongs.has(key))continue;
    seenSongs.add(key);
    const value={...row,storeId:row.id,catalogUrl:row.url,outsideLibrary:true,addToLibrary:{kind:'song',artist:row.artist,title:row.title,album:row.album}};
    items['Bài hát'].push({kind:'Bài hát',title:row.title,artist:row.artist,album:row.album,subtitle:[row.artist,row.year].filter(Boolean).join(' · '),titleTone:'outside-library',artistTone:'gray',ini:ini(row.title),sortAlbum:row.album,sortRelevance:searchRelevance(query,row.title,row.artist,row.album),shortcut:searchSongShortcut(value),open:()=>open('Bài hát',value)});
  }
  (Object.keys(items) as ('Nghệ sĩ'|'Bài hát')[]).forEach(kind=>items[kind].sort(kind==='Bài hát'?compareAppleSearchSongs:compareSearchTitle));
  return items;
}

function GlobalSearchResults({items}:{items:Record<GlobalSearchItem['kind'],GlobalSearchItem[]>}) {
  const openShortcut=useShortcutMenu();
  const groups:GlobalSearchItem['kind'][]=['Playlist','Nghệ sĩ','Album','Bài hát'];
  const total=groups.reduce((sum,kind)=>sum+items[kind].length,0);
  if(!total)return <EmptyState note="" title="Không tìm thấy trong thư viện" />;
  return <div className="global-search-results" aria-live="polite">
    {groups.filter(kind=>items[kind].length>0).map(kind=><section key={kind} className="global-search-section">
      <div className="sec-side"><div className="sec">{kind}</div><div className="side">{items[kind].length}</div></div>
      <div className="global-search-list">
        {items[kind].slice(0,12).map((item,index)=>{
          const row=<button type="button" className="global-search-row" key={kind+':'+item.title+':'+index} onClick={event=>{if(item.kind==='Bài hát'&&item.shortcut&&(event.target as Element).closest('.global-search-cover,.global-search-artwork'))openShortcut?.(item.shortcut);else item.open();}}> 
            {item.images?.length ? <span className={`global-search-cover${item.images.length>1?' is-collage':''}`} aria-hidden="true">
              {item.images.map((source,imageIndex)=><img key={`${source}:${imageIndex}`} src={source} alt="" loading="lazy" decoding="async" />)}
            </span> : <span className="global-search-artwork"><Thumb ini={item.ini} img={item.img} round={!!item.round} size={40}/></span>}
            <span className="global-search-copy"><strong className={`tone-${item.titleTone || 'gray'}`}>{item.kind==='Playlist'?<PlaylistName playlistId={item.playlistId} name={item.title} average={item.playlistAverage}/>:item.title}{item.kind==='Bài hát'&&<SongRankingBadges rankWeight={item.rankWeight} noRating={item.noRating} stopRating={item.stopRating}/>}</strong>{item.kind==='Bài hát'?<span className="global-search-song-metadata"><span className={`tone-${item.artistTone || 'gray'}`}>{item.artist}</span><MusicMetadata items={item.shortcut?.metadata}/></span>:item.subtitle&&<small>{item.subtitle}</small>}</span>
            {item.meta&&<span className="global-search-meta">{item.meta}</span>}
            <span className="global-search-chevron" aria-hidden="true">›</span>
          </button>;
          return item.shortcut ? <ShortcutTarget key={kind+':'+item.title+':'+index} entity={item.shortcut}>{row}</ShortcutTarget> : row;
        })}
      </div>
    </section>)}
  </div>;
}

export function SearchScreen({vm,c}:P) {
  const input=useRef<HTMLInputElement>(null);
  const query=c.p.q;
  const source=c.p.searchSource;
  const {data,error,retry}=useSnapshot(source==='library');
  const readArtwork=useApiRefresh();
  const artwork=readArtwork(()=>fetchJson('/artwork',true).data) || vm.artwork;
  const [draft,setDraft]=useState(query);
  const [history,setHistory]=useState<string[]>(()=>readSearchHistory(source));
  const [exactWord,setExactWord]=useState(()=>{
    try { return window.localStorage.getItem(SEARCH_MATCH_MODE_KEY)==='exact'; } catch { return false; }
  });
  const [appleResult,setAppleResult]=useState<AppleSearchResult|null>(null),[appleBusy,setAppleBusy]=useState(false),[appleError,setAppleError]=useState('');
  const [appleLibrary,setAppleLibrary]=useState<{query:string;rows:SearchLibraryTrack[]}>({query:'',rows:[]});
  const localLibrary=useMemo(()=>data?Object.entries(data.tracks).map(([id,track])=>({
    ...track,
    id,
    tid:id,
    libraryTrackId:id,
    persistentId:track.persistentId,
    in_library:track.inLibrary===true?1:track.inLibrary===false?0:undefined,
  })):[],[data]);
  const openShortcut=useShortcutMenu();
  useEffect(()=>setDraft(query),[query]);
  useEffect(()=>setHistory(readSearchHistory(source)),[source]);
  useEffect(()=>{
    setDraft('');
    if(query)c.set(()=>({q:''}));
    const frame=requestAnimationFrame(()=>{
      input.current?.focus();
      input.current?.select();
    });
    return()=>cancelAnimationFrame(frame);
  },[]);
  const submitSearch=(value:string)=>{
    const next=value.trim();
    if(next)setHistory(writeSearchHistory(source,next));
    c.set(()=>({q:next}));
  };
  useEffect(()=>{
    if(source!=='apple' || query.trim().length<2){setAppleResult(null);setAppleError('');setAppleBusy(false);return;}
    let active=true;
    setAppleBusy(true);setAppleError('');
    setAppleResult(null);
    const timer=window.setTimeout(()=>{
      const currentLibrary=async()=>{
        const [canonical,native]=await Promise.all([
          getSavedData(`/library/search?q=${encodeURIComponent(query)}&limit=50`).catch(()=>({songs:[]})),
          Promise.resolve(getNativeLibrarySnapshot() || refreshLocalLibrary()).catch(()=>[]),
        ]);
        return verifiedSearchLibraryTracks(query,Array.isArray(canonical?.songs)?canonical.songs:[],Array.isArray(native)?native:[]);
      };
      void currentLibrary().then(rows=>{if(active)setAppleLibrary({query,rows});});
      void searchAppleMusic(query).then(value=>{if(active)setAppleResult(value);}).catch(error=>{if(active)setAppleError(error instanceof Error?error.message:'Chưa tìm được trên Apple Music.');}).finally(()=>{if(active)setAppleBusy(false);});
    },250);
    return()=>{active=false;window.clearTimeout(timer);};
  },[source,query]);
  useEffect(()=>{
    const focus=()=>{
      setDraft('');
      c.set(()=>({q:''}));
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('global-search-focus',focus);
    return()=>window.removeEventListener('global-search-focus',focus);
  },[]);
  const openSongDetail=async(value:any)=>{
    const id=String(value.track_id||value.libraryTrackId||value.id||value.tid||'');
    if(/^TR\d+$/.test(id)){c.go('song',id);return;}
    try {
      const data=await getSavedData(`/library/search?q=${encodeURIComponent(value.title)}&limit=50`);
      const hit=shortcutLocalSongSearchHit(data?.songs||[],searchSongShortcut(value));
      if(hit?.track_id){c.go('song',hit.track_id);return;}
      c.ptoast('Bài này chưa có chi tiết trong thư viện.');
    } catch {c.ptoast('Chưa tải được chi tiết bài hát.');}
  };
  const items=useMemo(()=>data&&query.trim()?buildGlobalSearchItems(query,data,localLibrary,artwork,exactWord,(kind,value)=>{
    if(kind==='Playlist')c.go('playlist',value);
    else if(kind==='Bài hát'){
      void openSongDetail(value);
    } else if(kind==='Nghệ sĩ')c.go('artist',value);
    else c.go('album',albumId(value.artist,value.title));
  }):null,[data,query,vm.nowPlayingLibrary,vm.playlistLibrary,artwork,localLibrary,exactWord,c,openShortcut]);
  const appleItems=useMemo(()=>{
    const verified=appleLibrary.query===query?appleLibrary.rows:[];
    return source==='apple'&&query.trim()&&appleResult?buildAppleSearchItems(query,data,appleResult,exactWord,(kind,value)=>{
    if(kind==='Nghệ sĩ'){
      c.go('artist',value.name);
    } else {
      void openSongDetail(value);
    }
  },verified):null;
  },[source,query,appleResult,data,appleLibrary,exactWord,c,openShortcut]);
  if(source==='library' && error)return <EmptyState note="" title="Chưa tải được dữ liệu tìm kiếm" action={{label:'Thử lại',onTap:retry}} />;
  if(source==='library' && !data)return <div className="playlist-note t3" role="status">Đang tải dữ liệu tìm kiếm…</div>;
  return <>
    <div className="search-page-row">
      <div className="search-source-tabs" role="tablist" aria-label="Nguồn tìm kiếm">
        <button type="button" role="tab" aria-label="Thư viện" aria-description="Thư viện" aria-selected={source==='library'} className={source==='library'?'on':''} onClick={()=>c.set(()=>({searchSource:'library'}))}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4v16M8 4v16M12 5l5-1 3 15-5 1z"/></svg>
        </button>
        <button type="button" role="tab" data-source="apple" aria-label="Apple Music" aria-description="Apple Music" aria-selected={source==='apple'} className={source==='apple'?'on':''} onClick={()=>c.set(()=>({searchSource:'apple'}))}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 17V5l10-2v12M10 8l10-2"/><ellipse cx="7" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/></svg>
        </button>
      </div>
      <div className="search search-page-input"><input ref={input} autoFocus aria-label={source==='apple'?'Tìm Apple Music':'Tìm trong thư viện'} placeholder={source==='apple'?'Tìm nghệ sĩ hoặc bài hát trên Apple Music':'Tìm bài hát, nghệ sĩ, album, playlist'} value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==='a'){e.preventDefault();e.stopPropagation();e.currentTarget.select();return;}if(e.key==='Enter'){e.preventDefault();submitSearch(draft);}}} />{draft.trim()&&<button type="button" className="search-clear" aria-label="Xóa tìm kiếm" aria-description="Xóa tìm kiếm" onClick={()=>{setDraft('');c.set(()=>({q:''}));}}>×</button>}</div>
      <button type="button" role="switch" aria-label="Tìm đúng từ" title={exactWord?'Tìm đúng từ: bật':'Tìm đúng từ: tắt — khớp cả một phần từ'} aria-checked={exactWord} className={`search-match-switch${exactWord?' on':''}`} aria-description={exactWord?'Tìm đủ các từ đứng riêng, không cần đúng thứ tự':'Tìm đủ các từ khóa, không cần liền nhau hay đúng thứ tự'} onClick={()=>setExactWord(current=>{
        const next=!current;
        try { window.localStorage.setItem(SEARCH_MATCH_MODE_KEY,next?'exact':'contains'); } catch {}
        return next;
      })}>
        <span className="search-match-word" aria-hidden="true"><span>Sea</span><span className="search-match-word-tail">rch</span></span>
      </button>
    </div>
    {!draft.trim()&&!!history.length&&<div className="search-history" aria-label="Lịch sử tìm kiếm"><div className="search-history-heading"><strong>Lịch sử tìm kiếm</strong><button type="button" onClick={()=>{try{window.localStorage.removeItem(`${SEARCH_HISTORY_KEY}:${source}`);}catch{}setHistory([]);}}>Xóa</button></div><div className="search-history-list">{history.map(item=><button type="button" key={item} onClick={()=>{setDraft(item);submitSearch(item);}}><span aria-hidden="true">⌕</span><span>{item}</span><span aria-hidden="true">›</span></button>)}</div></div>}
    {draft.trim() ? source==='apple' ? appleBusy ? <div className="search-empty t3">Đang tìm trên Apple Music…</div> : appleError ? <EmptyState note="" title={appleError}/> : appleItems ? <GlobalSearchResults items={{Playlist:[],Album:[],...appleItems}}/> : <div className="search-empty t3">Nhập từ khoá để tìm nghệ sĩ hoặc bài hát.</div> : items?<GlobalSearchResults items={items}/>:<div className="search-empty t3">Nhập từ khoá để tìm bài hát, nghệ sĩ, album hoặc playlist.</div> : <div className="search-empty t3">Nhập từ khoá để tìm kiếm.</div>}
  </>;
}

const PLAYLIST_LIST_SORTS = ['Thứ tự gốc','Hạng','Điểm','Recency','Tên','Số bài','Average','Nghe gần đây'] as const;
type PlaylistListSort = typeof PLAYLIST_LIST_SORTS[number];
const pebblePlaylistNameKey = (playlist:Playlist) => `name:${String(playlist.name || '').normalize('NFC').trim().toLocaleLowerCase('vi')}`;
const playlistIsPebble = (playlist:Playlist, favoriteIds?:ReadonlySet<string>|null) => !!favoriteIds && (favoriteIds.has(playlist.id) || favoriteIds.has(pebblePlaylistNameKey(playlist)));
function sortPlaylistCards(rows:Playlist[], sort:PlaylistListSort, source:Playlist[], rankById:Map<string,PlaylistRankRow>, metaById:Map<string,PlaylistMetaRow>, _favoriteIds?:ReadonlySet<string>|null) {
  const originalIndex=(playlist:Playlist)=>source.indexOf(playlist);
  const meta=(playlist:Playlist)=>rankById.get(playlist.id) || metaById.get(playlist.id);
  const score=(playlist:Playlist)=>rankById.get(playlist.id)?.score ?? metaById.get(playlist.id)?.referenceScore ?? 0;
  const recency=(playlist:Playlist)=>meta(playlist)?.recency ?? -1;
  const avg=(playlist:Playlist)=>meta(playlist)?.avg ?? -1;
  const trackCount=(playlist:Playlist)=>meta(playlist)?.trackCount ?? playlist.items.length;
  const last=(playlist:Playlist)=>meta(playlist)?.lastPlayedMs ?? -Infinity;
  const text=(a:string,b:string)=>a.localeCompare(b,'vi',{numeric:true,sensitivity:'base'});
  return [...rows].sort((a,b)=>{
    const delta=sort==='Hạng'
      ? ((rankById.get(a.id)?.rank ?? Infinity)-(rankById.get(b.id)?.rank ?? Infinity)) || score(b)-score(a)
      : sort==='Điểm'
        ? score(b)-score(a)
        : sort==='Recency'
          ? recency(b)-recency(a) || score(b)-score(a)
          : sort==='Tên'
            ? text(a.name,b.name)
            : sort==='Số bài'
              ? trackCount(b)-trackCount(a)
              : sort==='Average'
                ? avg(b)-avg(a)
                : sort==='Nghe gần đây'
                  ? last(b)-last(a)
                  : 0;
    return delta || originalIndex(a)-originalIndex(b);
  });
}

function SnapshotDate({data}:{data:PlaylistSnapshot}) {
  const iphone = /ios|iphone|music library/i.test(data.source || '');
  const label = iphone ? 'Dữ liệu Apple Music trên iPhone' : 'Dữ liệu playlist';
  return <span title={label}><span className="snapshot-source">{label}</span><span className="snapshot-short">{iphone?'iPhone':'Playlist'}</span>{data.exportedAt ? ' · '+new Date(data.exportedAt).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}) : ''}</span>;
}
function hiddenPlaylistDirectoryFolder(folder:string) {
  return /^_new music$/i.test(folder.trim());
}
export function PlaylistsScreen({vm,c}:P) {
  const onlyLoved=c.screen==='lovedPlaylists';
  const {data,error,retry}=useSnapshot();
  const [menu,setMenu]=useState<{playlist:Playlist;anchor?:{x:number;y:number}}|null>(null);
  const [expandedMood,setExpandedMood]=useState<string|null>(null);
  const [expandedDay,setExpandedDay]=useState<number|null>(null);
  const [expandedPlaylist,setExpandedPlaylist]=useState<string|null>(null);
  const [renderedPlaylist,setRenderedPlaylist]=useState<string|null>(null);
  useLayoutEffect(()=>{
    if(!expandedPlaylist)return;
    const item=Array.from(document.querySelectorAll<HTMLElement>('[data-inline-playlist-id]')).find(element=>element.dataset.inlinePlaylistId===expandedPlaylist);
    item?.querySelector<HTMLElement>(':scope > .playlist-inline-trigger')?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[expandedPlaylist]);
  const mode=onlyLoved?null:c.p.playlistMode;
  const moodSchedule=useSyncExternalStore(subscribeMoodSchedule,readMoodSchedule,readMoodSchedule);
  const moodTrackHours=useMoodTrackHours(mode==='mood');
  const [editingMoodBio,setEditingMoodBio]=useState<MoodBiorhythmStats|null>(null);
  const [moodClock,setMoodClock]=useState(()=>currentPlaylistHour());
  useEffect(()=>{
    if(mode!=='mood')return;
    const update=()=>setMoodClock(currentPlaylistHour());
    const timer=window.setInterval(update,30_000);
    return()=>window.clearInterval(timer);
  },[mode]);
  const [tags,setTags]=useState<Record<string,string>>();
  const [tagError,setTagError]=useState(false);
  const needsTags=MAC_APP&&!!mode&&mode!=='mood';
  useEffect(()=>{
    if(!needsTags)return;
    let active=true;
    setTagError(false);
    void loadMacModeTags().then(value=>{if(active)setTags(value);}).catch(()=>{if(active)setTagError(true);});
    return ()=>{active=false;};
  },[needsTags,mode]);
  const folderAlignTimer=useRef<number>();
  const [rankExcludes,setRankExcludes]=useState(()=>readPlaylistRankExcludes());
  const [historyVersion,setHistoryVersion]=useState(0);
  const rankingFormula=useSyncExternalStore(subscribePlaylistRankingFormula,readPlaylistRankingFormula,readPlaylistRankingFormula);
  const [favoriteIds,setFavoriteIds]=useState<Set<string>|null>(null);
  useEffect(()=>{
    let active=true;
    const refresh=()=>setHistoryVersion(version=>version+1);
    window.addEventListener(PLAYLIST_RANK_HISTORY_EVENT,refresh);
    void syncPlaylistRankingSettings().then(()=>{if(active)refresh();});
    const unsubscribeForeground=subscribeAppForeground(()=>{void syncPlaylistRankingSettings();});
    return()=>{active=false;unsubscribeForeground();window.removeEventListener(PLAYLIST_RANK_HISTORY_EVENT,refresh);};
  },[]);
  useEffect(()=>()=>{
    if(folderAlignTimer.current)window.clearTimeout(folderAlignTimer.current);
  },[]);
  useEffect(()=>{
    const sync=(event:Event)=>{if(playlistSettingEventAffects(event,'excludes'))setRankExcludes(readPlaylistRankExcludes());};
    window.addEventListener(PLAYLIST_RANK_EXCLUDES_EVENT,sync);
    window.addEventListener('storage',sync);
    return()=>{window.removeEventListener(PLAYLIST_RANK_EXCLUDES_EVENT,sync);window.removeEventListener('storage',sync);};
  },[]);
  const listSort:PlaylistListSort='Thứ tự gốc';
  const setFolder=(playlistFolder:string)=>c.set(()=>({playlistFolder}));
  const toggleFolder=(name:string,expanded:boolean,toggle:HTMLButtonElement)=>{
    setExpandedPlaylist(null);setRenderedPlaylist(null);
    setFolder(expanded?'Tất cả':name);
    if(expanded||MAC_APP)return;
    if(folderAlignTimer.current)window.clearTimeout(folderAlignTimer.current);
    // Closing the previously open folder can move the newly opened one by
    // hundreds of pixels. Wait for that height transition, then place its
    // heading immediately below the native header so the first rows remain in
    // view instead of jumping above the iPhone viewport.
    folderAlignTimer.current=window.setTimeout(()=>{
      folderAlignTimer.current=undefined;
      const section=toggle.closest<HTMLElement>('.playlist-folder');
      const page=toggle.closest<HTMLElement>('.zaui-page');
      if(!section||!page)return;
      const pageRect=page.getBoundingClientRect();
      const header=document.querySelector<HTMLElement>('.app-header.zaui-header, .app-header');
      const headerInset=Math.max(0,(header?.getBoundingClientRect().bottom ?? pageRect.top)-pageRect.top);
      const top=page.scrollTop+section.getBoundingClientRect().top-pageRect.top-headerInset-4;
      page.scrollTo({top:Math.max(0,top),behavior:'smooth'});
    },240);
  };
  const rankLibrary=vm.nowPlayingLibrary?.length ? vm.nowPlayingLibrary : vm.playlistLibrary;
  const findDayPlaylistTrack=useMemo(()=>playlistLibraryIndex(vm.playlistLibrary||[]),[vm.playlistLibrary]);
  useEffect(()=>{
    if(data)buildPlaylistRankRows(data,rankLibrary,data.playlists.length,rankExcludes,true);
  },[data,rankLibrary,rankExcludes,rankingFormula]);
  const rankRows=useMemo(()=>data?buildPlaylistRankRows(data,rankLibrary,data.playlists.length,rankExcludes,false):[],[data,rankLibrary,rankExcludes,historyVersion,rankingFormula]);
  const rankById=useMemo(()=>new Map(rankRows.map(row=>[row.id,row])),[rankRows]);
  const metaRows=useMemo(()=>data?buildPlaylistMetaRows(data,rankLibrary):[],[data,rankLibrary,rankingFormula]);
  const metaById=useMemo(()=>new Map(metaRows.map(row=>[row.id,row])),[metaRows]);
  useEffect(()=>{
    if(!data)return;
    let active=true;
    const fallback=new Set(data.playlists.filter(playlist=>playlistIsPebble(playlist,null)).map(playlist=>playlist.id));
    setFavoriteIds(fallback);
    loadPlaylistFavoriteIdsInNativeApp().then(ids=>{if(active&&ids)setFavoriteIds(ids);}).catch(()=>{});
    return()=>{active=false;};
  },[data]);
  const setPebbleFavorite=(playlist:Playlist, enabled:boolean)=>{
    setFavoriteIds(current=>{
      const next=new Set(current || data?.playlists.filter(item=>playlistIsPebble(item,null)).map(item=>item.id) || []);
      if(enabled){next.add(playlist.id);next.add(pebblePlaylistNameKey(playlist));}
      else {next.delete(playlist.id);next.delete(pebblePlaylistNameKey(playlist));}
      return next;
    });
  };
  if(error)return <EmptyState note="" title="Chưa tải được playlist" action={{label:'Thử lại',onTap:retry}} />;
  if(!data)return <div className="playlist-note t3" role="status">Đang tải playlist…</div>;
  const visibleFolders = data.folders.filter(label=>!hiddenPlaylistDirectoryFolder(label)&&(MAC_DESKTOP||data.playlists.some(p=>p.folder===label)));
  const chipLabels = ['Tất cả',...visibleFolders];
  const folder = chipLabels.includes(c.p.playlistFolder) ? c.p.playlistFolder : 'Tất cả';
  const rows=sortPlaylistCards(onlyLoved?lovedPlaylists(data,favoriteIds):data.playlists,listSort,data.playlists,rankById,metaById,favoriteIds);
  const directoryRows=rows.filter(playlist=>!hiddenPlaylistDirectoryFolder(playlist.folder));
  const groupNames = visibleFolders.filter(name=>MAC_DESKTOP||directoryRows.some(p=>p.folder===name));
  const now=new Date();
  const isMoodMode=mode==='mood';
  const isDayMode=mode==='day';
  const todayDay=dayPickDay(now);
  const dayModeRows=isDayMode?filterHiddenPlaylistsForDisplay(rows):[];
  const flatRows=mode&&!isMoodMode?filterHiddenPlaylistsForDisplay(rows).filter(p=>matchesPlaylistMode(p,mode,now,tags)):rows;
  const selectMode=(key:PlaylistMode)=>{
    if(key==='mood'||mode==='mood')setExpandedMood(null);
    setExpandedDay(null);
    setExpandedPlaylist(null);setRenderedPlaylist(null);
    c.set(()=>({playlistMode:mode===key?null:key,...(key==='mood'||mode==='mood'?{playlistFolder:'Tất cả'}:{})}));
  };
  const renderInlinePlaylist=(p:Playlist)=>{
    const inlineExpanded=expandedPlaylist===p.id;
    const renderPanel=renderedPlaylist===p.id;
    return <div className="playlist-day-inline-item" key={p.id} data-inline-playlist-id={p.id}>
      <PlaylistTile playlist={p} rank={rankById.get(p.id)} meta={metaById.get(p.id)} pebble={playlistIsPebble(p,favoriteIds)} expanded={inlineExpanded}
        open={()=>c.go('playlist',p.id)}
        onToggleDropdown={()=>{
          if(expandedPlaylist===p.id)setExpandedPlaylist(null);
          else{setRenderedPlaylist(p.id);setExpandedPlaylist(p.id);}
        }}
        menu={anchor=>setMenu({playlist:p,anchor})}/>
      {renderPanel&&<div className={'playlist-day-song-panel'+(inlineExpanded?' is-open':'')} aria-hidden={!inlineExpanded} onTransitionEnd={event=>{if(event.target===event.currentTarget&&!inlineExpanded)setRenderedPlaylist(current=>current===p.id?null:current);}}><div className="playlist-day-song-panel-inner"><div className="card playlist-song-list playlist-day-song-list" role="region" aria-label={`Bài hát trong ${p.name}`}>
        {(()=>{
          const playlistRows=p.items.flatMap((id,index)=>data.tracks[id]&&!isArchivedSong(data.tracks[id])?[{id,index,track:data.tracks[id]}]:[]);
          const inclusionCounts=playlistMetadataInclusionCounts(data,playlistRows.map(row=>row.track),p.id);
          const playlistKeys=new Set(p.items.map(persistentIdKey));
          const excludedPersistentIds=dislikedPersistentIds(rankLibrary||[]).filter(id=>playlistKeys.has(persistentIdKey(id)));
          const excludedKeys=new Set(excludedPersistentIds.map(persistentIdKey));
          const nativeSnapshotMembership=!!data.source?.toLocaleLowerCase().includes('media library');
          return playlistRows.map((row,rowIndex)=>{
            const owned=findDayPlaylistTrack(row.track);
            const inLibrary=playlistTrackLibraryState(row.track,undefined,owned,!!vm.playlistLibrary,nativeSnapshotMembership);
            const queueIndex=playlistRows.slice(0,rowIndex).filter(item=>!excludedKeys.has(persistentIdKey(item.track.persistentId))).length;
            return <PlaylistSong key={`${row.id}:${row.index}`} playlistId={p.id} playlistName={p.name} playlistSize={playlistRows.length} track={row.track} folder={p.folder} index={queueIndex} sourceIndex={row.index} excludedPersistentIds={excludedPersistentIds} includedPlaylistCount={inclusionCounts[rowIndex]||0} owned={owned} libraryReady={!!vm.playlistLibrary} inLibrary={inLibrary} artwork={vm.playlistArtwork||{}} trackSort={(c.p.playlistTrackSort||'default') as PlaylistTrackSort} c={c}/>;
          });
        })()}
      </div></div></div>}
    </div>;
  };
  return <>
    <div className="playlist-toolbar">
      <div className="playlist-note t3"><SnapshotDate data={data} /></div>
      {!onlyLoved&&<div className="playlist-mode-filters" role="group" aria-label="Lọc playlist theo chế độ và mood">
        <div className="playlist-mode-segments"><button type="button" aria-pressed={!mode} onClick={()=>{setExpandedMood(null);setExpandedPlaylist(null);setRenderedPlaylist(null);c.set(()=>({playlistMode:null,playlistFolder:'Tất cả'}));}}>All</button>{(Object.keys(playlistModes) as PlaylistMode[]).map(key=>
          <button key={key} type="button" aria-pressed={mode===key} onClick={()=>selectMode(key)}>{playlistModes[key]}</button>
        )}</div>
        <PlaylistCreateActions/>
      </div>}
    </div>
    {needsTags&&!tags&&!tagError?<div className="playlist-note t3" role="status">Đang đọc mô tả playlist…</div>
    :needsTags&&tagError&&!flatRows.length?<div className="playlist-note t3" role="status">Không đọc được mô tả playlist từ Music.</div>
    :mode&&!isMoodMode&&!isDayMode&&!flatRows.length?<div className="playlist-note t3" role="status">Không có playlist phù hợp với {playlistModes[mode]}.</div>
    :isMoodMode?<div className="playlist-folder-grid playlist-mood-grid">{buildMoodTimeline(moodSchedule).filter(({start,end})=>!(end<=8||start>=22)).map(({start:rawStart,end:rawEnd,mood:number})=>{
      const start=Math.max(8,rawStart),end=Math.min(22,rawEnd);
      const group=directoryRows.filter(playlist=>number==='10'?playlist.name.includes('10'):playlistMatchesMood(playlist,number)),rowKey=`${number}-${start}`,expanded=expandedMood===rowKey;
      const current=moodClock>=start&&moodClock<end;
      const moodTrackIds=new Set<string>();
      if(moodTrackHours&&data){
        for(const pl of group){
          for(const itemId of pl.items){
            const tr=data.tracks[itemId];
            const owned=tr?findDayPlaylistTrack(tr):undefined;
            if(owned?.id)moodTrackIds.add(String(owned.id));
          }
        }
      }
      const bioStats=moodTrackHours?computeMoodBiorhythm(number,moodTrackIds,moodTrackHours,moodSchedule):null;
      const driftTone=bioStats?.driftPct==null?'':bioStats.driftPct>=75?' is-high':bioStats.driftPct>=45?' is-mid':' is-low';
      return <section key={rowKey} data-playlist-mood={number} data-mood-start={start} data-mood-end={end} className={'playlist-folder playlist-mood-folder'+(expanded?' expanded':'')+(current?' is-current-mood':'')}>
        <div className="playlist-mood-row-wrap" style={{height:(end-start)*52}}>
        <button type="button" className="playlist-folder-toggle" style={{height:(end-start)*52}} aria-expanded={expanded} aria-current={current?'time':undefined} onClick={()=>setExpandedMood(value=>value===rowKey?null:rowKey)}>
          <span className="playlist-mood-hour-list" aria-label={`${start}:00 đến ${end}:00`}>{Array.from({length:end-start},(_,offset)=>{
            const hour=start+offset;
            return <span key={hour} className={'playlist-mood-hour'+(hour===moodClock?' is-current-hour':'')}>{hour}:00</span>;
          })}</span>
          <span className={'playlist-mood-link'+(end-start>=2?' is-multi-hour':'')+(end-start===1?' is-single-hour':'')} aria-hidden="true">{end-start===1?'—':'›'}</span>
          <span className="playlist-folder-name playlist-mood-title">{PLAYLIST_MOOD_LABELS[number]}</span>
        </button>
        {bioStats&&<button
          type="button"
          className={`playlist-mood-drift-btn num${driftTone}`}
          aria-label={`Độ lệch Mood ${PLAYLIST_MOOD_LABELS[number]}: ${bioStats.driftPct==null?'chưa đủ dữ liệu':`${bioStats.driftPct}%`}. Chạm để đổi giờ`}
          title={bioStats.driftPct==null?'Chạm để đổi giờ Mood':`Lệch ${bioStats.driftPct}% · Cao điểm ${bioStats.peakStart}–${bioStats.peakEnd}h (${bioStats.peakPct}%)`}
          onClick={e=>{e.stopPropagation();setEditingMoodBio(bioStats);}}
        >{bioStats.driftPct==null?'Đổi giờ':`lệch ${bioStats.driftPct}%`}</button>}
        <button type="button" className="playlist-mood-meta-btn" aria-expanded={expanded} aria-label={`${expanded?'Thu gọn':'Mở rộng'} ${PLAYLIST_MOOD_LABELS[number]}`} onClick={()=>setExpandedMood(value=>value===rowKey?null:rowKey)}>
          <span className="playlist-folder-meta"><span className="num">{group.length}</span><svg className="playlist-folder-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={expanded?'M6 15l6-6 6 6':'M6 9l6 6 6-6'}/></svg></span>
        </button>
        </div>
        <div className={'playlist-folder-content'+(expanded?' is-open':'')} aria-hidden={!expanded}><div className="playlist-folder-content-inner"><div className="playlist-rule-groups">
          {(['Collections','Playlists','Bands'] as PlaylistRuleGroup[]).map(ruleGroup=>{
            const grouped=group.filter(playlist=>playlistRuleGroup(playlist.name)===ruleGroup);
            if(!grouped.length)return null;
            return <section className="playlist-rule-group" key={ruleGroup}>
              <div className="playlist-rule-group-title">{ruleGroup}</div>
              <div className="playlist-grid">{grouped.map(p=>renderInlinePlaylist(p))}</div>
            </section>;
          })}
        </div></div></div>
      </section>;
    })}</div>
    :isDayMode?<div className="playlist-folder-grid playlist-day-grid">{Array.from({length:7},(_,index)=>(index+1)%7).map(day=>{
      const label=day===0?'BEST DAY':DAY_PICK_TAGS[day];
      const group=dayModeRows.filter(playlist=>{
        const description=tags&&playlist.id?tags[playlist.id.toUpperCase()]||'':playlist.description||'';
        return matchesDayPickForDay({...playlist,description},day);
      });
      const expanded=expandedDay===day;
      const weekday=day===0?'CN':`T${day+1}`;
      const groups:PlaylistRuleGroup[]=['Collections','Playlists','Bands'];
      return <section key={day} className={'playlist-folder playlist-day-folder'+(expanded?' expanded':'')+(todayDay===day?' is-current-day':'')} data-playlist-day={day}>
        <button type="button" className="playlist-folder-toggle" aria-expanded={expanded} onClick={()=>setExpandedDay(current=>current===day?null:day)}>
          <span className="playlist-day-weekday" aria-label={day===0?'Chủ nhật':`Thứ ${day+1}`}>{weekday}</span>
          <span className="playlist-folder-name playlist-day-title"><span>{label}</span></span>
          <span className="playlist-folder-meta"><span className="num">{group.length}</span><svg className="playlist-folder-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={expanded?'M6 15l6-6 6 6':'M6 9l6 6 6-6'}/></svg></span>
        </button>
        <div className={'playlist-folder-content'+(expanded?' is-open':'')} aria-hidden={!expanded}><div className="playlist-folder-content-inner"><div className="playlist-rule-groups playlist-day-results">{groups.map(ruleGroup=>{
          const grouped=group.filter(playlist=>playlistRuleGroup(playlist.name)===ruleGroup);
          if(!grouped.length)return null;
          return <section className="playlist-rule-group" key={ruleGroup}><div className="playlist-rule-group-title">{ruleGroup}</div><div className="playlist-grid">{grouped.map(p=>{
            return renderInlinePlaylist(p);
          })}</div></section>;
        })}</div></div></div>
      </section>;
    })}</div>
    :onlyLoved||mode?<div className={mode?'playlist-rule-group playlist-mode-results':''}><div className="playlist-grid">{flatRows.map(p=>renderInlinePlaylist(p))}</div></div>:<div className="playlist-folder-grid">
      {groupNames.map(name=>{
        const group=directoryRows.filter(p=>p.folder===name),expanded=folder===name;
        return <section key={name} data-playlist-folder={name} className={'playlist-folder'+(expanded?' expanded':'')}>
          <button type="button" className="playlist-folder-toggle" aria-expanded={expanded} onClick={event=>toggleFolder(name,expanded,event.currentTarget)}>
            <span className="playlist-folder-name"><svg className="playlist-folder-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5h6l2 2h10v9H3z"/></svg><span>{name}</span></span>
            <span className="playlist-folder-meta"><span className="num">{group.length}</span><svg className="playlist-folder-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={expanded?'M6 15l6-6 6 6':'M6 9l6 6 6-6'}/></svg></span>
          </button>
          <div className={'playlist-folder-content'+(expanded?' is-open':'')} aria-hidden={!expanded}>
          <div className="playlist-folder-content-inner"><div className="playlist-rule-groups">
            {(['Collections','Playlists','Bands','Archive'] as PlaylistRuleGroup[]).map(ruleGroup=>{
              const grouped=group.filter(playlist=>playlistRuleGroup(playlist.name)===ruleGroup);
              if(!grouped.length)return null;
              return <section className="playlist-rule-group" key={ruleGroup}>
                <div className="playlist-rule-group-title">{ruleGroup}</div>
                <div className="playlist-grid">{grouped.map(p=>renderInlinePlaylist(p))}</div>
              </section>;
            })}
          </div></div></div>
        </section>;
      })}
    </div>}
    {!(onlyLoved?rows:directoryRows).length&&<EmptyState note="" title="Không có playlist phù hợp" />}
    {editingMoodBio&&<MoodBiorhythmSheet stats={editingMoodBio} schedule={moodSchedule} onClose={()=>setEditingMoodBio(null)}/>}
    {menu&&<PlaylistMenu library={vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary} playlist={menu.playlist} anchor={menu.anchor} artwork={vm.playlistArtwork || {}} excludedIds={dislikedPersistentIds(vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary || []).filter(id=>new Set(menu.playlist.items.map(persistentIdKey)).has(persistentIdKey(id)))} pebble={playlistIsPebble(menu.playlist,favoriteIds)} c={c} close={()=>setMenu(null)} onPebbleChange={enabled=>setPebbleFavorite(menu.playlist,enabled)} onExclude={()=>{setRankExcludes(addPlaylistRankExclude(menu.playlist));c.ptoast('Đã exclude playlist khỏi ranking.');setMenu(null);}}/>}
  </>;
}
function PlaylistTile({playlist,rank,meta,pebble,open,onToggleDropdown,menu,expanded}:{playlist:Playlist;rank?:PlaylistRankRow;meta?:PlaylistMetaRow;pebble:boolean;open:()=>void;onToggleDropdown?:()=>void;menu:(anchor?:{x:number;y:number})=>void;expanded?:boolean}) {
  useSyncExternalStore(subscribePlaylistCovers,playlistCoverSnapshot,playlistCoverSnapshot);
  const folderDrag=usePlaylistFolderDrag(playlist);
  const listPreference=useListDisplayPreference('playlist');
  const gesture=useRef<ReturnType<typeof longPress>>();
  const pointerAnchor=useRef<{x:number;y:number}>();
  const latest=useRef(menu); latest.current=menu;
  if(!gesture.current)gesture.current=longPress(()=>latest.current(MAC_APP?pointerAnchor.current:undefined));
  useEffect(()=>()=>gesture.current?.cancel(),[]);
  const displayMeta = rank || meta;
  const title=displayMeta ? `${playlist.path} / ${playlist.name}
${displayMeta.explanation}` : playlist.path+' / '+playlist.name;
  const folderMetadata=['Số bài','Level ranking','Điểm ranking','Điểm tham khảo','Lần nghe cuối']
    .flatMap(label=>displayMeta?.metadata.filter(item=>item.title===label) || []);
  const generatedCover=fixedPlaylistCover(playlist);
  return <button className={'playlist-tile overview-playlist-tile list-display-playlist folder-playlist-tile has-folder-artwork'+(rank?' has-rank':'')+(pebble?' pebble-favorite':'')+(expanded!==undefined?' playlist-day-inline-playlist':'')+(expanded?' is-expanded':'')} style={{...playlistTileToneStyle(playlist.id),...listDisplayStyle(listPreference)}} aria-expanded={expanded} aria-description={title}
    onDragStart={e=>e.preventDefault()} onLostPointerCapture={()=>folderDrag.cancel()}
    aria-haspopup={expanded===undefined?'dialog':undefined}
    aria-label={rank?`${playlist.name}. Hạng All time ${rank.rank}${rank.change?rank.change>0?`; tăng ${rank.change} bậc so với hạng trước đó #${rank.bestRank}${rank.comparison?' '+rank.comparison:''}`:`; giảm ${Math.abs(rank.change)} bậc so với hạng trước đó #${rank.bestRank}${rank.comparison?' '+rank.comparison:''}`:''}. ${rank.explanation}`:playlist.name}
    onPointerDown={e=>{folderDrag.down(e);pointerAnchor.current={x:e.clientX,y:e.clientY};if(MAC_DESKTOP||!e.isPrimary||e.button!==0){gesture.current!.cancel();return;}gesture.current!.start(e.clientX,e.clientY);}}
    onPointerMove={e=>{folderDrag.move(e);gesture.current!.move(e.clientX,e.clientY);}}
    onPointerUp={e=>{folderDrag.up(e);gesture.current!.end();}}
    onPointerCancel={()=>{folderDrag.cancel();gesture.current!.cancel();}}
    onPointerLeave={()=>gesture.current!.cancel()}
    onClickCapture={e=>{if(folderDrag.consume()||gesture.current!.consumeClick()){e.preventDefault();e.stopPropagation();}}}
    onContextMenu={e=>{e.preventDefault();e.stopPropagation();gesture.current!.blockClick();menu(MAC_APP?{x:e.clientX,y:e.clientY}:undefined);}}
    onKeyDown={e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();menu();}}}
    onClick={open}>
    <span className="folder-playlist-artwork-wrap" role={onToggleDropdown?'button':undefined} aria-label={onToggleDropdown?`${expanded?'Thu gọn':'Mở rộng'} danh sách bài hát ${playlist.name}`:undefined} aria-hidden={onToggleDropdown?undefined:true} onClick={onToggleDropdown?e=>{e.stopPropagation();onToggleDropdown();}:undefined}>
      {generatedCover?<img className="folder-playlist-artwork" src={generatedCover} alt="" loading="lazy" decoding="async"/>:<span className="folder-playlist-artwork folder-playlist-artwork-placeholder"/>}
      {rank&&<PlaylistRankBadge rank={rank}/>} 
    </span>
    <PlaylistName className="playlist-tile-name" playlistId={playlist.id} name={playlist.name} average={rank?.avg ?? meta?.avg} showModeMarks={false}/>
    {displayMeta ? <div className="playlist-rank-meta">
      <MusicMetadata items={folderMetadata} afterTrackCount={<PlaylistModeMarks playlistId={playlist.id} name={playlist.name} className="metadata-mode-marks"/>}/>
    </div> : <span className="playlist-tile-count t3">{playlist.items.length} bài<PlaylistModeMarks playlistId={playlist.id} name={playlist.name} className="metadata-mode-marks"/></span>}
  </button>;
}
function PlaylistMenu({playlist,library,anchor,artwork,excludedIds,c,close:onDismiss,onPebbleChange}:{playlist:Playlist;library?:any[];anchor?:{x:number;y:number};artwork:Record<string,string>;excludedIds:string[];pebble:boolean;c:Ctx;close:()=>void;onPebbleChange:(enabled:boolean)=>void;onExclude:()=>void}) {
  const showTopPlaylist=usePlaylistTopMenu(playlist.id,library);
  useSyncExternalStore(subscribePlaylistCovers,playlistCoverSnapshot,playlistCoverSnapshot);
  const portalTarget=usePanePortalTarget();
  const {close,exit,motionProps}=useSheetMotion(onDismiss);
  const swipeDismiss=useSheetSwipeDismiss(close);
  const panel=useRef<HTMLDivElement>(null);
  const [menuPosition,setMenuPosition]=useState(anchor || null);
  const ignoreClicksUntil=useRef(0);
  const actionIntent=useRef(false);
  const [busy,setBusy]=useState('');
  const [rankExcluded,setRankExcluded]=useState(()=>isPlaylistRankExcluded(playlist));
  const [favorite,setFavorite]=useState(()=>isPlaylistFavorite(playlist));
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const overflow=document.body.style.overflow;document.body.style.overflow='hidden';
    const unlockSelection=lockTextSelection();
    ignoreClicksUntil.current=Date.now()+650;
    panel.current?.focus({preventScroll:true});
    return()=>{unlockSelection();document.body.style.overflow=overflow;if(previous?.isConnected)previous.focus({preventScroll:true});};
  },[]);
  useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
  useEffect(()=>{
    if(!anchor||!panel.current)return;
    const place=()=>{
      const rect=panel.current!.getBoundingClientRect(),gap=8;
      setMenuPosition({x:Math.max(gap,Math.min(anchor.x,window.innerWidth-rect.width-gap)),y:Math.max(gap,Math.min(anchor.y,window.innerHeight-rect.height-gap))});
    };
    place();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(place);
    observer?.observe(panel.current);window.addEventListener('resize',place);
    return()=>{observer?.disconnect();window.removeEventListener('resize',place);};
  },[anchor?.x,anchor?.y]);
  async function run(kind:'music'|'play'|'shuffle'|'next'|'after'|'last',presentation:PlayPresentation='normal',minutes?:number,oldestFirst=false,oneSongPerArtist=false) {
    const intended=actionIntent.current;actionIntent.current=false;
    if(!intended || Date.now()<ignoreClicksUntil.current)return;
    if(busy)return;
    setBusy(kind);
    try {
      let ok=false;
      let usedSmart=false;
      if(kind==='music'){
        ok=await openPlaylistInMusicNativeApp(playlist.id);
      }else if(oneSongPerArtist&&kind==='shuffle'&&!oldestFirst){
        ok=await playPlaylistOneSongPerArtistInNativeApp(playlist.id,excludedIds,minutes);
      }else if(kind==='shuffle'&&!oldestFirst){
        const smartRes=await playPlaylistWithShuffleStrategyInNativeApp(playlist.id,excludedIds,library,{minutes});
        if(smartRes.handled){ok=smartRes.ok;usedSmart=smartRes.strategy==='smart';}
        else ok=await playPlaylistInNativeApp(playlist.id,kind,{minutes,oldestFirst},excludedIds);
      }else{
        ok=await playPlaylistInNativeApp(playlist.id,kind,{minutes,oldestFirst},excludedIds);
      }
      if(!ok)throw new Error('Chưa điều khiển được Music trên thiết bị này.');
      c.ptoast(kind==='music'?'Đang mở playlist trong Apple Music.'
        : (oneSongPerArtist&&!oldestFirst)?'Đang phát ngẫu nhiên một bài cho mỗi nghệ sĩ.'
        : oldestFirst?'Đang phát các bài lâu chưa nghe trước.':kind==='shuffle'?(usedSmart?'Đang phát playlist ở chế độ Smart Shuffle.':'Đang phát playlist ở chế độ xáo trộn.'):kind==='play'?'Đang phát playlist.':kind==='next'?'Đã thêm playlist vào phát tiếp theo.':kind==='after'?'Đã thêm playlist vào Phát sau.':'Đã thêm playlist vào cuối hàng chờ.');
      close();
      if(kind==='play'||kind==='shuffle')await presentCollectionPlayback(c,presentation);
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa thực hiện được.');
    } finally {
      setBusy('');
    }
  }
  async function appendFromHere() {
    if(busy||Date.now()<ignoreClicksUntil.current)return;
    setBusy('last');
    try {c.ptoast(await appendPlaylistToQueue(playlist,excludedIds));close();}
    catch(error){c.ptoast(error instanceof Error?error.message:'Chưa thêm được playlist.');}
    finally{setBusy('');}
  }
  async function generateCover() {
    const intended=actionIntent.current;actionIntent.current=false;
    if(!intended || Date.now()<ignoreClicksUntil.current || busy)return;
    setBusy('cover');
    c.ptoast('Đang tạo cover bằng AI…');
    try {
      await generateAndAssignPlaylistCover(playlist);
      c.ptoast('Đã tạo và gán cover cho playlist.');
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa tạo được cover.');
    } finally {
      setBusy('');
    }
  }
  const actionEvents={
    onPointerDown:(event:PointerEvent)=>{if(event.isPrimary && event.button===0)actionIntent.current=true;},
    onKeyDown:(event:KeyboardEvent)=>{if(event.key==='Enter'||event.key===' ')actionIntent.current=true;},
  };
  return createPortal(<div {...motionProps} className={`shortcut-backdrop${anchor?' mac-context-shortcut':''}`} onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <div {...(anchor?{}:swipeDismiss)} ref={panel} tabIndex={-1} role="dialog" aria-modal={anchor?undefined:true} aria-label={'Playlist actions: '+playlist.name} className="shortcut-sheet" style={anchor&&menuPosition?{left:menuPosition.x,top:menuPosition.y}:undefined} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();close();}}}>
      <ShortcutSheetNav canBack back={close} close={close}/>
      <button type="button" className="shortcut-heading shortcut-heading-link playlist-menu-heading" onClick={()=>{if(MAC_DESKTOP){close();requestPlaylistManagement({action:'update',playlist});}else exit(()=>{onDismiss();c.go('playlist',playlist.id);});}}>
        <PlaylistMenuCover name={playlist.name} items={playlist.items} artwork={artwork} cover={fixedPlaylistCover(playlist)}/>
        <PlaylistMenuMetadata playlist={playlist}/>
      </button>
      <div className="shortcut-native-group" role="group" aria-label="Điều khiển playlist Apple Music">
        <FromHereActions fullQueueLines oldestFirst={isOldestFirst({kind:'playlist',id:playlist.id,title:playlist.name})} oneSongPerArtist={isOneSongPerArtist({kind:'playlist',id:playlist.id,title:playlist.name})} energySource={{kind:'playlist',playlistId:playlist.id}} label={<PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/>} count={playlist.items.length} disabled={!!busy}
          onShuffle={(mode,minutes,oldestFirst)=>{actionIntent.current=true;void run('shuffle',mode,minutes,oldestFirst,!oldestFirst&&isOneSongPerArtist({kind:'playlist',id:playlist.id,title:playlist.name}));}}
          onArtistShuffle={minutes=>{actionIntent.current=true;void run('shuffle','normal',minutes,false,!isOneSongPerArtist({kind:'playlist',id:playlist.id,title:playlist.name}));}}
          onPlay={(mode,minutes)=>{actionIntent.current=true;void run('play',mode,minutes);}}
          onLast={()=>void appendFromHere()}/>

      </div>
      <div className="shortcut-icon-actions shortcut-playlist-menu-actions" role="group" aria-label="Thao tác playlist">
        <FavoriteAction item={{kind:'playlist',id:playlist.id,title:playlist.name}} favorite={favorite} disabled={!!busy} onError={c.ptoast} onToggle={()=>{const next=togglePlaylistFavorite(playlist);setFavorite(next);if(IOS_APP){void setPlaylistFavoriteInNativeApp(playlist.id,next).then(()=>onPebbleChange(next)).catch(()=>{});}c.ptoast(next?'Đã thêm playlist vào Loved playlist.':'Đã bỏ playlist khỏi Loved playlist.');}}/>
        <button type="button" className="shortcut-icon-action playlist-generate-cover-action" disabled={!!busy} {...actionEvents} aria-label="Tạo cover bằng AI" aria-description="Tạo cover bằng AI" onClick={()=>void generateCover()}><ShortcutIconLabel label={busy==='cover'?'Đang tạo…':'Tạo cover'} kind="generate"/></button>
        <button type="button" className="shortcut-icon-action" disabled={!!busy} {...actionEvents} aria-label="Open in Music" aria-description="Open in Music" onClick={()=>void run('music')}><ShortcutIconLabel label={busy==='music'?'Đang mở…':'Open in Music'} kind="music"/></button>
        <button type="button" className="shortcut-icon-action playlist-hide-action" disabled={!!busy} {...actionEvents} aria-label="Ẩn playlist" aria-description="Ẩn playlist" onClick={()=>{const intended=actionIntent.current;actionIntent.current=false;if(!intended||Date.now()<ignoreClicksUntil.current)return;togglePlaylistHidden(playlist);c.ptoast('Đã ẩn playlist trong Stats.');close();}}><ShortcutIconLabel label="Ẩn playlist" kind="hide"/></button>
        <button type="button" className={`shortcut-icon-action playlist-rank-exclude-action${rankExcluded?' is-active':''}`} disabled={!!busy} {...actionEvents} aria-pressed={rankExcluded} aria-label={rankExcluded?'Đưa lại vào ranking':'Loại khỏi ranking'} aria-description={rankExcluded?'Đưa lại vào ranking':'Loại khỏi ranking'} onClick={()=>{const intended=actionIntent.current;actionIntent.current=false;if(!intended||Date.now()<ignoreClicksUntil.current)return;const next=togglePlaylistRankExclude(playlist);setRankExcluded(next);c.ptoast(next?'Đã loại playlist khỏi ranking.':'Đã đưa playlist lại vào ranking.');}}><ShortcutIconLabel label={rankExcluded?'Đưa lại vào ranking':'Loại khỏi ranking'} kind="rankExclude"/></button>
        <ListeningPlanButton item={{kind:"playlist",id:playlist.id,title:playlist.name,image:fixedPlaylistCover(playlist)}} notify={c.ptoast}/>
        {showTopPlaylist&&<button type="button" className="shortcut-find shortcut-icon-action" disabled={!!busy} {...actionEvents} aria-label="Go to Top playlist" aria-description="Go to Top playlist" onClick={()=>{const intended=actionIntent.current;actionIntent.current=false;if(!intended||Date.now()<ignoreClicksUntil.current)return;exit(()=>{onDismiss();c.go('topPlaylists');});}}><ShortcutIconLabel label="Go to Top playlist" kind="top"/></button>}
        <PlaylistManagementActions playlist={playlist} close={close}/>
      </div>
      <button type="button" className="shortcut-close" onClick={close}>Đóng</button>
    </div>
  </div>,portalTarget);
}

export function WidgetPlaylistActionMenu({playlist,c,close:onDismiss}:{playlist:Playlist;c:Ctx;close:()=>void}) {
  const portalTarget=usePanePortalTarget();
  const {close,exit,motionProps}=useSheetMotion(onDismiss);
  const swipeDismiss=useSheetSwipeDismiss(close);
  const [busy,setBusy]=useState('');
  async function run(kind:'play'|'next'|'after'|'music') {
    if(busy)return;
    setBusy(kind);
    try {
      const ok=kind==='music'
        ? await openPlaylistInMusicNativeApp(playlist.id)
        : await playPlaylistInNativeApp(playlist.id,kind);
      if(!ok)throw new Error('Chưa điều khiển được Music trên thiết bị này.');
      c.ptoast(kind==='play'?'Đang phát playlist.':kind==='next'?'Đã thêm playlist vào phát tiếp theo.':kind==='after'?'Đã thêm playlist vào Phát sau.':'Đang mở playlist trong Apple Music.');
      close();
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa thực hiện được.');
    } finally {
      setBusy('');
    }
  }
  return createPortal(<div {...motionProps} className="shortcut-backdrop" onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <div {...swipeDismiss} role="dialog" aria-modal="true" aria-label={'Playlist actions: '+playlist.name} className="shortcut-sheet">
      <ShortcutSheetNav canBack back={close} close={close}/>
      <button type="button" className="shortcut-heading shortcut-heading-link" onClick={()=>{if(MAC_DESKTOP){close();requestPlaylistManagement({action:'update',playlist});}else exit(()=>{onDismiss();c.go('playlist',playlist.id);});}}><strong><PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/></strong><span className="t3">{playlist.path} · {vn(playlist.items.length)} bài</span></button>
      <button type="button" disabled={!!busy} onClick={()=>void run('play')}>{busy==='play'?'Đang phát…':'Phát playlist'} <span aria-hidden="true">▶</span></button>
      <button type="button" disabled={!!busy} onClick={()=>void run('next')}>{busy==='next'?'Đang thêm…':'Phát tiếp theo'} <span aria-hidden="true">↳</span></button>
      <button type="button" disabled={!!busy} onClick={()=>void run('after')}>{busy==='after'?'Đang thêm…':'Phát sau'} <span aria-hidden="true">⇥</span></button>
      <button type="button" disabled={!!busy} onClick={()=>exit(()=>{onDismiss();c.go('playlist',playlist.id);})}>Mở chi tiết playlist <span aria-hidden="true">›</span></button>
      <button type="button" aria-label="Open in Music" disabled={!!busy} onClick={()=>void run('music')}>{busy==='music'?'Đang mở…':'Open in Music'} <span aria-hidden="true">↗</span></button>
      <button type="button" className="shortcut-close" onClick={close}>Đóng</button>
    </div>
  </div>,portalTarget);
}

export function WidgetPlaylistDeepLink({c}:{c:Ctx}) {
  const go=useRef(c.go);go.current=c.go;
  useEffect(()=>{
    if(!IOS_APP)return;
    let active=true;
    let retryTimer:ReturnType<typeof setTimeout>|undefined;
    const check=async(attempt=0)=>{
      try {
        const id=await consumeWidgetPlaylistSelectionInNativeApp();
        if(!active||!id)return;
        go.current('playlist',id);
      } catch {
        if(active&&attempt<4)retryTimer=setTimeout(()=>void check(attempt+1),300);
      }
    };
    const refresh=()=>void check();
    retryTimer=setTimeout(refresh,350);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return()=>{active=false;clearTimeout(retryTimer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  return null;
}
function relatedPlaylistTileRow(p:Playlist, ranks:PlaylistRankRow[], metadata:PlaylistMetaRow[]):PlaylistRankRow {
  const ranked=ranks.find(row=>row.id===p.id);
  if(ranked)return {...ranked,loved:true};
  const meta=metadata.find(row=>row.id===p.id);
  return {id:p.id,name:p.name,rank:0,metadata:[],v:"",avg:0,score:NaN,referenceScore:0,recency:0,
    trackCount:p.items.length,lastPlayedMs:0,hue:0,explanation:"",...meta,loved:true};
}

// Reuse the playlist detail ranking, cover fallback and exclusion contract for entity pages.
export function EntityRelatedPlaylists({vm,c,artist,album,song,entityTrackCount}:{vm:VM;c:Ctx;artist:string;album?:string;song?:{title:string;persistentId?:string};entityTrackCount?:number}) {
  const {data}=useSnapshot();
  useSyncExternalStore(subscribePlaylistCovers,playlistCoverSnapshot,playlistCoverSnapshot);
  const rankRows=useMemo(()=>data?buildPlaylistRankRows(data,vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary,data.playlists.length,readPlaylistRankExcludes(),false):[],[data,vm.nowPlayingLibrary,vm.playlistLibrary]);
  const entityMetaRows=useMemo(()=>data?buildPlaylistMetaRows(data,vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary):[],[data,vm.nowPlayingLibrary,vm.playlistLibrary]);
  if(!data)return null;
  const key=(value:string|undefined)=>String(value||'').normalize('NFC').trim().toLocaleLowerCase();
  const items=Object.entries(data.tracks).filter(([,track])=>
    song?.persistentId&&persistentIdKey(track.persistentId)===persistentIdKey(song.persistentId) ||
    [track.artist,track.albumArtist].some(value=>key(value)===key(artist)) && (!album || key(track.album)===key(album)) && (!song || key(track.title)===key(song.title))
  ).map(([id])=>id);
  const seed:Playlist={id:'',name:album||artist,folder:'',path:'',items};
  const related=relatedPlaylists(seed,data,p=>!isPlaylistHidden(p),p=>!!fixedPlaylistCover(p),{fillers:MAC_DESKTOP,songsOnly:!MAC_DESKTOP}).slice(0,song?(MAC_DESKTOP?5:6):MAC_DESKTOP?8:9);
  if(!related.length)return null;
  let topLeftBadges:Record<string,{matched:string;denom:string;playlistPct?:string}>|undefined;
  if(!song){
    const itemSet=new Set(items);
    const entityBase=entityTrackCount&&entityTrackCount>0?entityTrackCount:items.length;
    const fmtBadgePct=(value:number)=>`${value.toLocaleString('vi-VN',{maximumFractionDigits:value>=10?0:1})}%`;
    topLeftBadges={};
    for(const p of related){
      const matched=new Set<string>();
      const playlistTotal=new Set<string>();
      for(const id of p.items){
        playlistTotal.add(id);
        if(itemSet.has(id))matched.add(id);
      }
      if(matched.size>0){
        const playlistPct=playlistTotal.size>0?fmtBadgePct((matched.size/playlistTotal.size)*100):undefined;
        const entityDenom=Math.max(entityBase,matched.size);
        topLeftBadges[p.id]={matched:vn(matched.size),denom:vn(entityDenom),playlistPct};
      }
    }
  }
  return <section className={`entity-related-playlists${song?' is-song-related':''}`} aria-label="Playlist liên quan">
    <div className="sec">Playlist liên quan</div>
    <PlaylistRankGrid rows={related.map(p=>relatedPlaylistTileRow(p,rankRows,entityMetaRows))} topLeftBadges={topLeftBadges} c={c} failed={false} snapshot={data} artwork={vm.playlistArtwork||{}} library={vm.playlistLibrary} onExclude={row=>addPlaylistRankExclude(row)}/>
  </section>;
}

export function PlaylistScreen({vm,c}:P) {
  useSyncExternalStore(subscribePlaylistCovers,playlistCoverSnapshot,playlistCoverSnapshot);
  const interfacePreferences=useSyncExternalStore(subscribeInterfacePreferences,readInterfacePreferences,readInterfacePreferences);
  const playlistSections=interfacePreferences.details.playlist;
  const detailStyle=(id:PlaylistDetailSectionId)=>({order:playlistSections.findIndex(section=>section.id===id),display:interfacePreferences.version===3&&playlistSections.find(section=>section.id===id)?.visible===false?'none':undefined});
  const {data,error,retry}=useSnapshot();
  const readView=useApiRefresh();
  const [nativeTracks,setNativeTracks]=useState<Record<string,NativePlaylistTrackSummary>>({});
  const [nativePlaybackStarts,setNativePlaybackStarts]=useState<Record<string,string>>({});
  const [historyOpen,setHistoryOpen]=useState(false);
  const [healthOpen,setHealthOpen]=useState(false);
  const trackSort=(c.p.playlistTrackSort||'default') as PlaylistTrackSort;
  const sectionOverride=interfacePreferences.version===3?interfacePreferences.sectionOverrides['details.playlist.tracks']:undefined;
  const findTrack=useMemo(()=>playlistLibraryIndex(vm.playlistLibrary||[]),[vm.playlistLibrary]);
  const libraryDetails=useMemo(()=>new Map((vm.nowPlayingLibrary||[]).map((track:any)=>[track.id,track])),[vm.nowPlayingLibrary]);
  const playlist=data?.playlists.find(p=>p.id===c.id);
  useEffect(()=>{
    if(!data)return;
    captureSnapshotVersions(data);
    if(playlist)capturePlaylistVersion(playlist,data.tracks);
  },[data,playlist?.id,playlist?.name,playlist?.items.length]);
  const streams=useAlbumStreams('', '',c.ptoast,c.id||'');
  useEffect(()=>{streams.setVisible(trackSort==='streams');},[trackSort,c.id]);
  const streamTrack=(track:PlaylistTrack)=>{const owned=findTrack(track);return {title:owned?.title||track.title,artist:owned?.artist||track.artist||track.albumArtist||'',album:owned?.album||track.album||'',durationSeconds:Number(owned?.duration_s||track.duration)||0,trackId:owned?.id};};
  const relatedRankRows=useMemo(()=>data?buildPlaylistRankRows(data,vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary,data.playlists.length,readPlaylistRankExcludes(),false):[],[data,vm.nowPlayingLibrary,vm.playlistLibrary]);
  const relatedMetaRows=useMemo(()=>data?buildPlaylistMetaRows(data,vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary):[],[data,vm.nowPlayingLibrary,vm.playlistLibrary]);
  const playlistFixedCover=playlist?fixedPlaylistCover(playlist):'';
  useLayoutEffect(()=>{
    if(!playlist||!playlistFixedCover)return;
    prepareDetailAmbientNavigation(pathOf('playlist',playlist.id),playlistFixedCover);
  },[playlist?.id,playlistFixedCover]);
  const nativeSnapshotMembership=!!data?.source?.toLocaleLowerCase().includes('media library');
  const grouped=!!playlist&&isAuditionPlaylist(playlist.name);
  const nativeTrack=(track:PlaylistTrack)=>nativeTracks[nativeTrackKey(track.persistentId)];
  const [mergedEditions,setMergedEditions]=useState<[string,string][]>([]);
  useEffect(()=>{
    if(!MAC_APP&&!IOS_APP)return;
    let active=true;
    const refresh=()=>void loadLocalSettingInNativeApp('merged_playlist_editions_v1').then(value=>{
      if(active&&Array.isArray(value))setMergedEditions(value.filter(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(pid=>typeof pid==='string')));
    }).catch(()=>{});
    refresh();
    window.addEventListener('focus',refresh);
    return ()=>{active=false;window.removeEventListener('focus',refresh);};
  },[playlist?.id]);
  const {mergedSourceIds,rows}=useMemo(()=>{
    const nativeRows=playlist?.items.flatMap((id,index)=>data?.tracks[id]&&!isArchivedSong(data.tracks[id])?[{id,index,track:data.tracks[id]}]:[]) || [];
    const memberIds=new Set(nativeRows.map(row=>persistentIdKey(row.track.persistentId)));
    const merged=mergedEditions.filter(([source,target])=>memberIds.has(persistentIdKey(source))&&memberIds.has(persistentIdKey(target))).map(([source])=>source);
    const hidden=new Set(merged.map(persistentIdKey));
    return {mergedSourceIds:merged,rows:nativeRows.filter(row=>!hidden.has(persistentIdKey(row.track.persistentId)))};
  },[playlist?.items,data?.tracks,mergedEditions]);
  const playlistInclusionByOccurrence=useMemo(()=>{
    const counts=playlistMetadataInclusionCounts(data,rows.map(({track})=>track),playlist?.id);
    return new Map(rows.map((row,index)=>[`${row.id}:${row.index}`,counts[index]||0]));
  },[data,playlist?.id,mergedEditions]);
  const historyIds=[...new Set(rows.map(({track})=>findTrack(track)?.id).filter((id):id is string=>!!id))].sort().slice(0,80);
  const missingArtwork = MAC_APP && rows.some(({track}) => {
    const owned = findTrack(track);
    return owned && !vm.playlistArtwork?.[owned.id];
  });
  useEffect(() => {
    if (missingArtwork) void refreshMissingLibraryArtwork();
  }, [playlist?.id, missingArtwork]);
  const historyPath=historyIds.length?`/history/song-ranks?ids=${encodeURIComponent(historyIds.join(','))}&months=60&generation=${encodeURIComponent(vm.currentSongRankGeneration||'unknown')}&lastPlayed=library-v2`:'';
  const rankHistory=readView(()=>historyPath?fetchJson(historyPath).data:null);
  const lastPlayedById=useMemo(()=>new Map<string,number>(
    (rankHistory?.rows||[])
      .filter((row:any)=>Number.isFinite(Number(row.lastPlayedAt)))
      .map((row:any)=>[row.track_id,Number(row.lastPlayedAt)] as [string,number]),
  ),[rankHistory]);
  const rankedLibrary=useMemo(()=>{
    const library=(vm.playlistLibrary||[]).map(row=>({...row}));
    if(rankHistory){
      const songs=Object.entries(vm.currentSongRanks||{}).map(([track_id,rank])=>({track_id,rank}));
      applyArtworkRanks({playlistLibrary:library},songs,[],rankHistory);
    }
    return new Map(library.map(row=>[row.id,row]));
  },[vm.playlistLibrary,vm.currentSongRanks,rankHistory]);
  const playlistExcludedPersistentIds=[...new Set([...mergedSourceIds,...rows.flatMap(({track})=>{
    const matched=findTrack(track),owned=matched?rankedLibrary.get(matched.id)||matched:undefined,native=nativeTrack(track);
    return (isDislikedSong(track)||nativeDislikeState(native,owned))&&track.persistentId?[track.persistentId]:[];
  })])];
  const playlistExcludedKeys=new Set(playlistExcludedPersistentIds.map(persistentIdKey));
  const playlistPlayableSize=rows.filter(({track})=>!playlistExcludedKeys.has(persistentIdKey(track.persistentId))).length;
  const sortedRows=useMemo(()=>{
    if(trackSort==='default')return rows;
    if(trackSort==='streams')return [...rows].sort((a,b)=>streams.count(streamTrack(b.track))-streams.count(streamTrack(a.track))||a.index-b.index);
    const details=rows.map(row=>{
      const match=findTrack(row.track),owned=match?rankedLibrary.get(match.id):undefined,native=nativeTrack(row.track);
      const playedValues=[native?.lastPlayed,nativePlaybackStarts[nativeTrackKey(row.track.persistentId)],owned?.last_played,lastPlayedById.get(owned?.id || '')];
      const playedAt=playedValues.map(value=>typeof value==='number'?value:playlistLastPlayedSeconds(value)).filter(Number.isFinite).sort((a,b)=>b-a)[0]||0;
      const libraryTrack=owned?libraryDetails.get(owned.id):undefined;
      const artistTrack={...row.track,...owned,...libraryTrack,year:libraryTrack?.year||owned?.year||row.track.year,albumYear:libraryTrack?.year||owned?.year||row.track.year};
      const matched=findTrack(row.track);
      const songRank=vm.currentSongRanks?.[matched?.id||'']||owned?.allTimeRank;
      return {row,owned,native,playedAt,library:playlistTrackLibraryState(row.track,native,owned,!!vm.playlistLibrary,nativeSnapshotMembership)??false,artistTrack,topSongRank:Number.isInteger(songRank)&&songRank>=1?songRank:undefined};
    });
    const artistGroups=new Map<string,typeof details>();
    for(const detail of details){
      const artist=String(detail.artistTrack.albumArtist||detail.artistTrack.album_artist||detail.artistTrack.artist||'');
      artistGroups.set(artist,[...(artistGroups.get(artist)||[]),detail]);
    }
    const artistOrder=new Map<number,number>();
    for(const group of artistGroups.values()){
      sortArtistSongs(group.map(({row,artistTrack})=>({...artistTrack,id:String(row.index),tid:String(row.index),playlistIndex:row.index})))
        .forEach((track:any,index:number)=>artistOrder.set(Number(track.playlistIndex),index));
    }
    const text=(value:unknown)=>String(value||'').trim();
    return details.sort((a,b)=>{
      let order=0;
      if(trackSort==='title')order=text(a.row.track.title).localeCompare(text(b.row.track.title),'vi',{sensitivity:'base'});
      if(trackSort==='topSong')order=(a.topSongRank??Number.MAX_SAFE_INTEGER)-(b.topSongRank??Number.MAX_SAFE_INTEGER);
      if(trackSort==='artist')order=text(a.artistTrack.albumArtist||a.artistTrack.album_artist||a.artistTrack.artist).localeCompare(text(b.artistTrack.albumArtist||b.artistTrack.album_artist||b.artistTrack.artist),'vi',{sensitivity:'base'})
        || (artistOrder.get(a.row.index)??a.row.index)-(artistOrder.get(b.row.index)??b.row.index);
      if(trackSort==='album')order=text(a.row.track.album||a.owned?.album).localeCompare(text(b.row.track.album||b.owned?.album),'vi',{sensitivity:'base'});
      if(trackSort==='year')order=Number(a.owned?.year||a.row.track.year||0)-Number(b.owned?.year||b.row.track.year||0);
      if(trackSort==='lastPlayed')order=(a.playedAt||Number.MAX_SAFE_INTEGER)-(b.playedAt||Number.MAX_SAFE_INTEGER);
      if(trackSort==='plays')order=Number(b.owned?.allPlays||0)-Number(a.owned?.allPlays||0);
      if(trackSort==='library')order=Number(b.library)-Number(a.library);
      return order||a.row.index-b.row.index;
    }).map(item=>item.row);
  },[streams.values,trackSort,rows,findTrack,rankedLibrary,libraryDetails,nativeTracks,nativePlaybackStarts,lastPlayedById,vm.currentSongRanks,nativeSnapshotMembership]);
  const groups=groupPlaylistAuditions(sortedRows,({track})=>({added:playlistTrackLibraryState(track,nativeTrack(track),findTrack(track),!!vm.playlistLibrary,nativeSnapshotMembership)??false,auditionState:nativeTrack(track)?.auditionState}));
  const sectionSortedRows=trackSort!=='streams'&&sectionOverride?.sort==='title'?[...sortedRows].sort((a,b)=>a.track.title.localeCompare(b.track.title,'vi',{sensitivity:'base'})):sortedRows;
  const visibleRows=grouped&&trackSort!=='streams'?Object.values(groups).flat():sectionSortedRows;
  const playlistRowOrder=visibleRows.map(({id,index})=>`${id}:${index}`).join('\u001e');
  const {containerRef:playlistRowsRef,capture:captureSortPositions}=useSortReorderAnimation(playlistRowOrder);
  useEffect(()=>{
    let active=true,pending=false;
    let lastReadAt=0;
    let settledTimer:ReturnType<typeof setTimeout>|undefined;
    let lastTracksJSON="";
    const refresh=()=>{
      if(!active||(!IOS_APP&&!MAC_APP)||!playlist?.id||document.hidden||pending)return;
      // Collapse focus/playback bursts into one trailing read instead of
      // repeatedly serializing the same native playlist during navigation.
      if(Date.now()-lastReadAt<1000){
        clearTimeout(settledTimer);
        settledTimer=setTimeout(refresh,1000-(Date.now()-lastReadAt));
        return;
      }
      pending=true;lastReadAt=Date.now();
      playerDiagnostic('playlist-read-start',{id:playlist.id,count:playlist.items.length});
      loadNativePlaylistTracksInNativeApp(playlist.id).then(value=>{
        playerDiagnostic('playlist-read-end',{id:playlist.id,count:value.length,ms:Date.now()-lastReadAt,active});
        if(!active)return;
        const next=Object.fromEntries(value.filter(row=>row.persistentID).map(row=>[nativeTrackKey(row.persistentID),row]));
        const serialized=JSON.stringify(next);
        if(serialized!==lastTracksJSON){lastTracksJSON=serialized;setNativeTracks(next);}
      }).catch(()=>{}).finally(()=>{pending=false;});
    };
    const handlePlayback=(event:Event)=>{
      const detail=(event as CustomEvent<{action?:string;persistentId?:string;playedAt?:string}>).detail || {};
      const key=nativeTrackKey(detail.persistentId);
      if(detail.action==='completed' && key && detail.playedAt) setNativePlaybackStarts(previous=>({...previous,[key]:detail.playedAt!}));
      clearTimeout(settledTimer);
      settledTimer=setTimeout(refresh,250);
    };
    playerDiagnostic('playlist-open',{id:playlist?.id,name:playlist?.name,count:playlist?.items.length});
    // The screen already has the cached, same-device membership. Do not force
    // a fresh multi-megabyte /playlist-snapshot read on every navigation;
    // the per-playlist /tracks request below is the small live read needed for
    // playback dates and current native metadata. Full roster refreshes remain
    // reserved for library-change/explicit-sync paths.
    setNativeTracks({});
    setNativePlaybackStarts(loadPreviewNativePlaybackStarts());
    refresh();
    const timer=IOS_APP||MAC_APP?window.setInterval(refresh,30000):undefined;
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener(NATIVE_PLAYBACK_CHANGED_EVENT,handlePlayback);
    return()=>{active=false;clearTimeout(settledTimer);window.clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);window.removeEventListener(NATIVE_PLAYBACK_CHANGED_EVENT,handlePlayback);};
  },[playlist?.id,grouped]);
  if(error)return <EmptyState note="" title="Chưa tải được playlist" action={{label:'Thử lại',onTap:retry}} />;
  if(!data)return <div className="playlist-note t3" role="status">Đang tải playlist…</div>;
  if(!playlist)return <EmptyState note="" title="Không tìm thấy playlist trong dữ liệu hiện tại" />;
  const renderSong=({id,index,track}:typeof rows[number])=>{
    const native=nativeTrack(track);
    const indexed=findTrack(track);
    const inLibrary=playlistTrackLibraryState(track,native,indexed,!!vm.playlistLibrary,nativeSnapshotMembership);
    const matched=inLibrary===false?undefined:indexed;
    const ranked=matched?rankedLibrary.get(matched.id)||matched:undefined;
    const coverArtist=ranked?.album_artist || track.albumArtist || track.artist || '';
    const coverAlbum=ranked?.album || track.album || '';
    const cover=ranked && (vm.playlistArtwork?.[ranked.id] || vm.artwork?.albums?.[`${coverArtist}\u001f${canonicalAlbum(coverArtist,coverAlbum)}`]);
    const owned=ranked?{...ranked,img:cover || ranked.img,disliked:nativeDislikeState(native,ranked)}:ranked;
    const playedAt=[native?.lastPlayed,nativePlaybackStarts[nativeTrackKey(track.persistentId)],track.lastPlayed].map(playlistLastPlayedSeconds).filter(Number.isFinite).sort((a,b)=>b-a)[0];
    const queueIndex=rows.filter(row=>row.index<index&&!playlistExcludedKeys.has(persistentIdKey(row.track.persistentId))).length;
    const song=<PlaylistSong streamMetric={streams.metric(streamTrack(track))} key={id+':'+index} playlistId={playlist.id} playlistName={playlist.name} playlistSize={playlistPlayableSize} track={track} folder={playlist.folder} index={queueIndex} sourceIndex={index} excludedPersistentIds={playlistExcludedPersistentIds} includedPlaylistCount={playlistInclusionByOccurrence.get(`${id}:${index}`)||0} owned={owned} libraryReady={!!vm.playlistLibrary} inLibrary={inLibrary} artwork={vm.playlistArtwork||{}} nativeLibraryPlayedAt={playedAt} historyLastPlayedAt={owned?lastPlayedById.get(owned.id):undefined} trackSort={trackSort} c={c} />;
    return MAC_DESKTOP?<div key={id+':'+index} data-playlist-order-index={index}>{song}</div>:song;
  };
  const renderGroup=(title:string,items:typeof rows)=><section className="playlist-audition-group" aria-label={title}>
    <h3>{title}<span>{vn(items.length)}</span></h3>
    <div className="playlist-song-list">{items.map(renderSong)}</div>
    {!items.length&&<div className="playlist-audition-empty t3">Không có bài</div>}
  </section>;
  const playlistDuration=rows.reduce((total,{track})=>total+Number(track.duration || findTrack(track)?.duration_s || 0),0);
  const playlistLibraryCount=rows.filter(({track})=>playlistTrackLibraryState(track,nativeTrack(track),findTrack(track),!!vm.playlistLibrary,nativeSnapshotMembership)===true).length;
  const playlistLastPlayed=sharedPlaylistLastPlayed(playlist)/1000;
  const related=relatedPlaylists(playlist,data,p=>!isPlaylistHidden(p),p=>!!fixedPlaylistCover(p),{fillers:MAC_DESKTOP}).slice(0,MAC_DESKTOP?6:9);
  const playlistCoverItems=rows.map(({track})=>findTrack(track)?.id || track.persistentId || '').filter(Boolean);
  const lastfmRefreshTracks=rows.filter(({track})=>!findTrack(track)&&!track.missing).map(({track})=>({artist:track.artist||track.albumArtist||'',title:track.title}));
  const playlistInfo:Array<{k:string;v:string;detail?:string;color?:string;tone?:Tone}>=[
    {k:'Trong thư viện',v:`${vn(playlistLibraryCount)}/${vn(rows.length)}♪`,tone:'gray'},
    {k:'Độ dài playlist',v:playlistDuration>0?fmtH(playlistDuration/3600):'—',tone:playlistDuration>0?collectionDurationTone(playlistDuration):'gray'},
    {k:'Thư mục',v:playlist.path || '—'},
    {k:'Mô tả',v:playlist.description?.trim() || '—'},
    {k:'Cập nhật',v:data.exportedAt?new Date(data.exportedAt).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—'},
    {k:'Last played',v:playlistLastPlayed?`▷${elapsedAgeLabel(playlistLastPlayed)}`:'-',detail:playlistLastPlayed?fmtWhen(playlistLastPlayed):undefined,color:playlistLastPlayed?lastPlayedColor(playlistLastPlayed):undefined,tone:'gray'},
  ];
  const playlistActions=(<div className="playlist-heading-actions">
          <button type="button" className="playlist-streams-button playlist-history-button" aria-label="Lịch sử playlist" title="Lịch sử playlist" aria-pressed={historyOpen} onClick={()=>setHistoryOpen(true)}><svg width="15.4" height="15.4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2"/></svg></button>
          <button type="button" className="playlist-streams-button playlist-health-button" aria-label="Sức khỏe playlist" title="Sức khỏe playlist" aria-pressed={healthOpen} onClick={()=>setHealthOpen(true)}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12h4l2.5-7 5 14 2.5-7H21"/></svg></button>
          <button type="button" className={'playlist-streams-button'+(rows.some(({track})=>streams.count(streamTrack(track))>=0)?' has-streams':'')} aria-label={streams.visible?"Hiện Last played":"Hiện Streams"} aria-pressed={streams.visible} onClick={()=>{if(streams.visible&&trackSort==='streams')c.set(()=>({playlistTrackSort:'default'}));streams.toggle(rows.map(({track})=>streamTrack(track)));}}>{streams.progress||<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 19V11M10 19V5M16 19V8M22 19V2"/></svg>}</button>
          {!!vm.playlistLibrary&&lastfmRefreshTracks.length>0&&<LastfmScrobbleRefreshButton iconOnly notify={c.ptoast} tracks={lastfmRefreshTracks}/>}
          <details className="playlist-sort-menu">
            <summary data-active={trackSort!=='default'} aria-label={`Sắp xếp: ${PLAYLIST_TRACK_SORTS.find(([key])=>key===trackSort)?.[1]}`} aria-description={`Sắp xếp: ${PLAYLIST_TRACK_SORTS.find(([key])=>key===trackSort)?.[1]}`}><ShortcutIconLabel label="Sắp xếp" kind="sort"/>{trackSort!=='default'&&<span className="playlist-sort-current">{PLAYLIST_TRACK_SORTS.find(([key])=>key===trackSort)?.[1]}</span>}</summary>
            <div className="playlist-sort-options" role="menu" aria-label="Sắp xếp bài hát">
              {PLAYLIST_TRACK_SORTS.map(([key,label])=><button type="button" role="menuitemradio" aria-checked={trackSort===key} key={key} onClick={event=>{
                if(key==='streams')void streams.pull(rows.map(({track})=>streamTrack(track)));
                else streams.setVisible(false);
                if(key!==trackSort){
                  captureSortPositions();
                  c.set(()=>({playlistTrackSort:key}));
                }
                event.currentTarget.closest('details')?.removeAttribute('open');
              }}>{label}{trackSort===key&&<span aria-hidden="true">✓</span>}</button>)}
            </div>
          </details>
          </div>);
  return <>
    <div className="interface-detail-layout">
    <div className="playlist-detail-header" style={detailStyle('header')}>
      <PlaylistMenuTarget tapMenu playlist={playlist} c={c} library={vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary} artwork={vm.playlistArtwork||{}}>
        <button type="button" className="playlist-detail-cover-button" aria-label={`Mở menu playlist: ${playlist.name}`}>
          <PlaylistMenuCover className="playlist-detail-cover" name={playlist.name} items={playlistCoverItems} artwork={vm.playlistArtwork||{}} cover={playlistFixedCover}/>
          {relatedRankRows.find(row=>row.id===playlist.id)&&<PlaylistRankBadge rank={relatedRankRows.find(row=>row.id===playlist.id)!}/>}
        </button>
      </PlaylistMenuTarget>
      <div className="playlist-detail-copy">
        <div className="playlist-heading-row">
          <button type="button" className="sec playlist-edit-title" onClick={()=>{if(MAC_DESKTOP)requestPlaylistManagement({action:'update',playlist});}}><PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/></button>
        </div>
        <div className="playlist-detail-subheading">
          {playlist.description?.trim()&&<div className="playlist-detail-description">{playlist.description}</div>}
          {playlistActions}
        </div>
      </div>
    </div>
    <div className="interface-detail-section playlist-detail-tracks" style={detailStyle('tracks')}>
    <div className="sec-row playlist-track-heading"><div className="sec">{rows.length} bài hát</div>{playlistActions}</div>
    <ListSectionScope sectionKey="details.playlist.tracks" songVariant={trackSort==='topSong'?'3':'1'} forceSongVariant={trackSort==='topSong'}>
    <DetailSongScroll>{grouped&&trackSort!=='streams'?(vm.playlistLibrary?<div className="playlist-auditions" ref={playlistRowsRef}>
      {renderGroup('Added',groups.added)}
      <section className="playlist-audition-new" aria-label="New">
        <h2>New<span>{vn(groups.unplayed.length+groups.played.length+groups.skipped.length)}</span></h2>
        {renderGroup('Chưa phát',groups.unplayed)}
        {renderGroup('Đã phát',groups.played)}
        {renderGroup('Skipped',groups.skipped)}
      </section>
    </div>:<div role="status" className="playlist-note t3">Đang kiểm tra thư viện…</div>):<MacPlaylistReorder playlist={playlist.id} ids={playlist.items.map(id=>data.tracks[id]?.persistentId || '')} enabled={MAC_DESKTOP&&trackSort==='default'&&visibleRows.length===playlist.items.length&&playlist.items.length<=500} notify={c.ptoast}><div ref={playlistRowsRef} className="card playlist-song-list">{visibleRows.map(renderSong)}</div></MacPlaylistReorder>}
    {!rows.length&&<EmptyState note="" title="Playlist chưa có bài trong dữ liệu hiện tại" />}
    </DetailSongScroll>
    </ListSectionScope>
    </div>
    <PlaylistOverlapSection playlist={playlist} data={data} rankRows={relatedRankRows} metaRows={relatedMetaRows} findTrack={findTrack} excludeTrack={isArchivedSong} library={vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary} artwork={vm.playlistArtwork||{}} c={c} style={{order:playlistSections.length}}/>
    <div className="interface-detail-section playlist-detail-info-section" style={detailStyle('info')}>
    <div className="card album-info collection-info playlist-info" aria-label="Thông tin playlist">{playlistInfo.map(row=><div className="album-info-row" key={row.k} aria-description={row.detail}>
      <span className="t2">{row.k}</span><span className={`num tone-${row.tone || 'gray'}`} style={row.color?{color:row.color}:undefined}>{row.v}</span>
    </div>)}</div>
    </div>
    {historyOpen&&<PlaylistEvolutionSheet playlist={playlist} snapshot={data} library={vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary||[]} notify={c.ptoast} onClose={()=>setHistoryOpen(false)}/>}
    {healthOpen&&<PlaylistHealthSheet playlist={playlist} c={c} onClose={()=>setHealthOpen(false)} tracks={rows.map(({track,index:sourceIndex})=>{
      const owned=findTrack(track);
      const detail=owned?.id?libraryDetails.get(owned.id):undefined;
      const lpRaw=owned?.last_played??detail?.last_played??track.lastPlayed;
      const lpSec=typeof lpRaw==='number'?(lpRaw>1e12?lpRaw/1000:lpRaw):typeof lpRaw==='string'&&lpRaw?Date.parse(lpRaw)/1000:null;
      const daRaw=owned?.date_added??detail?.date_added??track.dateAdded;
      const daSec=typeof daRaw==='number'?(daRaw>1e12?daRaw/1000:daRaw):typeof daRaw==='string'&&daRaw?Date.parse(daRaw)/1000:null;
      return {
        id:owned?.id,
        persistentId:owned?.applePid||owned?.apple_pid||owned?.persistentId||track.persistentId,
        sourceIndex,
        title:owned?.title||track.title,
        artist:owned?.artist||track.artist||track.albumArtist||'',
        album:owned?.album||track.album,
        durationSeconds:Number(owned?.duration_s||track.duration)||undefined,
        plays:Number(owned?.allPlays??detail?.allPlays??0)||0,
        lastPlayedSec:Number.isFinite(lpSec as number)?(lpSec as number):null,
        dateAddedSec:Number.isFinite(daSec as number)?(daSec as number):null,
        autoStars:Number.isFinite(Number(owned?.auto_stars??owned?.autoStars))?Number(owned?.auto_stars??owned?.autoStars):null,
        rankWeight:Number.isFinite(Number(owned?.rankWeight??owned?.rank_weight))?Number(owned?.rankWeight??owned?.rank_weight):null,
        disliked:owned?.disliked===true||detail?.disliked===true,
        noRating:owned?.noRating===true||owned?.no_rating===true,
      };
    })}/>}
    </div>
  </>;
}
function PlaylistSong({streamMetric,playlistId,playlistName,playlistSize,track,folder,index,sourceIndex,excludedPersistentIds,includedPlaylistCount,owned,libraryReady,inLibrary,artwork,nativeLibraryPlayedAt,historyLastPlayedAt,trackSort,c}:{streamMetric?:import('react').ReactNode;playlistId:string;playlistName:string;playlistSize:number;track:PlaylistTrack;folder:string;index:number;sourceIndex:number;excludedPersistentIds:string[];includedPlaylistCount:number;owned?:any;libraryReady:boolean;inLibrary?:boolean;artwork:Record<string,string>;nativeLibraryPlayedAt?:number;historyLastPlayedAt?:number;trackSort:PlaylistTrackSort;c:Ctx}) {
  const mode=playlistMetricMode(folder,track,libraryReady,!!owned);
  const outsideLibrary=inLibrary===false || (inLibrary!==true && libraryReady && !owned);
  const plays=owned?.allPlays, duration=owned?.duration_s || track.duration;
  const isCurrentNativeSong=useCurrentNativeSong({
    tid:owned?.id,
    applePid:owned?.applePid || owned?.apple_pid || owned?.persistentId || track.persistentId,
    title:owned?.title || track.title,
    artist:owned?.artist || track.artist || track.albumArtist,
    album:owned?.originalAlbum || owned?.album || track.album,
  },!owned);
  const metadata = [
    ...(track.duration ? [{text:durationLabel(track.duration),title:'Độ dài bài hát',tone:'gray' as const}] : []),
    ...(track.year ? [{text:String(track.year),title:'Năm phát hành',tone:releaseTone(track.year)}] : []),
  ];
  const playlistCountMetadata=buildPlaylistCountMetadata(includedPlaylistCount)!;
  if(owned){
    const sourceMetadata=[...(owned.metadata?.length ? owned.metadata : metadata)];
    const addedIndex=sourceMetadata.findIndex((item:any)=>item.title==='Thêm vào thư viện');
    if(includedPlaylistCount>0)sourceMetadata.splice(addedIndex+1,0,playlistCountMetadata);
    const lastPlayedAt=[owned.last_played,nativeLibraryPlayedAt]
      .concat(historyLastPlayedAt == null ? [] : [historyLastPlayedAt])
      .map(playlistLastPlayedSeconds)
      .filter(Number.isFinite)
      .sort((a,b)=>b-a)[0];
    const lastPlayed=lastPlayedAt?{text:'▷'+elapsedAgeLabel(lastPlayedAt),title:'Lần nghe cuối',detail:fmtWhen(lastPlayedAt),tone:'gray',color:lastPlayedColor(lastPlayedAt)}:sourceMetadata.find((item:any)=>item.title==='Lần nghe cuối');
    const visibleMetadata=sourceMetadata.filter((item:any)=>item.title!=='Lần nghe cuối');
    const row={
      tid:owned.id,
      membershipExcludePlaylistId:playlistId,
      title:owned.title || track.title,
      artist:owned.artist || track.artist,
      album:canonicalAlbum(owned.album_artist || owned.artist || track.albumArtist || track.artist || '',owned.album || track.album || ''),
      albumDisplay:canonicalAlbum(owned.album_artist || owned.artist || track.albumArtist || track.artist || '',owned.album || track.album || ''),
      albumDisplayTone:owned.albumTone || 'gray',
      originalAlbum:owned.originalAlbum || owned.album || track.album,
      albumArtist:owned.albumArtist || owned.album_artist || track.albumArtist || track.artist,
      ini:ini(owned.title || track.title),
      img:owned.img || artwork[owned.id],
      metadata:visibleMetadata,
      titleTone:owned.titleTone || 'gray',
      disliked:owned.disliked === true,
      artistTone:owned.artistTone || 'gray',
      albumTone:owned.albumTone || 'gray',
      allTimeRank:owned.allTimeRank,
      allTimeChange:owned.allTimeChange,
      allTimeComparison:owned.allTimeComparison,
      rankWeight:owned.rankWeight ?? owned.rank_weight,
      noRating:owned.noRating ?? owned.no_rating,
      stopRating:owned.stopRating ?? owned.stop_rating ?? Boolean(owned.stop_rating_at),
      stop_rating_at:owned.stop_rating_at,
      currentStreakDays:owned.currentStreakDays??currentSongStreakDays(owned.id),
      // Prefer the current library identity. Playlist snapshots can retain an
      // older persistent ID after Music replaces or re-imports a track.
      applePid:owned.applePid || owned.apple_pid || owned.persistentId || track.persistentId,
      bonusSource:{kind:'playlist' as const,id:playlistId,generation:undefined,sourceIndex,occurrenceKey:`playlist:${playlistId}:${sourceIndex}`},
      queueContext:{kind:'playlist' as const,playlistId,label:playlistName,itemCount:playlistSize,index,excludedPersistentIds},
      duration_s:duration,
      last_played:lastPlayedAt,
      metric:plays==null?'—':vn(plays)+' lượt',
      listening:plays!=null && duration?fmtH(plays*duration/3600):undefined,
      timeFirst:true,
      listIndex:index+1,
      onTap:()=>c.go('song',owned.id),
    };
    return <SongListRow r={row} twoLine forceTwoLineArtist showPlayNext softFocusArtwork overrideRight={!!streamMetric} right={streamMetric || (trackSort==='topSong'?undefined:<div className="song-metrics num playlist-last-played"><span style={lastPlayed?.color?{color:lastPlayed.color}:undefined} aria-description={lastPlayed?`Lần nghe cuối: ${lastPlayed.detail || lastPlayed.text}`:'Chưa có lần nghe'}>{lastPlayed?.text ? <LastPlayedText text={lastPlayed.text}/> : '—'}</span></div>)}/>;
  }
  const externalArtwork=track.persistentId
    ? artwork[track.persistentId] || nativePlayerArtworkUrl(track.persistentId)
    : undefined;
  const rowMetadata=(includedPlaylistCount>0?[...metadata,playlistCountMetadata]:metadata).filter((item:any)=>item&&item.title!=='Lần nghe cuối');
  const content=<>
    <div className="song-artwork"><Thumb ini={ini(track.title)} img={owned ? artwork[owned.id] : externalArtwork} size={46}/><ArtworkRank rank={owned?.allTimeRank} change={owned?.allTimeChange} comparison={owned?.allTimeComparison} /></div>
    <div className="song-copy">
      <SongTitle trackId={owned?.id ? String(owned.id) : undefined} title={track.title} tone={outsideLibrary?'outside-library':'gray'} items={rowMetadata}/>
      <div className="song-album-line">
        <div className="song-album song-inline-artist ell tone-gray" aria-description={track.artist}>{track.artist}</div>
        <MusicMetadata items={rowMetadata}/><SongFileIndicator track={track}/>
      </div>
    </div>
    {streamMetric || (mode!=='local' ? <LastfmTrackMetrics artist={track.artist||track.albumArtist||''} title={track.title} trackId={owned?.id} disabled={mode==='waiting'} outsideLibrary={outsideLibrary} addToLibrary={outsideLibrary?{query:{kind:'song',artist:track.artist||track.albumArtist||'',title:track.title,album:track.album},notify:c.ptoast}:undefined} />
      : <SongListeningMetrics plays={plays==null?'—':fmtPlays(plays)} listening={plays!=null && (duration || plays===0)?fmtH(plays*(duration||0)/3600):'—'} duration={duration} rankWeight={owned?.rankWeight ?? owned?.rank_weight} />)}
  </>;
  const recentLastPlayed=[nativeLibraryPlayedAt,historyLastPlayedAt,track.lastPlayed]
    .map(playlistLastPlayedSeconds)
    .filter(Number.isFinite)
    .sort((a,b)=>b-a)[0];
  const artworkBlurTier=artworkBlurTierFromValue(recentLastPlayed);
  const isRecentlyPlayed=artworkBlurTier==='clear';
  const rowClass=`row song-row song-artwork-soft-focus artwork-blur-${artworkBlurTier}${isCurrentNativeSong?' is-current-native-song':''}${isRecentlyPlayed?' is-recently-played-song':''}`;
  if(track.missing)return <div className={rowClass}>{content}</div>;
  return <AppleMusicArtwork rowActions tapMenu className={`${rowClass} similar-track${track.disliked?' song-disliked':''}`} query={{kind:'song',artist:track.artist||track.albumArtist||'',title:track.title,album:track.album}} notify={c.ptoast} lazy shortcut={songShortcut({title:track.title,artist:track.artist||track.albumArtist||'',album:track.album,outsideLibrary,disliked:track.disliked,applePid:track.persistentId,bonusSource:{kind:'playlist',id:playlistId,sourceIndex,occurrenceKey:`playlist:${playlistId}:${sourceIndex}`},queueContext:{kind:'playlist',playlistId,label:playlistName,itemCount:playlistSize,index,excludedPersistentIds}})}>{content}</AppleMusicArtwork>;
}

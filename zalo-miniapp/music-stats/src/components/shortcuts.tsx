import {PlaylistNameProvider} from './playlist-name-provider';
import {fixedAlbumCover} from '@/lib/album-cover-artwork';
import {useArtworkPreview} from './artwork-preview';
import {PlaylistManagementActions,requestPlaylistManagement} from '@/components/playlist-management';
import { selectionRange } from '@/lib/selection-range';
import {shuffleListeningPlanSongs} from '@/lib/listening-plan-random';
import {confirmQueueReplacement,hasUnfinishedQueue,runQueueReplacement,type QueuePreviewTrack,type QueueReplacementTarget} from '@/lib/queue-replacement';
import {FavoriteAction} from './favorite-action';
import {isOldestFirst,isOneSongPerArtist,randomPlaybackSnapshot,subscribeRandomPlayback} from '@/lib/random-playback';
import {albumFavoritesSnapshot,subscribeAlbumFavorites,isAlbumFavorite,toggleAlbumFavorite,syncAlbumFavorites} from '@/lib/album-favorites';
import {requestPlayPresentation,type PlayPresentation} from '@/lib/play-presentation';
import {MAC_PLAYER_EXPAND_EVENT} from '@/components/mac-trackpad-handler';
import {removeListeningPlanKeys,addListeningPlanItems,listeningPlanSnapshot,subscribeListeningPlan,listeningPlanKey,toggleListeningPlan} from '@/lib/listening-plan';
import {usePlaylistTopMenu} from '@/components/use-playlist-top-menu';
import {ListeningPlanButton,PlanBookmarkButton} from '@/components/listening-plan-button';
import {PlaylistMenuMetadata} from '@/components/playlist-menu-metadata';
import { MANUAL_RECONCILIATION_ENABLED } from "@/lib/lastfm-policy";
import { cloneElement, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ShortcutSheetNav, useSheetMotion, useSheetSwipeDismiss } from './shortcut-sheet-controls';
import { ShortcutMenuLink } from './shortcut-menu-link';
import { AddToPlaylist } from './add-to-playlist';
import type { Ctx, VM } from '@/vm';
import { BROWSER_PREVIEW, IOS_APP, IPAD_CONTENT_LAYOUT, MAC_DESKTOP } from '@/config';
import { albumId } from '@/lib/albums';
import { canonicalAlbum } from '@/lib/album-groups';
import { isReleaseSaved, loadAppleAlbumTracks, loadAppleArtist, loadAppleDetail, rememberReleaseAlbum, setReleaseSaved, type AppleDetailQuery, type Release, type SavedReleaseSource } from '@/lib/discovery';
import { appleMusicStoreId } from '@/lib/apple-music-opening';
import { addTrackToLibraryInNativeApp, loadNasWaveformEnergies, loadNativeLibrarySnapshotInNativeApp, openLocalLibraryMusicInNativeApp, openAppleMusicInNativeApp, openPlaylistInMusicNativeApp, playAlbumInNativeApp, playNativeQueueItem, playPlaylistInNativeApp, playSectionFromHereInNativeApp, playTrackInNativeApp, removeNativeQueueItems, repeatModeInNativeApp, retryBonusIntent, setPlaylistFavoriteInNativeApp, sleepModeInNativeApp, type BonusIntentPayload, type NativePlaylistAction, type NativeQueueItem, type NativeTrackAction } from '@/lib/ios-bridge';
import { bonusIntent } from '@/lib/bonus';
import { effectiveListeningHours, effectivePlayCount } from '@/lib/effective-metrics';
import { rankedMetricLabels } from '@/lib/ranked-listening';
import { nativePlayerSnapshot, refreshNativePlayer } from '@/lib/native-player';
import { nativeLibraryTrackMatcher, overlayPositiveNativePersistentId } from '@/lib/local-library';
import { buildShuffledQueue, extractTrackGrouping, hasAnyGrouping, readShufflePreferences, subscribeShufflePreferences, updateShufflePreferences, type EnergyArcMode, type SmartShuffleCandidate } from '@/lib/smart-shuffle';
import { selectExactFitDuration } from '@/lib/exact-fit-duration';
import { currentSongStreakDays } from '@/lib/song-streak';
import { longPress } from '@/lib/long-press';
import { createPlayNextMetricGesture, type PlayNextMetricAction } from '@/lib/play-next-metric-gesture';
import { lockTextSelection } from '@/lib/selection-lock';
import { MusicMetadata, compactPlays } from '@/components/music-metadata';
import { listMetadataKey, prepareListMetadata, useListSectionKey } from '@/lib/list-display';
import { readInterfacePreferences, subscribeInterfacePreferences } from '@/lib/interface-preferences';
import { addedAgeLabel, addedTone, elapsedAgeLabel, lastPlayedColor, trackMetadata, type MetaItem } from '@/lib/metadata';
import { artworkStore, getFresh, getSavedData, invalidate, postJson, refreshServerData, rememberArtistArtwork, rememberAlbumArtwork } from '@/lib/api';
import {reconcilePlayRecords} from '@/lib/play-reconciliation';
import {beginReconciliationOverlay,commitReconciliationOverlay,reconciliationOutcome,rollbackReconciliationOverlay} from '@/lib/reconciliation-overlay';
import { d1, fmtH, fmtPlays, fmtWhen, mlab, vn, vnToday } from '@/lib/fmt';
import { buildPlaylistRankRows, isPlaylistFavorite, isPlaylistRankExcluded, loadPlaylistSnapshot, peekPlaylistSnapshot, playlistsContainingTrack, readPlaylistRankExcludes, sortIncludedPlaylists, togglePlaylistFavorite, togglePlaylistHidden, togglePlaylistRankExclude, type Playlist, type PlaylistRankRow } from '@/lib/playlists';
import { ArtworkRank } from '@/components/artwork-rank';
import { ShortcutHistoryFrame } from '@/components/shortcut-history-frame';
import { songHistoryChart, sparkGap } from '@/lib/charts';
import { songRankTimeline } from '@/lib/song-rank-history';
import { dislikedPersistentIds, isDislikedSong, mergePersistentIdExclusions, persistentIdKey, toggleSongHidden } from '@/lib/song-visibility';
import { ShortcutActionIcon, ShortcutIconLabel, type ShortcutActionIconKind } from './shortcut-action-icon';
import { PlaylistMenuCover } from './playlist-menu-cover';
import { fixedPlaylistCover, playlistCoverSnapshot, subscribePlaylistCovers } from '@/lib/playlist-cover-artwork';
import { generateAndAssignPlaylistCover } from '@/lib/playlist-cover-generation';
import {usePanePortalTarget} from './pane-portal';
import {albumMergeCandidates,albumMergePreview,type AlbumMergeCandidate} from '@/lib/album-merge';
import {mergeAlbumEdition} from '@/lib/album-group-settings';
import {prepareDetailAmbientNavigation,shortcutDetailAmbientSource} from '@/lib/detail-ambient';
import {pathOf} from '@/state';
import {forgetAcceptedNativeCompletedPlays} from '@/lib/native-play-sync';
import { PlaylistName } from './playlist-name';
import { PlaylistRankBadge } from './playlist-rank-badge';

function rankWeightDivisorLabel(weight:number):string {
  if(weight===.25)return '1/4';
  if(weight===.5)return '1/2';
  if(weight===.75)return '3/4';
  return '1';
}

export type ShortcutEntity = {
  kind:'song'|'artist'|'album'; title:string; artist:string; id?:string; album?:string; albumArtist?:string;
  releaseId?:string; detail?:()=>void; goAlbum?:()=>void; image?:string; initials?:string; metadata?:MetaItem[];
  plays?:string; listening?:string; durationSeconds?:number; titleTone?:string; actionsOnly?:boolean; applePid?:string; storeId?:string; catalogUrl?:string;
  artistTone?:string; albumTone?:string; artistStatus?:string; artistRankLine?:string; artistGap?:string; artistLastDays?:number; artistLastOverdue?:boolean;
  rankWeight?:number; allTimeRank?:number; primaryPlay?:boolean;
  playRecordId?:number;
  localPlayRecordId?:string;
  reconciliationReview?:boolean;
  reconciliationStatus?:'N'|'M'|'L'|'O';
  reconciliationSource?:string;
  reconciliationNativeEventId?:string;
  rankHistory?:ReactNode;
  added?:string;
  disliked?:boolean;
  addToLibrary?:AppleDetailQuery;
  outsideLibrary?:boolean;
  bulkSelectable?:boolean;
  historySelectable?:boolean;
  bonusSource?: {kind:'playlist'|'album'|'section';id?:string;generation?:string;sourceIndex:number;occurrenceKey:string};
  queueContext?: {kind:'playlist';playlistId:string;label?:string;itemCount?:number;index?:number;excludedPersistentIds?:string[]}|{kind:'album';artist:string;album:string;label?:string;itemCount?:number;index?:number;excludedPersistentIds?:string[]}|{kind:'section'|'nativeQueue';items:NativeQueueItem[];index:number;label?:string};
  savedRelease?:Release; savedSource?:SavedReleaseSource;
  actions?: {label:string; onRun:()=>void|Promise<void>; symbol?:string}[];
};
export function songDetailOrigin(entity:ShortcutEntity,trackId:string) {
  const context=entity.queueContext;
  if(!context||context.kind==='nativeQueue')return undefined;
  return {trackId,queueContext:structuredClone(context),applePid:entity.applePid};
}

export const shortcutKey = (e:ShortcutEntity) => JSON.stringify([e.kind,e.kind==='song' ? e.id || [e.artist,e.title] : e.kind==='artist' ? e.artist : [e.artist,e.title],e.queueContext?.kind==='nativeQueue'?e.queueContext.index:e.bonusSource?.kind==='playlist'?e.bonusSource.occurrenceKey:undefined,e.playRecordId??e.localPlayRecordId]);

export type ShortcutSelectionMode = 'native-queue'|'review-play'|'songs';

export function reconciliationServerPlayId(value:unknown):number|undefined {
  const id=typeof value==='number'||typeof value==='string'?Number(value):NaN;
  return Number.isSafeInteger(id)&&id>0?id:undefined;
}

export function shortcutSelectionMode(entity:ShortcutEntity):ShortcutSelectionMode {
  if(entity.bulkSelectable===true)return 'native-queue';
  if(MANUAL_RECONCILIATION_ENABLED&&entity.reconciliationReview&&!!(entity.playRecordId||entity.localPlayRecordId))return 'review-play';
  return 'songs';
}

export function canJoinShortcutSelection(selected:readonly ShortcutEntity[],entity:ShortcutEntity,emptyMode?:ShortcutSelectionMode):boolean {
  if(entity.kind!=='song'||entity.bulkSelectable===false)return false;
  if(entity.disliked&&!entity.reconciliationReview)return false;
  if(!selected.length)return !emptyMode||shortcutSelectionMode(entity)===emptyMode;
  return shortcutSelectionMode(selected[0])===shortcutSelectionMode(entity);
}

export function canJoinShortcutSelectionScope(activeScope:string|null,candidateScope:string|null,selected:readonly ShortcutEntity[],entity:ShortcutEntity,mode?:ShortcutSelectionMode):boolean {
  return (!mode||activeScope===candidateScope)&&canJoinShortcutSelection(selected,entity,mode);
}

/** Refresh selected snapshots when the same durable event receives its server ID. */
export function refreshSelectedPlay(current:ReadonlyMap<string,ShortcutEntity>,fresh:ShortcutEntity):ReadonlyMap<string,ShortcutEntity> {
  if(!fresh.reconciliationReview)return current;
  const freshKey=shortcutKey(fresh);
  for(const [key,old] of current){
    const sameEvent=!!fresh.reconciliationNativeEventId&&fresh.reconciliationNativeEventId===old.reconciliationNativeEventId;
    const sameLocal=!!old.localPlayRecordId&&(old.localPlayRecordId===fresh.localPlayRecordId||old.localPlayRecordId===fresh.reconciliationNativeEventId);
    if(key!==freshKey&&!sameEvent&&!sameLocal)continue;
    if(old.playRecordId===fresh.playRecordId&&old.localPlayRecordId===fresh.localPlayRecordId&&old.reconciliationReview===fresh.reconciliationReview)return current;
    // Never downgrade a known server identity to a transient local fallback.
    if(old.playRecordId&&!fresh.playRecordId)return current;
    const next=new Map(current);next.delete(key);next.set(freshKey,fresh);return next;
  }
  return current;
}

export function nextVisibleSelectionState(current:ReadonlyMap<string,ShortcutEntity>,entities:readonly ShortcutEntity[],mode:ShortcutSelectionMode) {
  const eligible=new Map<string,ShortcutEntity>();
  for(const entity of entities){
    if(!canJoinShortcutSelection([],entity,mode))continue;
    if(mode==='review-play'&&!reconciliationServerPlayId(entity.playRecordId)&&!entity.localPlayRecordId)continue;
    eligible.set(shortcutKey(entity),entity);
  }
  const allSelected=eligible.size>0&&current.size===eligible.size&&Array.from(eligible.keys()).every(key=>current.has(key));
  return {eligibleCount:eligible.size,allSelected,selected:allSelected?new Map<string,ShortcutEntity>():eligible};
}

export function canShowShortcutMultiSelect(entity:ShortcutEntity,options:{iphoneSelection:boolean;macDesktop:boolean}):boolean {
  if(entity.kind!=='song'||entity.bulkSelectable===false)return false;
  if(options.iphoneSelection)return true;
  if(!options.macDesktop)return false;
  return entity.historySelectable===true||entity.bulkSelectable===true
    || shortcutSelectionMode(entity)==='review-play'
    || !!entity.queueContext&&entity.queueContext.kind!=='nativeQueue';
}

export function nextReviewSelectionState(activeMode?:ShortcutSelectionMode) {
  return {emptyReviewSelection:activeMode!=='review-play',selected:new Map<string,ShortcutEntity>()};
}

function excludedPersistentIds(vm?:VM|null):string[] {
  const tracks=vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary || [];
  return dislikedPersistentIds(tracks);
}

function excludedAlbumPersistentIds(vm:VM|undefined|null,artist:string,album:string):string[] {
  const fold=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').trim();
  const tracks=vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary || [];
  return dislikedPersistentIds(tracks.filter((track:any)=>isDislikedSong(track)
      && fold(canonicalAlbum(track.albumArtist||track.album_artist||track.artist,track.album))===fold(canonicalAlbum(artist,album))
      && fold(track.albumArtist||track.album_artist||track.artist)===fold(artist)));
}

function selectedQueueExclusions(e:ShortcutEntity,...groups:Array<readonly string[]|undefined>):string[] {
  const selected=persistentIdKey(e.applePid);
  const exclusions=mergePersistentIdExclusions(...groups);
  return selected?exclusions.filter(id=>persistentIdKey(id)!==selected):exclusions;
}

export async function catalogQueueItems(items:NativeQueueItem[]):Promise<NativeQueueItem[]> {
  let matchNative:ReturnType<typeof nativeLibraryTrackMatcher>|undefined;
  try {
    const nativeRows=await loadNativeLibrarySnapshotInNativeApp();
    if(nativeRows.length)matchNative=nativeLibraryTrackMatcher(nativeRows as any);
  } catch {}
  return Promise.all(items.map(async item=>{
    const native=matchNative?.(item);
    const currentPersistentId=String(native?.apple_pid || native?.persistentId || '').trim();
    // A live MediaPlayer snapshot is authoritative; no catalog lookup is
    // needed for an item that already has its current on-device ID.
    if(currentPersistentId)return {...item,persistentId:currentPersistentId};
    // `/library-local` can be partial (for example cloud items whose title is
    // temporarily unavailable are compact-mapped out by MediaPlayer). A match
    // may replace an old PID, but absence must not erase a canonical SQLite PID
    // and disable offline playback. The native player still has its exact-ID
    // then title/artist/album fallback for genuinely stale identities.
    const catalogItem=overlayPositiveNativePersistentId(item,native);
    if(catalogItem.storeId?.trim()&&catalogItem.catalogUrl?.trim()||!catalogItem.artist?.trim()||!catalogItem.title?.trim())return catalogItem;
    try {
      const result=await loadAppleDetail({kind:'song',artist:catalogItem.artist,title:catalogItem.title,album:catalogItem.album});
      const storeId=appleMusicStoreId(result.url);
      return storeId?{...catalogItem,storeId,catalogUrl:result.url}:catalogItem;
    } catch { return catalogItem; }
  }));
}
export function oneRandomSongPerArtist(items:NativeQueueItem[]):NativeQueueItem[] {
  const byArtist=new Map<string,NativeQueueItem>(),artistCounts=new Map<string,number>();
  for(const item of items){
    const artist=String(item.artist||'').normalize('NFC').trim();
    if(!artist||!item.title?.trim())continue;
    const key=artist.toLocaleLowerCase(),count=(artistCounts.get(key)||0)+1;
    artistCounts.set(key,count);
    if(Math.random()<1/count)byArtist.set(key,item);
  }
  const queue=[...byArtist.values()];
  for(let i=queue.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[queue[i],queue[j]]=[queue[j],queue[i]];}
  return queue;
}
async function playOneSongPerArtist(items:NativeQueueItem[],minutes?:number,bonus?:BonusIntentPayload):Promise<boolean> {
  const queue=oneRandomSongPerArtist(await catalogQueueItems(items));
  if(!queue.length)return false;
  return playSectionFromHereInNativeApp(queue,0,'shuffle',bonus,false,minutes);
}
export async function playPlaylistOneSongPerArtistInNativeApp(playlistId:string,excludedIds:string[]=[],minutes?:number,sessionMode:''|'sleep'|'work'='',sleepCount=3):Promise<boolean> {
  const snapshot=await loadPlaylistSnapshot();
  const playlist=snapshot?.playlists.find(item=>item.id===playlistId);
  if(!playlist)return false;
  const excluded=new Set(excludedIds.map(persistentIdKey));
  const source=playlist.items.flatMap(id=>{
    const track=snapshot?.tracks[id];
    if(!track)return [];
    const persistentId=String(track.persistentId||id);
    if(excluded.has(persistentIdKey(persistentId)))return [];
    return [{persistentId,artist:track.artist||track.albumArtist||'',title:track.title||'',album:track.album||'',duration:Number(track.duration)||undefined} satisfies NativeQueueItem];
  }).filter(item=>item.artist.trim()&&item.title.trim());
  if(!source.length)return false;
  // Step 1: apply playlist's 1-song-per-artist shuffle mode first (cap at 200 for iOS /queue-action limit).
  let queue=oneRandomSongPerArtist(await catalogQueueItems(source)).slice(0,200);
  if(!queue.length)return false;
  // Step 2: apply session mode cap (Sleep 3/5 songs or Work <= 45 min).
  let effectiveMinutes=minutes;
  if(sessionMode==='sleep'){
    queue=queue.slice(0,sleepCount===5?5:3);
  }else if(sessionMode==='work'){
    const budgetSeconds=(effectiveMinutes??45)*60;
    const fitted=selectExactFitDuration(queue,budgetSeconds,item=>Number(item.duration)||0,{pinFirst:false,maxOvershootSeconds:30});
    if(fitted.length){
      queue=fitted;
      effectiveMinutes=undefined;
    }else{
      effectiveMinutes=effectiveMinutes??45;
    }
  }
  const ok=await playSectionFromHereInNativeApp(queue,0,'shuffle',undefined,false,effectiveMinutes,false,undefined,playlist.name);
  if(ok&&(sessionMode==='sleep'||sessionMode==='work')){
    await repeatModeInNativeApp('all',false).catch(()=>{});
    await sleepModeInNativeApp(false).catch(()=>{});
    await sleepModeInNativeApp(true,queue.length).catch(()=>{});
  }
  return ok;
}

function parseShuffleEpoch(value:unknown):number|null {
  if(typeof value==='number'&&Number.isFinite(value)&&value>0)return value>1e12?value/1000:value;
  if(typeof value==='string'&&value.trim()){
    const parsed=Date.parse(value.trim());
    if(Number.isFinite(parsed)&&parsed>0)return parsed/1000;
  }
  return null;
}

function enrichSmartShuffleCandidates(items:NativeQueueItem[],library?:any[]):SmartShuffleCandidate[] {
  const byPid=new Map<string,any>();
  const byName=new Map<string,any>();
  for(const row of (Array.isArray(library)?library:[])){
    const pid=persistentIdKey(row?.persistentId||row?.apple_pid||row?.applePid||'');
    if(pid)byPid.set(pid,row);
    const a=String(row?.artist||row?.albumArtist||row?.album_artist||'').trim().toLocaleLowerCase();
    const t=String(row?.title||'').trim().toLocaleLowerCase();
    if(a&&t&&!byName.has(`${a}\u001f${t}`))byName.set(`${a}\u001f${t}`,row);
  }
  return items.map((item,idx)=>{
    const pidKey=persistentIdKey(item.persistentId||'');
    const a=String(item.artist||'').trim().toLocaleLowerCase();
    const t=String(item.title||'').trim().toLocaleLowerCase();
    const lib=(pidKey?byPid.get(pidKey):undefined)||byName.get(`${a}\u001f${t}`);
    const canonicalId=String(lib?.id||lib?.tid||item.persistentId||`${a}:${t}:${idx}`);
    const lastPlayedAt=parseShuffleEpoch(lib?.last_played??lib?.lastPlayed);
    const allPlays=typeof lib?.allPlays==='number'?lib.allPlays:(typeof lib?.apple_plays==='number'?lib.apple_plays:null);
    const verifiedNeverPlayed=lastPlayedAt===null&&allPlays===0;
    const rawStars=Number(lib?.auto_stars??lib?.autoStars);
    const autoStars=Number.isFinite(rawStars)&&rawStars>=1&&rawStars<=5?rawStars:null;
    const streak=lib?.currentStreakDays??(lib?.id?currentSongStreakDays(String(lib.id)):null);
    const grouping=extractTrackGrouping(item)||extractTrackGrouping(lib);
    return {
      id:String(item.persistentId||canonicalId||idx),
      canonicalId,
      persistentId:item.persistentId,
      storeId:item.storeId,
      title:item.title||lib?.title||'',
      artist:item.artist||lib?.artist||'',
      album:item.album||lib?.album||undefined,
      grouping,
      disc:typeof lib?.disc==='number'?lib.disc:null,
      trackNumber:typeof lib?.trackNumber==='number'?lib.trackNumber:null,
      durationSeconds:Number(item.duration??lib?.duration_s)||null,
      lastPlayedAt,
      verifiedNeverPlayed,
      autoStars,
      noRating:Boolean(lib?.noRating||lib?.no_rating),
      activeStreakDays:typeof streak==='number'&&streak>0?streak:null,
      rosterIndex:idx,
      item,
    };
  });
}

export async function playPlaylistWithShuffleStrategyInNativeApp(
  playlistId:string,
  excludedIds:string[]=[],
  library?:any[],
  options:{minutes?:number;fixedPersistentId?:string;bonus?:BonusIntentPayload;sessionMode?:''|'sleep'|'work';sleepCount?:number}={},
):Promise<{handled:boolean;ok:boolean;strategy:'classic'|'smart';grouped:boolean}> {
  const prefs=readShufflePreferences();
  const snapshot=await loadPlaylistSnapshot().catch(()=>null);
  const playlist=snapshot?.playlists.find(item=>item.id===playlistId);
  if(!playlist)return {handled:false,ok:false,strategy:prefs.strategy,grouped:false};
  const excluded=new Set(excludedIds.map(persistentIdKey));
  const source:NativeQueueItem[]=playlist.items.flatMap(id=>{
    const track=snapshot?.tracks[id];
    if(!track)return [];
    const persistentId=String(track.persistentId||id);
    if(excluded.has(persistentIdKey(persistentId)))return [];
    return [{
      persistentId,
      artist:track.artist||track.albumArtist||'',
      title:track.title||'',
      album:track.album||'',
      duration:Number(track.duration)||undefined,
      ...(extractTrackGrouping(track)?{grouping:extractTrackGrouping(track)} as any:{}),
    } satisfies NativeQueueItem];
  }).filter(item=>item.artist.trim()&&item.title.trim());
  if(!source.length)return {handled:false,ok:false,strategy:prefs.strategy,grouped:false};

  const candidates=enrichSmartShuffleCandidates(source,library);
  const hasGroups=prefs.groupByGrouping&&hasAnyGrouping(candidates);
  const effectiveArc:EnergyArcMode=options.sessionMode==='sleep'
    ?'windDown'
    :(prefs.strategy==='smart'?prefs.energyArc:'off');
  // Classic without any group tags or sleep energy arc uses native shuffle directly (zero overhead, pure random).
  if(prefs.strategy==='classic'&&!hasGroups&&effectiveArc==='off'){
    return {handled:false,ok:false,strategy:'classic',grouped:false};
  }
  if(effectiveArc!=='off'){
    const energies=await loadNasWaveformEnergies();
    for(const c of candidates){
      const key=`${String(c.artist||'').trim().toLowerCase()}\u001f${String(c.title||'').trim().toLowerCase()}`;
      if(typeof energies[key]==='number')c.energy=energies[key];
    }
  }

  const fixedKey=options.fixedPersistentId?persistentIdKey(options.fixedPersistentId):'';
  const fixedFirstIndex=fixedKey?candidates.findIndex(c=>persistentIdKey(c.persistentId||'')===fixedKey):-1;
  const maxTracks=options.sessionMode==='sleep'?(options.sleepCount===5?5:3):undefined;
  const maxMinutes=options.sessionMode==='work'?(options.minutes??45):options.minutes;
  const ordered=buildShuffledQueue(candidates,{
    strategy:prefs.strategy,
    groupByGrouping:prefs.groupByGrouping,
    energyArc:effectiveArc,
    fixedFirstIndex:fixedFirstIndex>=0?fixedFirstIndex:null,
    maxTracks,
    maxMinutes,
  }).slice(0,200);
  const queue=ordered.map(c=>c.item!).filter(Boolean);
  if(!queue.length)return {handled:false,ok:false,strategy:prefs.strategy,grouped:hasGroups};

  // Send pre-ordered queue with action='play' so native shuffle is OFF (zero double-shuffle),
  // while passing playlistId so iPhone resolves against MPMediaPlaylist.items (never dropping any track
  // and keeping the app's Queue view in the playlist's exact original order).
  const ok=await playSectionFromHereInNativeApp(queue,0,'play',options.bonus,false,undefined,false,undefined,playlist.name,playlist.id,excludedIds);
  if(ok&&(options.sessionMode==='sleep'||options.sessionMode==='work')){
    await repeatModeInNativeApp('all',false).catch(()=>{});
    await sleepModeInNativeApp(false).catch(()=>{});
    await sleepModeInNativeApp(true,queue.length).catch(()=>{});
  }
  return {handled:true,ok,strategy:prefs.strategy,grouped:hasGroups};
}

export async function playSectionWithShuffleStrategyInNativeApp(
  items:NativeQueueItem[],
  startIndex:number,
  library?:any[],
  bonus?:BonusIntentPayload,
  minutes?:number,
):Promise<{handled:boolean;ok:boolean;strategy:'classic'|'smart';grouped:boolean}> {
  const prefs=readShufflePreferences();
  const candidates=enrichSmartShuffleCandidates(items,library);
  const hasGroups=prefs.groupByGrouping&&hasAnyGrouping(candidates);
  const effectiveArc:EnergyArcMode=prefs.strategy==='smart'?prefs.energyArc:'off';
  if(prefs.strategy==='classic'&&!hasGroups&&effectiveArc==='off'){
    return {handled:false,ok:false,strategy:'classic',grouped:false};
  }
  if(effectiveArc!=='off'){
    const energies=await loadNasWaveformEnergies();
    for(const c of candidates){
      const key=`${String(c.artist||'').trim().toLowerCase()}\u001f${String(c.title||'').trim().toLowerCase()}`;
      if(typeof energies[key]==='number')c.energy=energies[key];
    }
  }
  const ordered=buildShuffledQueue(candidates,{
    strategy:prefs.strategy,
    groupByGrouping:prefs.groupByGrouping,
    energyArc:effectiveArc,
    fixedFirstIndex:startIndex>=0&&startIndex<candidates.length?startIndex:null,
    maxMinutes:minutes,
  }).slice(0,200);
  const queue=ordered.map(c=>c.item!).filter(Boolean);
  if(!queue.length)return {handled:false,ok:false,strategy:prefs.strategy,grouped:hasGroups};
  const ok=await playSectionFromHereInNativeApp(await catalogQueueItems(queue),0,'play',bonus,false);
  return {handled:true,ok,strategy:prefs.strategy,grouped:hasGroups};
}
export const canFindSongInTop100 = (e:ShortcutEntity,detail:any) => {
  const rank=Number(detail?.allTime?.rank ?? e.allTimeRank);
  return e.kind==='song'&&!e.outsideLibrary&&!e.addToLibrary&&(detail?.track ? Number(detail.track.in_library)===1 : !!e.id)&&Number.isInteger(rank)&&rank>=1&&rank<=100;
};
export function shortcutLocalSongSearchHit(songs:any[],entity:Pick<ShortcutEntity,'title'|'artist'|'album'>) {
  const fold=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').trim();
  const candidates=(Array.isArray(songs)?songs:[]).filter(song=>fold(song?.title)===fold(entity.title)&&fold(song?.artist)===fold(entity.artist));
  if(entity.album){
    const album=fold(entity.album);
    const edition=candidates.filter(song=>fold(song?.originalAlbum||song?.original_album||song?.album)===album);
    return edition.length===1?edition[0]:undefined;
  }
  return candidates.length===1?candidates[0]:undefined;
}
export const songShortcut = (r:any):ShortcutEntity => {
  const rawPlays=r.allTimeMetric ?? r.metric ?? r.v;
  const plays=rawPlays==null||rawPlays===''?undefined:typeof rawPlays==='number'?fmtPlays(rawPlays):compactPlays(String(rawPlays));
  // Native library metadata is an object, distinct from display metadata items.
  const suppliedMetadata=(Array.isArray(r.allTimeMetadata)?r.allTimeMetadata:Array.isArray(r.metadata)?r.metadata:[]) as MetaItem[];
  const rawMetadata=trackMetadata({...r,year:Number(r.year)||Number(String(r.releaseDate || r.release_date || '').slice(0,4)),date_added:r.date_added || r.dateAdded,last_played:r.last_played || r.lastPlayedAt,allHours:r.allHours},vnToday());
  const suppliedKeys=new Set(suppliedMetadata.map(listMetadataKey));
  const metadata=[...suppliedMetadata,...rawMetadata.filter(item=>!suppliedKeys.has(listMetadataKey(item)))];
  return {kind:'song',primaryPlay:!!r.primaryPlay || r.playRecordId!=null,id:r.tid,title:r.title || '',artist:r.artist || '',album:r.album,albumArtist:r.albumArtist,releaseId:r.releaseId,
    detail:!r.unmatched ? r.onTap : undefined,goAlbum:r.goAlbum,image:r.img,initials:r.ini || r.title?.slice(0,2)?.toUpperCase(),
    metadata,plays,listening:r.allTimeListening ?? r.listening,durationSeconds:Number(r.duration_s || r.durationSeconds || r.duration) || undefined,titleTone:r.titleTone,artistTone:r.artistTone,albumTone:r.albumTone,actionsOnly:!!r.shortcutActionsOnly,
    allTimeRank:r.allTimeRank,rankHistory:r.spark,applePid:r.applePid || r.apple_pid || r.persistentId,storeId:r.storeId || r.catalog_id,catalogUrl:r.catalogUrl,rankWeight:r.rankWeight ?? r.rank_weight,disliked:isDislikedSong(r),queueContext:r.queueContext,bonusSource:r.bonusSource,
    playRecordId:reconciliationServerPlayId(r.playRecordId),localPlayRecordId:typeof r.playRecordId==='string'&&!reconciliationServerPlayId(r.playRecordId)?r.playRecordId:undefined,reconciliationReview:MANUAL_RECONCILIATION_ENABLED&&!!r.reconciliationReview,reconciliationStatus:r.reconcileStatus,reconciliationSource:r.reconciliationSource,reconciliationNativeEventId:r.nativeEventId,
    outsideLibrary:!!(r.outsideLibrary||r.gone||r.unmatched||r.in_library===0),
    addToLibrary:r.titleTone!=='unreleased'&&(r.outsideLibrary||r.gone||r.unmatched||r.in_library===0)?{kind:'song',artist:r.artist || '',title:r.title || '',album:r.originalAlbum || r.album,releaseId:r.releaseId,trackId:r.tid}:undefined};
};
export const artistShortcut = (r:any):ShortcutEntity => {
  const primary=r.big ?? r.v;
  const secondary=r.small;
  const hasEffectivePlays=r.effectivePlays!=null||r.effectiveMilliPlays!=null||r.effective?.plays!=null||r.effective?.milliPlays!=null;
  const hasEffectiveDuration=r.effectiveDurationMs!=null||r.effective?.durationMs!=null;
  const secondaryIsPlays=/^[\d.,]+(?: lượt|x)$/.test(String(secondary || ''));
  const fallback=String(r.sub || '').split(' · ');
  const sourceMetadata=((r.allTimeMetadata ?? r.metadata) || []) as MetaItem[];
  const metadata=sourceMetadata.map((item:MetaItem)=>{
    const match=/^([\d.,]+) bài trong thư viện$/i.exec(String(item.text || '').trim());
    return match?{...item,text:`${match[1]}♪`}:item;
  });
  const upsert=(key:ReturnType<typeof listMetadataKey>,item:MetaItem)=>{
    const index=metadata.findIndex(existing=>listMetadataKey(existing)===key);
    if(index>=0)metadata[index]={...metadata[index],...item};else metadata.push(item);
  };
  if(r.trackCount!=null)upsert('tracks',{text:`${r.trackCount}♪`,title:'Tổng số bài trong thư viện',tone:'gray'});
  if(r.listenedTracks!=null&&r.libraryTracks!=null)upsert('tracks',{text:`${r.listenedTracks}/${r.libraryTracks}♪`,title:'Số bài đã nghe / số bài trong thư viện',tone:'gray'});
  const countItem=metadata.find(item=>listMetadataKey(item)==='tracks');
  if(countItem&&(!countItem.formationArtist?.name||!countItem.formationArtist.albums.length))countItem.formationArtist={name:r.name||r.an||r.title||'',albums:[...new Set<string>((r.allSongs||r.songs||[]).map((song:any)=>song.album).filter(Boolean))]};
  const added=String(r.added || r.date_added || '').slice(0,10);
  if(/^\d{4}-\d{2}-\d{2}$/.test(added))upsert('added',{text:addedAgeLabel(added),title:'Thêm vào thư viện',detail:fmtWhen(added),tone:addedTone(added,vnToday())});
  const lastPlayed=r.lastPlayedAt || r.last_played;
  if(lastPlayed)upsert('lastPlayed',{text:`▷${elapsedAgeLabel(lastPlayed)}`,title:'Lần nghe cuối',detail:fmtWhen(lastPlayed),tone:'gray',color:lastPlayedColor(lastPlayed)});
  return {kind:'artist',title:r.name || r.an || r.title || '',artist:r.an || r.name || r.title || '',detail:r.onTap,
    image:r.img,initials:r.ini || (r.name || r.an || r.title || '').slice(0,2).toUpperCase(),metadata,titleTone:r.titleTone,
    added:r.added,
    artistStatus:r.cold?'Top 10 từ 04/2024 · ít nghe gần đây':r.hot?'* đang nghe nhiều':undefined,
    artistRankLine:r.rline,artistGap:r.gap,
    plays:hasEffectivePlays?fmtPlays(effectivePlayCount(r)):compactPlays(String(r.allTimeMetric ?? (secondaryIsPlays?secondary:primary) ?? fallback[0] ?? '')) || undefined,
    listening:hasEffectiveDuration?fmtH(effectiveListeningHours(r)):r.allTimeListening ?? (compactPlays(String((secondaryIsPlays?primary:secondary) ?? fallback[1] ?? '')) || undefined)};
};
export const albumShortcut = (r:any):ShortcutEntity => {
  const metricValues=Array.isArray(r.metrics)?r.metrics:[];
  const providedPlays=metricValues.find((metric:any)=>metric.label==='Lượt nghe')?.value;
  const providedListening=metricValues.find((metric:any)=>metric.label==='Thời gian nghe')?.value;
  const playsField=String(r.plays || '');
  const playsIsCount=/(?: lượt|x)$/.test(playsField);
  const dateText=/^\d{4}-\d{2}-\d{2}$/.test(r.date || '')?String(r.date).split('-').reverse().join('/'):r.date;
  const metadata:MetaItem[]|undefined=r.allTimeMetadata || r.metadata || [
    dateText&&{text:dateText,title:'Ngày phát hành',tone:'gray'},
    r.type&&{text:r.type,title:'Loại bản phát hành',tone:'gray'},
  ].filter(Boolean) as MetaItem[];
  const title=r.title || '', artist=r.artist || r.ak?.split('\u001f')[0] || '';
  const libraryTracks=Number(String(r.info?.find((item:any)=>item.k==='Trong thư viện')?.v || '').match(/\d+/)?.[0]) || 0;
  const totalTracks=libraryTracks || Number(r.trackCount) || Number(r.tracks?.length) || Number(r.songs?.length) || Number(String(r.info?.find((item:any)=>item.k==='Đã nghe')?.v || '').match(/\/\s*(\d+)/)?.[1]) || undefined;
  const savedRelease=title&&artist?{
    id:String(r.releaseId || r.id || 'saved:'+JSON.stringify([artist,title])),
    title,artist,date:typeof r.date==='string'?r.date:'',type:typeof r.type==='string'&&r.type?r.type:'Album',
    owned:!!r.owned,url:typeof r.url==='string'?r.url:'',cover:typeof (r.img || r.cover)==='string'?(r.img || r.cover):'',
    sources:Array.isArray(r.sources)?r.sources:undefined,
  } as Release:undefined;
  return {kind:'album',title,artist,releaseId:r.releaseId,detail:r.onTap,
    image:r.img || r.cover,initials:r.ini || r.title?.slice(0,2)?.toUpperCase(),metadata,titleTone:r.albumTone || r.titleTone,artistTone:r.artistTone,albumTone:r.albumTone,savedRelease,
    queueContext:{kind:'album',artist,album:title,label:title,itemCount:totalTracks,index:0},
    savedSource:['recommend','playlistRecommend','recent','upcoming','other'].includes(String(r.releaseSavedSource || r.savedSource)) ? (r.releaseSavedSource || r.savedSource) : 'other',
    plays:compactPlays(String(r.allTimeMetric ?? providedPlays ?? (playsIsCount?r.plays:r.v) ?? '')) || undefined,
    listening:r.allTimeListening ?? (compactPlays(String(providedListening ?? (playsIsCount?r.v:r.plays) ?? '')) || undefined)};
};
type ShortcutQueueAction = 'next'|'after'|'last';
type ShortcutMenuAnchor = {x:number;y:number};
const ShortcutContext = createContext<{
  open:(entity:ShortcutEntity,anchor?:ShortcutMenuAnchor,scope?:string|null)=>void;
  detail:(entity:ShortcutEntity)=>void;
  fromHere:(entity:ShortcutEntity)=>void;
  enqueue:(entity:ShortcutEntity,action:ShortcutQueueAction)=>void;
  goArtist:(entity:ShortcutEntity)=>void;
  goAlbum:(entity:ShortcutEntity)=>void;
  viewPlaylists:(entity:ShortcutEntity)=>void;
  openMusic:(entity:ShortcutEntity)=>void;
  selectionMode?:ShortcutSelectionMode;
  selectedKeys:ReadonlySet<string>;
  startSelection:(entity:ShortcutEntity,scope?:string|null)=>void;
  toggleReviewSelection:(scope?:string|null)=>void;
  toggleSelection:(entity:ShortcutEntity,scope?:string|null)=>void;
  selectRange:(entity:ShortcutEntity,scope?:string|null)=>void;
  canSelect:(entity:ShortcutEntity,scope?:string|null)=>boolean;
  registerSelectionEntity:(key:string,entity:ShortcutEntity,scope?:string|null)=>(()=>void);
  focusKey?:string;
}|null>(null);

export function useShortcutMenu() {
  const context=useContext(ShortcutContext);
  const scope=useListSectionKey();
  return context ? (entity:ShortcutEntity,anchor?:ShortcutMenuAnchor)=>context.open(entity,anchor,scope) : undefined;
}

export function useShortcutSelection(entity:ShortcutEntity) {
  const context=useContext(ShortcutContext);
  const scope=useListSectionKey();
  const key=shortcutKey(entity);
  const selectable=!!context?.canSelect(entity,scope);
  useEffect(()=>context?.registerSelectionEntity(key,entity,scope),[context?.registerSelectionEntity,key,entity,scope]);
  return {
    selectionMode:!!context?.selectionMode&&selectable,
    selected:!!context?.selectedKeys.has(key),
    start:()=>{if(selectable)context?.startSelection(entity,scope);},
    toggle:()=>{if(selectable)context?.toggleSelection(entity,scope);},
    range:()=>{if(selectable)context?.selectRange(entity,scope);},
  };
}

export function useReviewPlaySelection() {
  const context=useContext(ShortcutContext);
  const scope=useListSectionKey();
  return {
    active:context?.selectionMode==='review-play',
    toggle:()=>context?.toggleReviewSelection(scope),
  };
}

export function useShortcutDetail() {
  return useContext(ShortcutContext)?.detail;
}

export function useShortcutFromHere() {
  return useContext(ShortcutContext)?.fromHere;
}

export function useShortcutEnqueue() {
  return useContext(ShortcutContext)?.enqueue;
}

export function bonusIntentForShortcut(entity:ShortcutEntity,action:'play'|'play-from-here') {
  const persistentId=String(entity.applePid || '').trim();
  const trackId=String(entity.id || '').trim();
  if(!persistentId&&!trackId)return undefined;
  if(action==='play-from-here'){
    const source=entity.bonusSource;
    if(!source||!Number.isInteger(source.sourceIndex)||source.sourceIndex<=0)return undefined;
    return bonusIntent({action,trackId:trackId||undefined,persistentId:persistentId||undefined,source});
  }
  return bonusIntent({
    action,
    trackId:trackId||undefined,
    persistentId:persistentId||undefined,
    source:{kind:'song',id:trackId||persistentId,sourceIndex:0,occurrenceKey:`song:${trackId||persistentId}`},
  });
}

async function playShortcutFromHere(e:ShortcutEntity,vm?:VM|null,fullList=false,minutes?:number):Promise<string> {
  if(e.kind==='album'){
    if(!await playAlbumInNativeApp(e.artist,e.title,'play',{minutes},excludedAlbumPersistentIds(vm,e.artist,e.title)))throw new Error('Chưa tạo được hàng chờ album.');
    return 'Đang phát album.';
  }
  if(e.kind!=='song')throw new Error('Thao tác này chỉ dùng cho bài hát.');
  if(e.queueContext?.kind==='nativeQueue'&&(fullList||minutes!==undefined)){
    if(!await playSectionFromHereInNativeApp(await catalogQueueItems(e.queueContext.items),e.queueContext.index,'play',bonusIntentForShortcut(e,'play'),fullList,minutes))throw new Error('Chưa tạo được hàng chờ.');
    return 'Đang phát toàn danh sách từ bài đã chọn.';
  }
  if(e.queueContext?.kind==='nativeQueue'){
    await playNativeQueueItem(e.queueContext.index);
    await refreshNativePlayer();
    return 'Đang phát bài này trong hàng chờ.';
  }
  const rawStart={minutes,persistentId:e.applePid,storeId:e.storeId,catalogUrl:e.catalogUrl,artist:e.artist,title:e.title,album:e.album};
  // The Mac bridge resolves the live ITLibrary identity by PID/title itself.
  // Avoid serializing every direct click behind a full-library snapshot.
  const [resolvedStart]=MAC_DESKTOP?[rawStart]:await catalogQueueItems([rawStart]);
  const start={...(resolvedStart || rawStart),minutes};
  const reward=bonusIntentForShortcut(e,'play');
  const ok=e.queueContext?.kind==='playlist'
    ? await playPlaylistInNativeApp(e.queueContext.playlistId,'play',start,selectedQueueExclusions(e,e.queueContext.excludedPersistentIds,excludedPersistentIds(vm)),reward,fullList)
    : e.queueContext?.kind==='album'
      ? await playAlbumInNativeApp(e.queueContext.artist,e.queueContext.album,'play',start,selectedQueueExclusions(e,e.queueContext.excludedPersistentIds,excludedAlbumPersistentIds(vm,e.queueContext.artist,e.queueContext.album)),reward,fullList)
      : e.queueContext?.kind==='section'
        ? await playSectionFromHereInNativeApp(await catalogQueueItems(e.queueContext.items),e.queueContext.index,'play',reward,fullList,minutes)
        : minutes!==undefined ? await playSectionFromHereInNativeApp([start],0,'play',reward,false,minutes) : await playTrackInNativeApp(e.applePid || '','play',start,reward);
  if(!ok)throw new Error('Chưa tạo được hàng chờ từ bài này.');
  return fullList?'Đang phát toàn danh sách từ bài đã chọn.':'Đang phát từ bài này.';
}

async function appendShortcutFromHere(e:ShortcutEntity,vm?:VM|null):Promise<string> {
  const context=e.queueContext;
  if(!context)throw new Error('Chưa có danh sách nguồn.');
  let items:NativeQueueItem[]=[];
  if(context.kind==='section'||context.kind==='nativeQueue')items=context.items.slice(Math.max(0,context.index));
  else if(context.kind==='playlist'||context.kind==='album'){
    let all:NativeQueueItem[];
    if(context.kind==='playlist'){
      const snapshot=await loadPlaylistSnapshot();
      const playlist=snapshot?.playlists.find(row=>row.id===context.playlistId);
      if(!playlist)throw new Error('Chưa tải được playlist.');
      all=playlist.items.map(id=>({title:snapshot!.tracks[id]?.title,artist:snapshot!.tracks[id]?.artist,album:snapshot!.tracks[id]?.album,persistentId:snapshot!.tracks[id]?.persistentId||id}));
    } else {
      const album=await loadAppleAlbumTracks(context.artist,context.album,'',undefined,true);
      if(!album||album.status!=='found')throw new Error('Chưa tải được album.');
      all=album.tracks.map(track=>({artist:track.artist,title:track.title,album:context.album}));
    }
    const matches=(item:NativeQueueItem)=>e.applePid&&persistentIdKey(item.persistentId)===persistentIdKey(e.applePid)||item.title===e.title&&item.artist===e.artist;
    const hinted=context.index;
    const start=e.kind==='album'?0:hinted!=null&&all[hinted]&&matches(all[hinted])?hinted:all.findIndex(matches);
    if(start<0)throw new Error('Bài đã chọn không còn trong danh sách.');
    const excluded=new Set(mergePersistentIdExclusions(context.excludedPersistentIds,excludedPersistentIds(vm)).map(persistentIdKey));
    items=all.slice(start).filter(item=>!excluded.has(persistentIdKey(item.persistentId)));
  }
  if(!items.length)throw new Error('Không có bài để thêm.');
  let added=0;
  try {
    for(const item of items){
      await enqueueShortcutTrack({kind:'song',title:item.title||'',artist:item.artist||'',album:item.album,applePid:item.persistentId,storeId:item.storeId,catalogUrl:item.catalogUrl},'last',false);
      added++;
    }
  } catch(error){throw new Error(`Đã thêm ${added}/${items.length} bài; dừng để tránh thêm trùng. ${error instanceof Error?error.message:''}`);}
  finally {await refreshNativePlayer();}
  return `Đã thêm ${added} bài vào cuối hàng chờ.`;
}

export async function appendPlaylistToQueue(playlist:Playlist,excludedIds:string[]=[]):Promise<string> {
  const snapshot=await loadPlaylistSnapshot();
  const excluded=new Set(excludedIds.map(persistentIdKey));
  const index=playlist.items.findIndex(id=>!excluded.has(persistentIdKey(id)));
  if(index<0)throw new Error('Không có bài để thêm.');
  const id=playlist.items[index],first=snapshot?.tracks[id];
  return appendShortcutFromHere({kind:'song',title:first?.title||'',artist:first?.artist||'',applePid:first?.persistentId||id,queueContext:{kind:'playlist',playlistId:playlist.id,index,excludedPersistentIds:excludedIds}});
}

export async function presentCollectionPlayback(c:Ctx,mode:PlayPresentation){
 if(mode==='normal')return;
 await refreshNativePlayer();
 const now=nativePlayerSnapshot().state?.nowPlaying;
 if(!now)return;
 requestPlayPresentation(mode,now.title||'',now.subtitle||'');
 if(MAC_DESKTOP)window.dispatchEvent(new CustomEvent(MAC_PLAYER_EXPAND_EVENT,{detail:{fullscreen:true}}));
 else c.go('player');
}

function PlayPresentationChoices({disabled,onSelect,onBack,showShuffleControls=false,energyAvailable=true,onArtistShuffle,oneSongPerArtist=false,target}:{disabled:boolean;onSelect:(mode:PlayPresentation,minutes?:number)=>void;onBack:()=>void;showShuffleControls?:boolean;energyAvailable?:boolean;onArtistShuffle?:(minutes?:number)=>void;oneSongPerArtist?:boolean;target?:QueueReplacementTarget}) {
 const shufflePrefs=useSyncExternalStore(subscribeShufflePreferences,readShufflePreferences,readShufflePreferences);
 const [editing,setEditing]=useState(false);
 const [editingEnergy,setEditingEnergy]=useState(false);
 const [minutes,setMinutes]=useState('');
 const value=minutes.trim()?Number(minutes):undefined;
 const invalid=value!==undefined&&(!Number.isFinite(value)||value<1||value>1440||!Number.isInteger(value));
 const resolvedTarget=(modeOverride?:string):QueueReplacementTarget|undefined=>{
  const base=target?{...target}:{};
  if(modeOverride)base.mode=modeOverride;
  if(value!==undefined)base.minutes=value;
  return (base.title||base.mode||base.trackCount||base.durationSec||base.minutes)?base:undefined;
 };
 const select=(mode:PlayPresentation)=>{
  if(invalid)return;
  const labelMode=mode==='lyrics'?(target?.mode&&target.mode!=='Phát'?`${target.mode} + Lyrics`:'Phát + Lyrics'):target?.mode;
  void runQueueReplacement(nativePlayerSnapshot().state,()=>onSelect(mode,value),resolvedTarget(labelMode));
 };
 const energyEnabled=energyAvailable&&shufflePrefs.strategy==='smart';
 const energyLabel=shufflePrefs.strategy!=='smart'?'Dẫn nhịp năng lượng (chỉ áp dụng cho Smart Shuffle)'
   :!energyAvailable?'Dẫn nhịp năng lượng (cần ít nhất 3 bài có waveform NAS)'
   :shufflePrefs.energyArc==='arc'?'Dẫn nhịp: Vòng cung'
   :shufflePrefs.energyArc==='buildUp'?'Dẫn nhịp: Tăng dần'
   :shufflePrefs.energyArc==='windDown'?'Dẫn nhịp: Êm dần'
   :'Dẫn nhịp năng lượng (NAS Waveform)';
 const energyTitle=shufflePrefs.strategy!=='smart'?'Chỉ áp dụng cho Smart Shuffle'
   :!energyAvailable?'Cần ít nhất 3 bài có waveform NAS'
   :shufflePrefs.energyArc==='arc'?'Năng lượng: Vòng cung'
   :shufflePrefs.energyArc==='buildUp'?'Năng lượng: Tăng dần'
   :shufflePrefs.energyArc==='windDown'?'Năng lượng: Êm dần'
   :'Dẫn nhịp năng lượng (NAS)';
 const toggleDuration=()=>{setEditing(v=>{if(!v)setEditingEnergy(false);return !v;});};
 const toggleEnergy=()=>{if(!energyEnabled)return;setEditingEnergy(v=>{if(!v)setEditing(false);return !v;});};
 return <div className="shortcut-play-options has-duration" role="group" aria-label="Chọn cách phát">
  <button type="button" onClick={onBack} aria-label="Quay lại các nút phát" title="Quay lại">←</button>
  <button type="button" disabled={disabled} onClick={toggleDuration} aria-label="Giới hạn số phút nghe" aria-expanded={editing} title="Giới hạn số phút nghe">{value&&!invalid?<span>{value}′</span>:<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.6"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>}</button>
  {showShuffleControls&&<button type="button" disabled={disabled||invalid||!energyEnabled} className={`shortcut-energy-arc-btn${energyEnabled&&(shufflePrefs.energyArc!=='off'||editingEnergy)?' is-active':''}`} aria-pressed={energyEnabled&&shufflePrefs.energyArc!=='off'} aria-expanded={energyEnabled&&editingEnergy} aria-label={energyLabel} title={energyTitle} onClick={toggleEnergy}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12c1.8-6 3.7-6 5.5 0s3.7 6 5.5 0 3.7-6 5.5 0 2.2 3.5 3.5 0"/></svg></button>}
  {onArtistShuffle&&<button type="button" disabled={disabled||invalid} aria-label={oneSongPerArtist?'Shuffle thường':'Shuffle · mỗi nghệ sĩ 1 bài'} title={oneSongPerArtist?'Shuffle thường':'Shuffle · mỗi nghệ sĩ 1 bài'} onClick={()=>void runQueueReplacement(nativePlayerSnapshot().state,()=>onArtistShuffle(value),resolvedTarget(oneSongPerArtist?'Shuffle':'Mỗi nghệ sĩ 1 bài'))}><ShortcutActionIcon kind={oneSongPerArtist?'shuffle':'artistShuffle'}/></button>}
  {!showShuffleControls&&<button type="button" disabled={disabled||invalid} onClick={()=>select('lyrics')} aria-label="Phát và mở Now Playing + lyrics" title="Phát và mở Now Playing + lyrics"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16M4 10h12M4 15h16M4 20h10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>}
  {editing&&<div className="shortcut-duration-editor">
    <label>Phút nghe<input autoFocus type="number" inputMode="numeric" min="1" max="1440" step="1" value={minutes} placeholder="Không giới hạn" onChange={event=>setMinutes(event.target.value)} aria-invalid={invalid}/></label>
    <button type="button" className="shortcut-duration-play" aria-label="Phát" title="Phát" disabled={disabled||invalid} onClick={()=>select('normal')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7Z" fill="currentColor"/></svg></button>
    {invalid&&<small role="alert">Nhập số nguyên từ 1 đến 1440 phút.</small>}
  </div>}
  {editingEnergy&&energyEnabled&&<div className="shortcut-energy-editor" role="group" aria-label="Chế độ dẫn nhịp năng lượng">
    <div className="shortcut-energy-modes">
      {([['off','Tắt'],['arc','Vòng cung'],['buildUp','Tăng dần'],['windDown','Êm dần']] as const).map(([mode,label])=>
        <button key={mode} type="button" className={`shortcut-energy-mode-pill${shufflePrefs.energyArc===mode?' is-active':''}`} aria-pressed={shufflePrefs.energyArc===mode} onClick={()=>updateShufflePreferences({energyArc:mode})}>{label}</button>
      )}
    </div>
    <button type="button" className="shortcut-duration-play" aria-label="Phát theo dẫn nhịp đã chọn" title="Phát" disabled={disabled||invalid} onClick={()=>select('normal')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7Z" fill="currentColor"/></svg></button>
  </div>}
 </div>;
}

function QueueScopeIcon({all,fullLines=false}:{all:boolean;fullLines?:boolean}) {
  return <svg className="shortcut-queue-scope-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M8 2h12M8 6h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity={all||fullLines?1:.28}/>
    <path d="M8 10h12M8 14h12M8 18h12" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/>
    <path d={all?"m2 7 6 5-6 5Z":"m15 12 6 4-6 4Z"} fill="currentColor"/>
  </svg>;
}
function QueueAppendIcon({all=false,fullLines=false}:{all?:boolean;fullLines?:boolean}) {
  return <svg className="shortcut-queue-scope-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M8 2h12M8 6h12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity={fullLines?1:.28}/>
    <path d="M8 10h12M8 14h12M8 18h12M20 15v7M16.5 18.5h7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/>
  </svg>;
}
function QueueActionCount({count}:{count?:number}) {
  return count==null?null:<small className="shortcut-queue-action-count" aria-label={`${count} bài`}>{count}</small>;
}

export type EnergySource =
  | {kind:'tracks';tracks:Array<{artist?:string;title?:string}>}
  | {kind:'playlist';playlistId:string}
  | {kind:'album';artist:string;title:string;library?:any[]};

function resolvePreviewTracks(
  energySource?: EnergySource,
  startIndex = 0,
  skipFirst = false,
  wrap = false,
): QueuePreviewTrack[] | undefined {
  let list: QueuePreviewTrack[] = [];
  if (energySource?.kind === 'tracks') {
    list = (energySource.tracks || [])
      .map(t => ({ title: String(t?.title || '').trim(), artist: String(t?.artist || '').trim() || undefined }))
      .filter(t => !!t.title);
  } else if (energySource?.kind === 'playlist') {
    const snap = peekPlaylistSnapshot();
    const pl = snap?.playlists.find(p => p.id === energySource.playlistId) || (snap?.bestAlbumPlaylist?.id === energySource.playlistId ? snap.bestAlbumPlaylist : undefined);
    if (pl && snap) {
      list = pl.items
        .map(id => snap.tracks[id])
        .filter(Boolean)
        .map(t => ({ title: String(t!.title || '').trim(), artist: String(t!.artist || t!.albumArtist || '').trim() || undefined }))
        .filter(t => !!t.title);
    }
  } else if (energySource?.kind === 'album') {
    const fold = (v: unknown) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('vi').trim();
    const targetArtist = fold(energySource.artist);
    const targetAlbum = fold(canonicalAlbum(energySource.artist, energySource.title));
    const lib = Array.isArray(energySource.library) ? energySource.library : [];
    list = lib
      .filter((row: any) => fold(row?.albumArtist || row?.album_artist || row?.artist) === targetArtist && fold(canonicalAlbum(row?.albumArtist || row?.album_artist || row?.artist, row?.album)) === targetAlbum)
      .sort((a: any, b: any) => (Number(a?.disc_number ?? a?.discNumber ?? 1) - Number(b?.disc_number ?? b?.discNumber ?? 1)) || (Number(a?.track_number ?? a?.trackNumber ?? 999) - Number(b?.track_number ?? b?.trackNumber ?? 999)))
      .map((row: any) => ({ title: String(row?.title || '').trim(), artist: String(row?.artist || row?.albumArtist || '').trim() || undefined }))
      .filter(t => !!t.title);
  }
  if (list.length <= 1) return undefined;
  const idx = Math.max(0, Math.min(list.length - 1, startIndex));
  const ordered = skipFirst
    ? (wrap ? [...list.slice(idx + 1), ...list.slice(0, idx)] : list.slice(idx + 1))
    : (wrap ? [...list.slice(idx), ...list.slice(0, idx)] : list.slice(idx));
  const sliced = ordered.slice(0, 5);
  return sliced.length ? sliced : undefined;
}

export function FromHereActions({label,count,totalCount=count,disabled,onShuffle,onArtistShuffle,onPlay,onPlayAll,oneSongPerArtist=false,fullQueueLines=false,energySource,startIndex}:{label:ReactNode;count?:number;totalCount?:number;disabled:boolean;onShuffle:(mode?:PlayPresentation,minutes?:number,oldestFirst?:boolean)=>void;onArtistShuffle?:(minutes?:number)=>void;onPlay:(mode?:PlayPresentation,minutes?:number)=>void;onPlayAll?:(mode?:PlayPresentation,minutes?:number)=>void;onLast?:()=>void;oldestFirst?:boolean;oneSongPerArtist?:boolean;fullQueueLines?:boolean;energySource?:EnergySource;startIndex?:number}) {
  const [presentationOptions,setPresentationOptions]=useState<'fromHere'|'all'|'shuffle'|'oldestFirst'|null>(null);
  const [energyAvailable,setEnergyAvailable]=useState<boolean>(false);
  useEffect(()=>{
    if(presentationOptions!=='shuffle')return;
    let active=true;
    void (async()=>{
      const energies=await loadNasWaveformEnergies();
      if(!active)return;
      const keys=Object.keys(energies);
      if(keys.length<3){setEnergyAvailable(false);return;}
      let tracks:Array<{artist?:string;title?:string}>|null=null;
      if(energySource?.kind==='tracks'){
        tracks=energySource.tracks;
      }else if(energySource?.kind==='playlist'){
        const snap=await loadPlaylistSnapshot().catch(()=>null);
        if(!active)return;
        const pl=snap?.playlists.find(p=>p.id===energySource.playlistId);
        tracks=pl?pl.items.map(id=>snap?.tracks[id]).filter(Boolean).map(t=>({artist:t!.artist||t!.albumArtist||'',title:t!.title||''})):[];
      }else if(energySource?.kind==='album'){
        const fold=(v:unknown)=>String(v||'').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').trim();
        const targetArtist=fold(energySource.artist);
        const targetAlbum=fold(canonicalAlbum(energySource.artist,energySource.title));
        const lib=Array.isArray(energySource.library)?energySource.library:[];
        tracks=lib.filter((row:any)=>fold(row?.albumArtist||row?.album_artist||row?.artist)===targetArtist&&fold(canonicalAlbum(row?.albumArtist||row?.album_artist||row?.artist,row?.album))===targetAlbum).map((row:any)=>({artist:row?.artist||row?.albumArtist||'',title:row?.title||''}));
      }
      if(!tracks){setEnergyAvailable(keys.length>=3);return;}
      let matched=0;
      for(const t of tracks){
        const k=`${String(t.artist||'').trim().toLowerCase()}\u001f${String(t.title||'').trim().toLowerCase()}`;
        if(typeof energies[k]==='number'&&++matched>=3)break;
      }
      setEnergyAvailable(matched>=3);
    })();
    return()=>{active=false;};
  },[presentationOptions,energySource]);
  const extractLabelText=(node:ReactNode):string|undefined=>{
    if(typeof node==='string')return node.trim()||undefined;
    if(typeof node==='number')return String(node);
    if(node&&typeof node==='object'&&'props' in node){
      const props=(node as {props?:{name?:unknown;title?:unknown;children?:ReactNode}}).props;
      if(typeof props?.name==='string'&&props.name.trim())return props.name.trim();
      if(typeof props?.title==='string'&&props.title.trim())return props.title.trim();
      if(props?.children!==undefined)return extractLabelText(props.children);
    }
    return undefined;
  };
  const targetTitle=extractLabelText(label);
  const shuffleModeLabel=oneSongPerArtist?'Mỗi nghệ sĩ 1 bài':'Shuffle';
  const presentationModeLabel=presentationOptions==='shuffle'?shuffleModeLabel:presentationOptions==='oldestFirst'?'Lâu chưa nghe':presentationOptions==='fromHere'&&onPlayAll?'Phát từ đây':'Phát';
  const fromHerePreview=useMemo(()=>resolvePreviewTracks(energySource,startIndex??0,false,false),[energySource,startIndex]);
  const playAllPreview=useMemo(()=>resolvePreviewTracks(energySource,startIndex??0,false,true),[energySource,startIndex]);
  const presentationPreview=presentationOptions==='fromHere'?fromHerePreview:presentationOptions==='all'?playAllPreview:undefined;
  return <div className={`shortcut-native-play-row shortcut-from-here-actions${onPlayAll?" has-play-all":""}`}>
    {presentationOptions?<PlayPresentationChoices disabled={disabled} target={{title:targetTitle,mode:presentationModeLabel,trackCount:presentationOptions==='fromHere'?count:totalCount,previewTracks:presentationPreview}} showShuffleControls={presentationOptions==='shuffle'} energyAvailable={energyAvailable} oneSongPerArtist={oneSongPerArtist} onArtistShuffle={presentationOptions==='shuffle'?onArtistShuffle:undefined} onBack={()=>setPresentationOptions(null)} onSelect={(mode,minutes)=>presentationOptions==='shuffle'?onShuffle(mode,minutes,false):presentationOptions==='oldestFirst'?onShuffle(mode,minutes,true):(presentationOptions==='all'?onPlayAll:onPlay)?.(mode,minutes)}/>:<>
      <PlayOptionsButton className="shortcut-icon-action shortcut-from-here-shuffle" disabled={disabled} target={{title:targetTitle,mode:shuffleModeLabel,trackCount:totalCount}} label={oneSongPerArtist?'Xáo trộn · mỗi nghệ sĩ 1 bài':'Xáo trộn phát từ đây'} onPlay={()=>onShuffle('normal',undefined,false)} onOptions={()=>setPresentationOptions('shuffle')}><ShortcutIconLabel label={oneSongPerArtist?'Mỗi nghệ sĩ 1 bài':'Xáo trộn từ đây'} kind={oneSongPerArtist?'artistShuffle':'shuffle'}/><QueueActionCount count={totalCount}/></PlayOptionsButton>
      {onPlayAll&&<PlayOptionsButton className="shortcut-icon-action" disabled={disabled} target={{title:targetTitle,mode:'Phát',trackCount:totalCount,previewTracks:playAllPreview}} label="Phát bài này và toàn danh sách" onPlay={()=>onPlayAll()} onOptions={()=>setPresentationOptions('all')}><QueueScopeIcon all fullLines={fullQueueLines}/><QueueActionCount count={totalCount}/></PlayOptionsButton>}
      <PlayOptionsButton className="shortcut-icon-action" disabled={disabled} target={{title:targetTitle,mode:onPlayAll?'Phát từ đây':'Phát',trackCount:count,previewTracks:fromHerePreview}} label="Phát từ đây" onPlay={()=>onPlay()} onOptions={()=>setPresentationOptions('fromHere')}><QueueFirstPlayIcon fullLines={fullQueueLines}/><QueueActionCount count={count}/></PlayOptionsButton>
      <PlayOptionsButton className="shortcut-icon-action" disabled={disabled} target={{title:targetTitle,mode:'Lâu chưa nghe',trackCount:totalCount}} label="Phát theo Last played" onPlay={()=>onShuffle('normal',undefined,true)} onOptions={()=>setPresentationOptions('oldestFirst')}><ShortcutIconLabel label="Bài lâu chưa nghe trước" kind="oldestFirst"/><QueueActionCount count={totalCount}/></PlayOptionsButton>
    </>}
  </div>;
}

function QueueFirstPlayIcon({fullLines=false}:{fullLines?:boolean}) {
  return <svg className="shortcut-queue-scope-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 2h12M8 6h12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity={fullLines?1:.28}/><path d="M8 10h12M8 14h12M8 18h12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/><path d="m3 7 5 3-5 3Z" fill="currentColor"/></svg>;
}

async function enqueueShortcutTrack(e:ShortcutEntity,action:ShortcutQueueAction,refresh=true):Promise<string> {
  if(e.kind!=='song')throw new Error('Thao tác này chỉ dùng cho bài hát.');
  const rawTarget={persistentId:e.applePid,storeId:e.storeId,catalogUrl:e.catalogUrl,artist:e.artist,title:e.title,album:e.album};
  const [resolved]=MAC_DESKTOP?[rawTarget]:await catalogQueueItems([rawTarget]);
  const target=resolved || rawTarget;
  let ok=false;
  try { ok=await playTrackInNativeApp(target.persistentId || '',action,target); } catch(error) { if(MAC_DESKTOP)throw error; }
  if(!ok&&e.artist&&e.title){
    const result=await loadAppleDetail({kind:'song',artist:e.artist,title:e.title,album:e.album,releaseId:e.releaseId,trackId:e.id});
    const storeId=appleMusicStoreId(result.url);
    if(storeId)ok=await playTrackInNativeApp(target.persistentId || '',action,{...target,storeId,catalogUrl:result.url});
  }
  if(!ok)throw new Error('Chưa có ID Apple Music để thêm bài này.');
  if(refresh)await refreshNativePlayer();
  return action==='next'?'Đã thêm vào phát kế tiếp':action==='after'?'Đã thêm vào Phát sau':'Đã thêm vào cuối hàng chờ';
}

async function openShortcutInMusic(e:ShortcutEntity):Promise<string> {
  if(!e.artist||(e.kind!=='artist'&&!e.title))throw new Error('Item này chưa đủ thông tin để mở trong Music.');
  const localSong={persistentId:e.applePid,artist:e.artist,title:e.title,album:e.album};
  try {
    if(e.kind==='song'&&await openLocalLibraryMusicInNativeApp(localSong))return 'Đang mở trong Music';
    const result=await loadAppleDetail({kind:e.kind,artist:e.artist,title:e.title,album:e.album,releaseId:e.releaseId,trackId:e.id});
    if(await openAppleMusicInNativeApp(result.url))return 'Đang mở trong Music';
    if(BROWSER_PREVIEW){window.open(result.url,'_blank','noopener,noreferrer');return 'Đang mở trong Music';}
    throw new Error('Chưa mở được item này trong Music.');
  } catch(error) {
    if(e.kind==='song'&&await openLocalLibraryMusicInNativeApp(localSong,false))return 'Đang mở trong Music';
    throw error;
  }
}

/** Clone a DOM target so rows/cards retain their layout and ordinary tap behavior. */
export function ShortcutTarget({entity,children,tapMenu=false,doubleTap,artworkPreview=false}:{entity:ShortcutEntity;children:ReactElement<any>;tapMenu?:boolean;doubleTap?:()=>void;artworkPreview?:boolean}) {
  const context=useContext(ShortcutContext);
  const preview=useArtworkPreview();
  const artworkTarget=useRef<HTMLElement|null>(null);
  const selectionScope=useListSectionKey();
  const latest=useRef((_anchor?:ShortcutMenuAnchor)=>{}); latest.current=(anchor)=>context?.open(entity,anchor,selectionScope);
  const latestDetail=useRef(()=>{}); latestDetail.current=()=>context?.detail(entity);
  const latestFromHere=useRef(()=>{}); latestFromHere.current=()=>context?.fromHere(entity);
  const latestDoubleTap=useRef(()=>{}); latestDoubleTap.current=doubleTap || latestFromHere.current;
  const latestEnqueue=useRef((_action:ShortcutQueueAction)=>{}); latestEnqueue.current=(action)=>context?.enqueue(entity,action);
  const latestGoArtist=useRef(()=>{}); latestGoArtist.current=()=>context?.goArtist(entity);
  const latestGoAlbum=useRef(()=>{}); latestGoAlbum.current=()=>context?.goAlbum(entity);
  const latestViewPlaylists=useRef(()=>{}); latestViewPlaylists.current=()=>context?.viewPlaylists(entity);
  const latestOpenMusic=useRef(()=>{}); latestOpenMusic.current=()=>context?.openMusic(entity);
  const longPressTriggered=useRef(false);
  const pressedSongCopy=useRef(false);
  const pendingTap=useRef<number|null>(null);
  const pointerAnchor=useRef<ShortcutMenuAnchor|null>(null);
  const latestLongPress=useRef(()=>{}); latestLongPress.current=()=>{
    longPressTriggered.current=true;
    if(artworkPreview&&preview.show(artworkTarget.current))return;
    if(pressedSongCopy.current&&entity.kind==='song'){context?.startSelection(entity,selectionScope);return;}
    latest.current(MAC_DESKTOP?pointerAnchor.current || undefined:undefined);
  };
  const gesture=useRef<ReturnType<typeof longPress>>();
  if(!gesture.current)gesture.current=longPress(()=>latestLongPress.current());
  useEffect(()=>{
    if(!artworkPreview)return;
    const cancel=()=>gesture.current?.cancel();
    window.addEventListener('scroll',cancel,true);
    return()=>window.removeEventListener('scroll',cancel,true);
  },[artworkPreview]);
  const key=shortcutKey(entity), old=children.props;
  const selected=!!context?.selectedKeys.has(key);
  const selectable=!!context?.canSelect(entity,selectionScope);
  useEffect(()=>context?.registerSelectionEntity(key,entity,selectionScope),[context?.registerSelectionEntity,key,entity,selectionScope]);
  useEffect(()=>{
    const onMiniPlayerScrubStart=(event:Event)=>{
      const detail=(event as CustomEvent<{key?:string}>).detail;
      if(detail?.key!==key)return;
      gesture.current?.cancel();
      gesture.current?.blockClick();
      if(pendingTap.current!=null){window.clearTimeout(pendingTap.current);pendingTap.current=null;}
    };
    window.addEventListener('mini-player-scrub-start',onMiniPlayerScrubStart);
    return ()=>{
      window.removeEventListener('mini-player-scrub-start',onMiniPlayerScrubStart);
      gesture.current?.cancel();
      if(pendingTap.current!=null)window.clearTimeout(pendingTap.current);
    };
  },[key]);
  useEffect(()=>{
    const onItemGesture=(event:Event)=>{
      const detail=(event as CustomEvent<{action?:string;key?:string}>).detail;
      const action=detail?.action;
      if(!action || detail.key !== key)return;
      if(action==='item-open-menu')latest.current();
      else if(action==='item-play-from-here')latestFromHere.current();
      else if(action==='item-play-next')latestEnqueue.current('next');
      else if(action==='item-play-after')latestEnqueue.current('after');
      else if(action==='item-play-last')latestEnqueue.current('last');
      else if(action==='item-go-artist')latestGoArtist.current();
      else if(action==='item-go-album')latestGoAlbum.current();
      else if(action==='item-view-playlists')latestViewPlaylists.current();
      else if(action==='item-open-music')latestOpenMusic.current();
    };
    window.addEventListener('gesture-item-action',onItemGesture);
    return()=>window.removeEventListener('gesture-item-action',onItemGesture);
  },[key]);
  const targetProps = {
    'data-shortcut-key':key,
    tabIndex:old.tabIndex ?? 0,
    'aria-haspopup':'dialog',
    className:[old.className,'shortcut-target',context?.focusKey===key?'shortcut-highlight':'',context?.selectionMode&&selectable?'bulk-selection-target':'',selected?'is-bulk-selected':''].filter(Boolean).join(' '),
    'aria-selected':context?.selectionMode&&selectable?selected:undefined,
    style:old.style,
    onPointerDown:(e:React.PointerEvent)=>{
      artworkTarget.current=e.currentTarget as HTMLElement;
      pressedSongCopy.current=!!(e.target as Element)?.closest?.('.song-copy');
      longPressTriggered.current=false;pointerAnchor.current={x:e.clientX,y:e.clientY};old.onPointerDown?.(e);if(e.defaultPrevented)return;
      if(MAC_DESKTOP&&e.button===2){
        e.stopPropagation();gesture.current!.blockClick();
        return;
      }
      if(!e.isPrimary || e.button!==0){gesture.current!.cancel();return;}
      e.stopPropagation();
      if(MAC_DESKTOP&&!artworkPreview){if(e.metaKey||e.shiftKey)e.preventDefault();gesture.current!.cancel();return;}
      gesture.current!.start(e.clientX,e.clientY);
    },
    onPointerMove:(e:React.PointerEvent)=>{
      gesture.current!.move(e.clientX,e.clientY);old.onPointerMove?.(e);
    },
    onPointerUp:(e:React.PointerEvent)=>{
      gesture.current!.end();old.onPointerUp?.(e);
    },
    onPointerCancel:()=>gesture.current!.cancel(),
    onPointerLeave:()=>gesture.current!.cancel(),
    onClickCapture:(e:React.MouseEvent)=>{
      if((e.target as Element)?.closest?.('[data-shortcut-action]'))return;
      const owner=(e.target as Element)?.closest?.('[data-shortcut-key]');
      if(owner!==e.currentTarget){old.onClickCapture?.(e);return;}
      if(gesture.current!.consumeClick()){e.preventDefault();e.stopPropagation();return;}
      if(MAC_DESKTOP&&entity.kind==='song'&&selectable&&(e.metaKey||e.shiftKey)){
        e.preventDefault();e.stopPropagation();
        if(pendingTap.current!=null){window.clearTimeout(pendingTap.current);pendingTap.current=null;}
        if(e.shiftKey)context?.selectRange(entity,selectionScope);
        else context?.toggleSelection(entity,selectionScope);
        return;
      }
      if(context?.selectionMode&&selectable){
        e.preventDefault();e.stopPropagation();
        if(pendingTap.current!=null){window.clearTimeout(pendingTap.current);pendingTap.current=null;}
        context.toggleSelection(entity,selectionScope);
        return;
      }
      e.preventDefault();e.stopPropagation();
      const isSongRow=entity.kind==='song'&&e.currentTarget.classList.contains('song-row');
      const singleTap=()=>{
        const target=e.target as Element;
        if(isSongRow){
          if(target.closest('.song-artwork')){latest.current(MAC_DESKTOP?pointerAnchor.current || undefined:undefined);return;}
          if(target.closest('.song-copy')){latestDetail.current();return;}
        }
        if(tapMenu)latest.current(MAC_DESKTOP?pointerAnchor.current || undefined:undefined);
        else if(old.onClick)old.onClick(e);else latestDetail.current();
      };
      if(entity.kind!=='song'){singleTap();return;}
      if(pendingTap.current!=null){
        window.clearTimeout(pendingTap.current);
        pendingTap.current=null;
        latestDoubleTap.current();
        return;
      }
      e.persist();
      pendingTap.current=window.setTimeout(()=>{
        pendingTap.current=null;
        singleTap();
      },240);
    },
    onDoubleClick:(e:React.MouseEvent)=>{e.preventDefault();e.stopPropagation();},
    onContextMenu:(e:React.MouseEvent)=>{
      e.preventDefault();e.stopPropagation();gesture.current!.blockClick();
      if(MAC_DESKTOP){
        if(longPressTriggered.current)return;
        longPressTriggered.current=true;
        pointerAnchor.current={x:e.clientX,y:e.clientY};
        latest.current(pointerAnchor.current);
        return;
      }
      if(!longPressTriggered.current)latestLongPress.current();
    },
    onDragStart:(e:React.DragEvent)=>e.preventDefault(),
    onKeyDown:(e:React.KeyboardEvent)=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();e.stopPropagation();latest.current();}else old.onKeyDown?.(e);},
  };
  return <>{cloneElement(children,targetProps)}{preview.modal}</>;
}

type IncludedPlaylist=Playlist&{allTimeRank?:number;rankRow?:PlaylistRankRow};
type PlaylistDialog = {mode:'included';entity:ShortcutEntity}|{mode:'loved'};

function IncludedPlaylistRow({playlist,onMenu,onOpen}:{playlist:IncludedPlaylist;onMenu:()=>void;onOpen:()=>void}) {
  useSyncExternalStore(subscribePlaylistCovers,playlistCoverSnapshot,playlistCoverSnapshot);
  useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
  const cover=fixedPlaylistCover(playlist),rank=playlist.rankRow;
  const count=rank?.metadata.find(item=>item.title==='Số bài') || {title:'Số bài',text:`${vn(playlist.items.length)}♪`,tone:'gray'} as MetaItem;
  const score=rank?.metadata.find(item=>item.title==='Điểm ranking') || rank?.metadata.find(item=>item.title==='Điểm tham khảo');
  const lastPlayed=rank?.metadata.find(item=>item.title==='Lần nghe cuối');
  const visibleMetadata=[count,...(score?[score]:[])];
  return <ShortcutMenuLink className="included-playlists-row" onMenu={onMenu} onOpen={onOpen}>
    <span className="shortcut-playlist-included-artwork" aria-hidden="true">
      {cover?<img src={cover} alt="" loading="lazy" decoding="async"/>:<span className="shortcut-playlist-included-artwork-placeholder"/>}
      {rank&&<PlaylistRankBadge rank={rank}/>} 
    </span>
    <span className="shortcut-playlist-included-copy"><strong><PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/></strong><MusicMetadata items={visibleMetadata}/></span>
    <span className="shortcut-playlist-included-last">{lastPlayed&&<MusicMetadata items={[lastPlayed]}/>}</span>
  </ShortcutMenuLink>;
}

function PlaylistListDialog({dialog,c,vm,close}:{dialog:PlaylistDialog;c:Ctx;vm?:VM|null;close:()=>void}) {
  const portalTarget=usePanePortalTarget();
  const [playlists,setPlaylists]=useState<IncludedPlaylist[]|null>(null);
  const [error,setError]=useState(false);
  const [playlistMenu,setPlaylistMenu]=useState<Playlist|null>(null);
  const entity=dialog.mode==='included'?dialog.entity:null;
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const overflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    return()=>{document.body.style.overflow=overflow;if(previous?.isConnected)previous.focus({preventScroll:true});};
  },[]);
  useEffect(()=>{
    let live=true;
    setPlaylists(null);setError(false);
    loadPlaylistSnapshot().then(data=>{
      if(!live)return;
      const rankLibrary=vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary;
      const matches=entity
        ? playlistsContainingTrack(data,{title:entity.title,artist:entity.artist,album:entity.album,albumArtist:entity.albumArtist,persistentId:entity.applePid})
        : data.playlists.filter(playlist=>playlist.favourite||playlist.favorite);
      const ranks=buildPlaylistRankRows(data,rankLibrary,data.playlists.length,readPlaylistRankExcludes());
      const rankById=new Map(ranks.map(row=>[row.id,row]));
      setPlaylists(sortIncludedPlaylists(matches).map(playlist=>{const rankRow=rankById.get(playlist.id);return {...playlist,allTimeRank:rankRow?.rank,rankRow};}));
    }).catch(()=>{if(live){setPlaylists([]);setError(true);}});
    return()=>{live=false;};
  },[dialog.mode,entity?.album,entity?.albumArtist,entity?.applePid,entity?.artist,entity?.title,vm?.nowPlayingLibrary,vm?.playlistLibrary]);
  const openPlaylist=(playlist:Playlist)=>{close();c.go('playlist',playlist.id);};
  const title=dialog.mode==='loved'?'Loved playlist':'Playlist chứa bài';
  const subtitle=dialog.mode==='loved'?'Các playlist đã đánh dấu Loved':entity?.title || '';
  const empty=dialog.mode==='loved'?'Chưa có playlist Loved.':'Không có trong playlist nào.';
  const playlistMenuExcludedIds=playlistMenu
    ? dislikedPersistentIds(vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary || [])
      .filter(id=>new Set(playlistMenu.items.map(persistentIdKey)).has(persistentIdKey(id)))
    : [];
  return createPortal(
    <div className="included-playlists-backdrop" role="presentation" onClick={event=>{if(event.target===event.currentTarget)close();}}>
      <div className="included-playlists-dialog" role="dialog" aria-modal="true" aria-labelledby="included-playlists-title">
        <div className="included-playlists-handle" aria-hidden="true" />
        <div className="included-playlists-header">
          <div><h2 id="included-playlists-title">{title}</h2><p className="ell">{subtitle}</p></div>
          <button type="button" className="included-playlists-close" aria-label="Đóng" aria-description="Đóng" onClick={close}>×</button>
        </div>
        <div className="included-playlists-list">
          {playlists===null?<div className="shortcut-playlist-included-status" role="status">Đang tải playlist…</div>
            :error?<div className="shortcut-playlist-included-status" role="status">Chưa tải được danh sách playlist.</div>
            :playlists.length===0?<div className="shortcut-playlist-included-status">{empty}</div>
            :playlists.map(playlist=><IncludedPlaylistRow key={playlist.id} playlist={playlist} onMenu={()=>setPlaylistMenu(playlist)} onOpen={()=>openPlaylist(playlist)}/>)}
        </div>
        {playlistMenu&&<PlaylistShortcutSheet library={vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary} playlist={playlistMenu} artwork={vm?.playlistArtwork || {}} excludedIds={playlistMenuExcludedIds} c={c} back={()=>setPlaylistMenu(null)} close={close}/>}
      </div>
    </div>,portalTarget,
  );
}

export function ShortcutProvider({c,vm,children}:{c:Ctx;vm?:VM|null;children:ReactNode}) {
  const [entities,setEntities]=useState<ShortcutEntity[]>([]);
  const [menuEntry,setMenuEntry]=useState<'slide'|'fade'>('slide');
  const [menuAnchor,setMenuAnchor]=useState<ShortcutMenuAnchor|null>(null);
  const [menuSelectionScope,setMenuSelectionScope]=useState<string|null>(null);
  const [playlistDialog,setPlaylistDialog]=useState<PlaylistDialog|null>(null);
  const [selected,setSelected]=useState<Map<string,ShortcutEntity>>(()=>new Map());
  const [emptyReviewSelection,setEmptyReviewSelection]=useState(false);
  const [emptySongSelection,setEmptySongSelection]=useState(false);
  const [selectionScope,setSelectionScope]=useState<string|null>(null);
  const [bulkBusy,setBulkBusy]=useState<ShortcutQueueAction|'play'|'delete'|'weight'|'merge-plays'|'delete-plays'|'confirm-plays'|null>(null);
  const [bulkWeightOpen,setBulkWeightOpen]=useState(false);
  const fromHereBusy=useRef(new Set<string>());
  const enqueueBusy=useRef(new Set<string>());
  const openMusicBusy=useRef(new Set<string>());
  const selectionAnchor=useRef<{key:string;scope:string|null}|null>(null);
  const registeredSelectionEntities=useRef(new Map<string,Map<string,ShortcutEntity>>());
  const registerSelectionEntity=useCallback((key:string,item:ShortcutEntity,scope?:string|null)=>{
    const scopeKey=scope || '';
    let entries=registeredSelectionEntities.current.get(scopeKey);
    if(!entries){entries=new Map();registeredSelectionEntities.current.set(scopeKey,entries);}
    entries.set(key,item);
    setSelected(current=>refreshSelectedPlay(current,item) as Map<string,ShortcutEntity>);
    return()=>{
      const current=registeredSelectionEntities.current.get(scopeKey);
      if(current?.get(key)===item)current.delete(key);
      if(current?.size===0)registeredSelectionEntities.current.delete(scopeKey);
    };
  },[]);
  const entity=entities[entities.length-1] || null;
  useEffect(()=>{selectionAnchor.current=null;setPlaylistDialog(null);setEntities([]);setMenuAnchor(null);setMenuSelectionScope(null);setSelected(new Map());setEmptyReviewSelection(false);setEmptySongSelection(false);setSelectionScope(null);setBulkWeightOpen(false);},[c.screen,c.id]);
  const detail=(item:ShortcutEntity)=>{
    if(item.actionsOnly)return;
    if(item.detail)item.detail();
    else if(item.kind==='album'&&item.artist&&item.title)c.go('album',albumId(item.artist,item.title));
    else if(item.kind==='artist'&&item.artist)c.go('artist',item.artist);
    else if(item.kind==='song'&&item.id)c.go('song',item.id);
    if(item.kind==='song'&&item.id)c.set(()=>({songDetailOrigin:songDetailOrigin(item,item.id!)}));
  };
  const fromHere=(item:ShortcutEntity)=>{
    const key=shortcutKey(item);
    if(fromHereBusy.current.has(key))return;
    fromHereBusy.current.add(key);
    void playShortcutFromHere(item,vm).then(c.ptoast).catch(error=>{
      c.ptoast(error instanceof Error?error.message:'Chưa điều khiển được Apple Music.');
    }).finally(()=>fromHereBusy.current.delete(key));
  };
  const enqueue=(item:ShortcutEntity,action:ShortcutQueueAction)=>{
    const key=`${shortcutKey(item)}:${action}`;
    if(enqueueBusy.current.has(key))return;
    enqueueBusy.current.add(key);
    void enqueueShortcutTrack(item,action).then(c.ptoast).catch(error=>{
      c.ptoast(error instanceof Error?error.message:'Chưa thêm được bài vào hàng chờ.');
    }).finally(()=>enqueueBusy.current.delete(key));
  };
  const toggleSelection=(item:ShortcutEntity,scope?:string|null)=>{
    if(item.kind!=='song')return;
    if(selected.size&&selectionScope!==(scope || null))return;
    if(item.disliked&&!item.reconciliationReview){c.ptoast('Bài hát này đang bị loại khỏi hàng chờ.');return;}
    selectionAnchor.current={key:shortcutKey(item),scope:scope || null};
    if(emptyReviewSelection)setEmptyReviewSelection(false);
    if(emptySongSelection)setEmptySongSelection(false);
    if(!selected.size)setSelectionScope(scope || null);
    const key=shortcutKey(item),removingLast=selected.size===1&&selected.has(key),mode=shortcutSelectionMode(item);
    if(removingLast){
      setEmptyReviewSelection(false);setEmptySongSelection(false);setSelectionScope(null);setBulkWeightOpen(false);
    }
    setSelected(current=>{
      const next=new Map(current);
      if(next.has(key))next.delete(key);else next.set(key,item);
      return next;
    });
  };
  const startSelection=(item:ShortcutEntity,scope?:string|null)=>{
    selectionAnchor.current={key:shortcutKey(item),scope:scope || null};
    setEntities([]);setMenuAnchor(null);
    setEmptyReviewSelection(false);
    setEmptySongSelection(false);
    setSelectionScope(scope || null);
    setSelected(new Map([[shortcutKey(item),item]]));
  };
  const selectRange=(item:ShortcutEntity,scope?:string|null)=>{
    if(!canSelect(item,scope)||item.kind!=='song')return;
    const scopeKey=scope || null, key=shortcutKey(item), anchor=selectionAnchor.current;
    const entries=registeredSelectionEntities.current.get(scope || '');
    const ordered=Array.from(document.querySelectorAll<HTMLElement>(item.queueContext?.kind==='nativeQueue'?'.native-queue-row[data-queue-zone="upcoming"] [data-shortcut-key]':item.historySelectable?'.native-queue-row[data-queue-zone="history"] [data-shortcut-key]':'.screen-foreground [data-shortcut-key]'))
      .map(el=>el.dataset.shortcutKey || '').filter(k=>entries?.has(k));
    const keys=selectionRange(ordered,anchor?.scope===scopeKey?anchor.key:undefined,key);
    const next=new Map<string,ShortcutEntity>();
    for(const k of keys){const row=entries?.get(k);if(row&&canSelect(row,scope)&&(!row.disliked||row.reconciliationReview))next.set(k,row);}
    if(!next.size)return;
    if(!anchor||anchor.scope!==scopeKey||!ordered.includes(anchor.key))selectionAnchor.current={key,scope:scopeKey};
    setEntities([]);setMenuAnchor(null);setEmptyReviewSelection(false);setEmptySongSelection(false);
    setSelectionScope(scopeKey);setSelected(next);
  };
  const selectedInDisplayOrder=()=>{
    const domOrder=new Map(Array.from(document.querySelectorAll<HTMLElement>('.screen-foreground [data-shortcut-key]')).map((element,index)=>[element.dataset.shortcutKey || '',index]));
    return Array.from(selected.entries()).sort(([a],[b])=>(domOrder.get(a)??Number.MAX_SAFE_INTEGER)-(domOrder.get(b)??Number.MAX_SAFE_INTEGER));
  };
  const enqueueSelected=async(action:ShortcutQueueAction)=>{
    if(bulkBusy||!selected.size)return;
    setBulkBusy(action);
    const ordered=selectedInDisplayOrder();
    const pending=action==='next'?[...ordered].reverse():ordered;
    const failed=new Map<string,ShortcutEntity>();
    let added=0;
    for(const [key,item] of pending){
      try{await enqueueShortcutTrack(item,action,false);added++;}
      catch{failed.set(key,item);}
    }
    if(added)await refreshNativePlayer().catch(()=>{});
    setSelected(failed);
    const label=action==='next'?'phát kế tiếp':action==='after'?'Phát sau':'cuối hàng chờ';
    if(!added)c.ptoast('Chưa thêm được các bài đã chọn vào hàng chờ.');
    else if(failed.size)c.ptoast(`Đã thêm ${added} bài vào ${label}; còn ${failed.size} bài chưa thêm được.`);
    else c.ptoast(`Đã thêm ${added} bài vào ${label}.`);
    setBulkBusy(null);
  };
  const playSelected=async(shuffle=false)=>{
    if(bulkBusy||!selected.size)return;
    setBulkBusy('play');
    try {
      const currentPlayerState=nativePlayerSnapshot().state;
      const selectedList=selectedInDisplayOrder();
      const selectedDurSec=selectedList.reduce((sum,[,item])=>sum+Math.max(0,Number(item.durationSeconds||0)),0);
      if(hasUnfinishedQueue(currentPlayerState)&&!await confirmQueueReplacement(currentPlayerState,{title:'Các bài đã chọn',mode:shuffle?'Shuffle':'Phát',trackCount:selectedList.length,durationSec:selectedDurSec||undefined,previewTracks:!shuffle&&selectedList.length>1?selectedList.slice(0,5).map(([,item])=>({title:item.title,artist:item.artist})):undefined}))return;
      const items=selectedInDisplayOrder().map(([,item])=>item.queueContext?.kind==='nativeQueue'
        ? item.queueContext.items[item.queueContext.index] || {persistentId:item.applePid,storeId:item.storeId,catalogUrl:item.catalogUrl,artist:item.artist,title:item.title,album:item.album}
        : {persistentId:item.applePid,storeId:item.storeId,catalogUrl:item.catalogUrl,artist:item.artist,title:item.title,album:item.album});
      const playable=await catalogQueueItems(items);
      if(!playable.length||!await playSectionFromHereInNativeApp(shuffle?shuffleListeningPlanSongs(playable):playable,0,shuffle?'shuffle':'play',undefined,true))throw new Error('Chưa phát được các bài đã chọn.');
      await refreshNativePlayer().catch(()=>{});
      setSelected(new Map());
      c.ptoast(`Đang phát ${playable.length} bài đã chọn.`);
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa phát được các bài đã chọn.');
    } finally { setBulkBusy(null); }
  };
  const queueSelection=selected.size>0&&Array.from(selected.values()).every(item=>item.queueContext?.kind==='nativeQueue');
  const reviewSelection=selected.size>0&&Array.from(selected.values()).every(item=>item.reconciliationReview&&!!item.playRecordId);
  const bulkRankable=!queueSelection&&Array.from(selected.values()).some(item=>!!item.id);
  const setSelectedSongWeight=async(value:number|'stop'|'no-rating')=>{
    if(bulkBusy||!bulkRankable)return;
    const songs=[...new Map(Array.from(selected.values()).filter(item=>!!item.id).map(item=>[item.id,item])).values()];
    if(!songs.length)return;
    setBulkBusy('weight');
    let updated=0;
    for(const item of songs){
      const payload=value==='stop'?{track_id:item.id,stop_rating:true}:value==='no-rating'?{track_id:item.id,no_rating:true}:{track_id:item.id,weight:value};
      const response=await postJson('/settings/song-ranking',payload);
      if(response.status===200)updated++;
    }
    setBulkBusy(null);
    invalidate(()=>true);
    const label=value==='stop'?'Stop':value==='no-rating'?'No rating':rankWeightDivisorLabel(value);
    c.ptoast(updated===songs.length?`Đã đặt ${label} cho ${updated} bài.`:`Đã đặt ${label} cho ${updated}/${songs.length} bài.`);
  };
  const deleteSelected=async()=>{
    if(bulkBusy||!queueSelection)return;
    const indexes=Array.from(new Set(Array.from(selected.values()).map(item=>item.queueContext?.kind==='nativeQueue'?item.queueContext.index:-1).filter(index=>index>=0))).sort((a,b)=>b-a);
    if(!indexes.length)return;
    setBulkBusy('delete');
    try {
      await removeNativeQueueItems(indexes);
      await refreshNativePlayer().catch(()=>{});
      setSelected(new Map());
      c.ptoast(`Đã xoá ${indexes.length} bài khỏi hàng chờ.`);
    } catch(error) {
      await refreshNativePlayer().catch(()=>{});
      setSelected(new Map());
      c.ptoast(error instanceof Error?error.message:'Chưa xoá được các bài đã chọn khỏi hàng chờ.');
    } finally { setBulkBusy(null); }
  };
  const reviewSelectedPlays=async(action:'confirm'|'merge')=>{
    if(bulkBusy||!reviewSelection||(action==='merge'&&selected.size!==2))return;
    const items=Array.from(selected.values());
    const overlay=beginReconciliationOverlay(action,items);
    setBulkBusy(action==='merge'?'merge-plays':'confirm-plays');
    const response=await reconcilePlayRecords(action,items.map(item=>item.playRecordId));
    setBulkBusy(null);
    const outcome=reconciliationOutcome(response);
    if(outcome==='rejected'){rollbackReconciliationOverlay(overlay);c.ptoast(response.data?.error||'Chưa đối soát được lượt đã chọn.');}
    else if(outcome==='accepted'){commitReconciliationOverlay(overlay,response.data);setSelected(new Map());c.ptoast(action==='merge'?'Đã gộp thành một lượt.':'Đã xác nhận.');}
    else c.ptoast('Đang chờ xác nhận từ server.');
    invalidate(path=>path.startsWith('/recent')||path.startsWith('/plays/reconciliation'));
  };
  const deleteSelectedPlays=async()=>{
    if(bulkBusy||!reviewSelection)return;
    const items=Array.from(selected.values());
    const confirmed=window.confirm(`Xoá ${items.length} lượt khỏi thống kê? Dữ liệu trong Apple Music không bị xoá.`);
    if(!confirmed)return;
    const overlay=beginReconciliationOverlay('delete',items);
    invalidate(path=>path.startsWith('/recent')||path.startsWith('/plays/reconciliation'));
    setBulkBusy('delete-plays');
    const response=await reconcilePlayRecords('delete',items.map(item=>item.playRecordId));
    setBulkBusy(null);
    const outcome=reconciliationOutcome(response);
    if(outcome==='rejected'){rollbackReconciliationOverlay(overlay);invalidate(path=>path.startsWith('/recent')||path.startsWith('/plays/reconciliation'));c.ptoast('Chưa xoá được các lượt đã chọn khỏi thống kê.');return;}
    if(outcome==='uncertain'){invalidate(path=>path.startsWith('/recent')||path.startsWith('/plays/reconciliation'));c.ptoast('Đang chờ xác nhận xoá; dữ liệu sẽ tự đối chiếu.');return;}
    forgetAcceptedNativeCompletedPlays(items.map(item=>item.reconciliationNativeEventId));
    commitReconciliationOverlay(overlay,response.data);
    setSelected(new Map());
    invalidate(path=>path.startsWith('/recent')||path.startsWith('/plays/reconciliation'));
    c.ptoast(`Đã xoá ${Number(response.data?.deleted)||items.length} lượt khỏi thống kê.`);
  };
  useEffect(()=>{
    if(!selected.size&&!emptyReviewSelection&&!emptySongSelection)return;
    const keydown=(event:globalThis.KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();setSelected(new Map());setEmptyReviewSelection(false);setEmptySongSelection(false);}};
    window.addEventListener('keydown',keydown);
    return()=>window.removeEventListener('keydown',keydown);
  },[selected.size,emptyReviewSelection,emptySongSelection]);
  const goArtist=(item:ShortcutEntity)=>{if(item.artist)c.go('artist',item.artist);};
  const goAlbum=(item:ShortcutEntity)=>{
    if(item.goAlbum){item.goAlbum();return;}
    if(item.album)c.go('album',albumId(item.albumArtist||item.artist,item.album));
  };
  const viewPlaylists=(item:ShortcutEntity)=>{
    if(item.kind!=='song')return;
    setEntities([]);
    setPlaylistDialog({mode:'included',entity:item});
  };
  const openMusic=(item:ShortcutEntity)=>{
    const key=shortcutKey(item);
    if(openMusicBusy.current.has(key))return;
    openMusicBusy.current.add(key);
    void openShortcutInMusic(item).then(c.ptoast).catch(error=>{
      c.ptoast(error instanceof Error?error.message:'Chưa mở được item này trong Music.');
    }).finally(()=>openMusicBusy.current.delete(key));
  };
  const close=()=>{setPlaylistDialog(null);setEntities([]);setMenuAnchor(null);setMenuSelectionScope(null);};
  const iphoneSelection=IOS_APP||(BROWSER_PREVIEW&&!MAC_DESKTOP);
  const selectedValues=Array.from(selected.values());
  const bulkPlanItems=useSyncExternalStore(subscribeListeningPlan,listeningPlanSnapshot,listeningPlanSnapshot);
  const bulkPlanKeys=new Set(bulkPlanItems.map(listeningPlanKey));
  const selectedPlanItems=selectedInDisplayOrder().map(([,item])=>({kind:'song' as const,id:item.outsideLibrary?undefined:item.id,title:item.title,artist:item.artist,album:item.album,applePid:item.applePid,image:item.image,storeId:item.storeId,catalogUrl:item.catalogUrl,outsideLibrary:item.outsideLibrary,durationSeconds:item.durationSeconds}));
  const allSelectedPlanned=selectedPlanItems.length>0&&selectedPlanItems.every(item=>bulkPlanKeys.has(listeningPlanKey(item)));

  const activeSelectionMode=emptyReviewSelection?'review-play':emptySongSelection?'songs':selectedValues[0]?shortcutSelectionMode(selectedValues[0]):undefined;
  const canSelect=(item:ShortcutEntity,scope?:string|null)=>canJoinShortcutSelectionScope(selectionScope,scope || null,selectedValues,item,activeSelectionMode);
  const toggleReviewSelection=(scope?:string|null)=>{
    const next=nextReviewSelectionState(activeSelectionMode);
    setEntities([]);setMenuAnchor(null);setSelected(next.selected);
    setEmptyReviewSelection(next.emptyReviewSelection);
    setEmptySongSelection(false);
    setSelectionScope(next.emptyReviewSelection?scope || null:null);
  };
  return <PlaylistNameProvider library={vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary}><ShortcutContext.Provider value={{open:(item,anchor,scope)=>{setPlaylistDialog(null);setMenuEntry('slide');setMenuAnchor(anchor || null);setMenuSelectionScope(scope || null);setEntities([item]);},detail,fromHere,enqueue,goArtist,goAlbum,viewPlaylists,openMusic,selectionMode:activeSelectionMode,selectedKeys:new Set(selected.keys()),startSelection,toggleReviewSelection,toggleSelection,selectRange,canSelect,registerSelectionEntity,focusKey:c.p.rankFocus?.key}}>
    {children}
    {entity && <ShortcutSheet key={shortcutKey(entity)} entity={entity} c={c} vm={vm} entry={menuEntry} anchor={menuAnchor}
      canBack={entities.length>1} open={item=>{setMenuEntry('fade');setEntities(stack=>[...stack,item]);}}
      back={()=>{setMenuEntry('fade');setEntities(stack=>stack.slice(0,-1));}} close={close} viewPlaylists={viewPlaylists} selectMany={canShowShortcutMultiSelect(entity,{iphoneSelection,macDesktop:MAC_DESKTOP})?()=>startSelection(entity,menuSelectionScope):undefined}/>}
    {playlistDialog&&<PlaylistListDialog dialog={playlistDialog} c={c} vm={vm} close={close}/>}
    {(MAC_DESKTOP||iphoneSelection)&&activeSelectionMode&&(selected.size>0||emptyReviewSelection||emptySongSelection)&&createPortal(<div className="mac-bulk-queue-toolbar" role="toolbar" aria-label={`Đã chọn ${selected.size} ${activeSelectionMode==='review-play'?'lượt nghe':'bài hát'}`}>
      <strong>{selected.size}♪</strong>
      <AddToPlaylist onHold={()=>{
          const values=selectedInDisplayOrder().map(([,item])=>item), context=values[0]?.queueContext;
          if(context?.kind!=='playlist'||values.some(item=>item.queueContext?.kind!=='playlist'||item.queueContext.playlistId!==context.playlistId)){c.ptoast('Chọn các bài trong cùng một playlist để gỡ.');return;}
          requestPlaylistManagement({action:'remove',playlistId:context.playlistId,pids:values.map(item=>item.applePid||''),indices:values.map(item=>item.bonusSource?.sourceIndex??-1),complete:()=>setSelected(new Map())});
        }} disabled={!!bulkBusy||!selected.size} showToolbarLabel={false}
        onOpenPlaylist={playlist=>c.go('playlist',playlist.id)}
        library={vm?.playlistLibrary || vm?.nowPlayingLibrary}
        getTracks={()=>{
          const seen=new Set<string>();
          return selectedInDisplayOrder().flatMap(([,item])=>{
            const key=item.id || item.applePid || item.storeId || JSON.stringify([item.artist,item.title,item.album]);
            if(seen.has(key))return [];
            seen.add(key);
            return [{persistentId:item.applePid,storeId:item.storeId,artist:item.artist,title:item.title,album:item.album}];
          });
        }}/>
      <button type="button" disabled={!!bulkBusy||!selected.size} aria-label={allSelectedPlanned?'Bỏ các bài đã chọn khỏi Muốn nghe':'Thêm các bài đã chọn vào Muốn nghe'} title={allSelectedPlanned?'Bỏ khỏi Muốn nghe':'Thêm vào Muốn nghe'} aria-pressed={allSelectedPlanned} className={allSelectedPlanned?'bulk-plan-saved':''} onClick={()=>{
        if(allSelectedPlanned){removeListeningPlanKeys(new Set(selectedPlanItems.map(listeningPlanKey)));c.ptoast('Đã bỏ các bài đã chọn khỏi Muốn nghe.');}
        else {const count=addListeningPlanItems(selectedPlanItems);c.ptoast(`Đã thêm ${count} bài vào Muốn nghe.`);}
      }}><ShortcutActionIcon kind="saved"/></button>
      {bulkRankable&&<button type="button" className="mac-bulk-rank-weight" disabled={!!bulkBusy} aria-label="Nghe kèm cho các bài đã chọn" aria-description="Nghe kèm" aria-expanded={bulkWeightOpen} onClick={()=>setBulkWeightOpen(open=>!open)}><ShortcutActionIcon kind="weight"/></button>}
      {bulkRankable&&bulkWeightOpen&&<div className="mac-bulk-rank-picker" role="group" aria-label="Hệ số chia lượt nghe cho các bài đã chọn">
        <button type="button" disabled={!!bulkBusy} onClick={()=>void setSelectedSongWeight('no-rating')}>No rating</button>
        <button type="button" disabled={!!bulkBusy} onClick={()=>void setSelectedSongWeight('stop')}>Stop</button>
        {[.25,.5,.75].map(weight=><button key={weight} type="button" disabled={!!bulkBusy} onClick={()=>void setSelectedSongWeight(weight)}>{rankWeightDivisorLabel(weight)}</button>)}
      </div>}
      {activeSelectionMode==='review-play'?<>
        <button type="button" className="recent-review-action recent-review-confirm" disabled={!!bulkBusy||!reviewSelection} onClick={()=>void reviewSelectedPlays('confirm')}>OK</button>
        <button type="button" className="recent-review-action recent-review-merge" disabled={!!bulkBusy||!reviewSelection||selected.size!==2} onClick={()=>void reviewSelectedPlays('merge')}>Merge</button>
        {selected.size>0&&!reviewSelection&&<span role="status" className="recent-review-pending">Có lượt chưa đồng bộ</span>}
        <button type="button" className="recent-review-action mac-bulk-queue-delete" disabled={!!bulkBusy||!reviewSelection} aria-label="Xoá các lượt đã chọn khỏi thống kê" aria-description="Chỉ xoá khỏi thống kê, không xoá trên Last.fm" onClick={()=>void deleteSelectedPlays()}><ShortcutActionIcon kind="delete"/><span>Xoá</span></button>
      </>:<>
      <details className="bulk-play-dropdown">
      <summary aria-label="Phát và hàng chờ" title="Phát và hàng chờ"><ShortcutActionIcon kind="play"/></summary>
      <div className="bulk-action-group bulk-play-options" role="group" aria-label="Phát và hàng chờ" onClick={event=>{if((event.target as HTMLElement).closest('button'))event.currentTarget.closest('details')?.removeAttribute('open');}}>
      <button type="button" className="bulk-shuffle" disabled={!!bulkBusy||!selected.size} aria-label="Shuffle các bài đã chọn" title="Shuffle các bài đã chọn" onClick={()=>void playSelected(true)}><ShortcutActionIcon kind="shuffle"/></button>
      <button type="button" className="mac-bulk-queue-play" disabled={!!bulkBusy||!selected.size} aria-label="Phát các bài đã chọn" aria-description="Phát các bài đã chọn" onClick={()=>void playSelected()}><ShortcutActionIcon kind="play"/></button>
      {queueSelection?<button type="button" className="mac-bulk-queue-delete" disabled={!!bulkBusy} aria-label="Xoá các bài đã chọn khỏi hàng chờ" aria-description="Xoá khỏi hàng chờ" onClick={()=>void deleteSelected()}><ShortcutActionIcon kind="delete"/></button>:<>
        {!MAC_DESKTOP&&<button type="button" disabled={!!bulkBusy||!selected.size} aria-label="Thêm các bài đã chọn vào phát kế tiếp" aria-description="Play Next" onClick={()=>void enqueueSelected('next')}><ShortcutActionIcon kind="next"/></button>}
        {!MAC_DESKTOP&&<button type="button" disabled={!!bulkBusy||!selected.size} aria-label="Thêm các bài đã chọn vào Phát sau" aria-description="Phát sau" onClick={()=>void enqueueSelected('after')}><ShortcutActionIcon kind="after"/></button>}
        <button type="button" disabled={!!bulkBusy||!selected.size} aria-label="Thêm các bài đã chọn vào cuối hàng chờ" aria-description="Play Last" onClick={()=>void enqueueSelected('last')}><ShortcutActionIcon kind="last"/></button>
      </>}
      </div></details>
      </>}
      <button type="button" className="mac-bulk-queue-close" disabled={!!bulkBusy} aria-label="Bỏ chọn" aria-description="Bỏ chọn" onClick={()=>{setSelected(new Map());setEmptyReviewSelection(false);setEmptySongSelection(false);setSelectionScope(null);setBulkWeightOpen(false);}}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
    </div>,document.body)}
  </ShortcutContext.Provider></PlaylistNameProvider>;
}

type ShortcutRankBadge = {rank:number;change?:number;comparison?:string};

function ShortcutRankHistoryLine({rows,currentRank}:{rows:any[];currentRank?:number}) {
  return sparkGap(songRankTimeline(rows,vnToday(),currentRank).ranks,{w:54,h:26,full:true,trimLeading:true,color:'var(--song-history-rank)'});
}

function ShortcutEntityHeader({entity:e,onDetail,canDetail,rankBadge}:{entity:ShortcutEntity;onDetail:()=>void;canDetail:boolean;rankBadge?:ShortcutRankBadge}) {
  const preferences=useSyncExternalStore(subscribeInterfacePreferences,readInterfacePreferences,readInterfacePreferences);
  const artistBase=preferences.listDefaults.artist;
  const artistRankOrder=['tracks','added','lastPlayed',...artistBase.metadata.filter(key=>!['tracks','added','lastPlayed'].includes(key))] as typeof artistBase.metadata;
  const template=e.kind==='song'?preferences.songVariants['4']:e.kind==='album'?preferences.albumVariants.ranking:{...artistBase,metadata:artistRankOrder};
  const enabled=new Set(template.metadata);
  const durationItem=e.metadata?.find(item=>item.title==='Độ dài bài hát');
  const duration=enabled.has('duration')?durationItem?.text:undefined;
  const rankMetadata=prepareListMetadata(e.metadata,template)?.filter(item=>{const key=listMetadataKey(item);return key!=='plays'&&key!=='listening';});
  const artistInMetadata=rankMetadata?.some(item=>listMetadataKey(item)==='artist');
  const showArtist=e.kind==='song'||e.kind==='artist'||enabled.has('artist');
  const showPlays=enabled.has('plays')&&!!e.plays,showListening=enabled.has('listening')&&!!e.listening;
  const label=e.kind==='song'?'Bài hát':e.kind==='artist'?'Nghệ sĩ':'Album';
  if(e.kind==='song'){
    const zones=preferences.songVariantZones['4'];
    const metadataByKey=new Map((e.metadata || []).map(item=>[listMetadataKey(item),item]));
    const renderZone=(zone:'row1'|'row2'|'row3')=>{
      const keys=zones[zone];
      const items=keys.flatMap((key,index):ReactNode[]=>{
        if(key==='index'||key==='plays'||key==='listening'||key==='rankHistory')return [];
        if(key==='title')return [<span key={`${key}-${index}`} className={`shortcut-song-title-text tone-${e.titleTone || 'gray'}`}>{e.title}</span>];
        if(key==='duration')return durationItem?[<span key={`${key}-${index}`} className={`shortcut-song-duration num tone-${durationItem.tone || 'gray'}`} style={{color:durationItem.color || `var(--meta-${durationItem.tone || 'gray'})`}}>{durationItem.text}</span>]:[];
        if(key==='artist')return e.artist?[<span key={`${key}-${index}`} className={`shortcut-song-label-artist tone-${e.artistTone || 'gray'}`}>{e.artist}</span>]:[];
        if(key==='album')return e.album?[<span key={`${key}-${index}`} className={`shortcut-song-album ell tone-${e.albumTone || 'gray'}`}>{e.album}</span>]:[];
        const item=metadataByKey.get(key);
        return item?[<MusicMetadata key={`${key}-${index}`} items={[item]}/>]:[];
      });
      return items.length?<div className={`shortcut-song-zone shortcut-song-zone-${zone}`}>{items}</div>:null;
    };
    const rightPlays=zones.right.includes('plays')&&!!e.plays;
    const rightListening=zones.right.includes('listening')&&!!e.listening;
    const rightHistory=zones.right.includes('rankHistory')&&!!e.rankHistory;
    const prioritizeListening=Number(e.durationSeconds)>360;
    return <div data-shortcut-variant="song-rank" className={`shortcut-song-card${canDetail?' shortcut-song-card-action':''}`} role={canDetail?'button':undefined} tabIndex={canDetail?0:undefined}
      aria-label={canDetail?`Mở chi tiết bài hát: ${e.title}`:undefined} aria-disabled={canDetail?undefined:true}
      onClick={canDetail?onDetail:undefined} onKeyDown={canDetail?event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onDetail();}}:undefined}>
      <div className="shortcut-song-cover">
        {e.image?<img src={e.image} alt={`Bìa ${e.album || e.title}`} />:<span aria-hidden="true">{e.initials || e.title.slice(0,2).toUpperCase() || '♫'}</span>}
        {rankBadge&&<ArtworkRank rank={rankBadge.rank} change={rankBadge.change} comparison={rankBadge.comparison} />}
      </div>
      <div className="shortcut-song-details"><div className="shortcut-song-summary">
        <div className="shortcut-song-copy"><div className="shortcut-song-label">Song</div>{renderZone('row1')}{renderZone('row2')}{renderZone('row3')}</div>
        {(rightPlays||rightListening||rightHistory)&&<div className="shortcut-song-metrics num">
          {(rightPlays||rightListening)&&<div className={`shortcut-song-metric-line${rightHistory?' has-rank-history':''}`}>
            {prioritizeListening?<>
              {rightListening&&<strong className="shortcut-song-listening-primary">{e.listening}</strong>}
              {rightPlays&&<span>{e.plays}</span>}
            </>:<>
              {rightPlays&&<strong>{e.plays}</strong>}
              {rightListening&&<span>{e.listening}</span>}
            </>}
          </div>}
          {rightHistory&&<div className="shortcut-song-rank-history rising-song-chart song-history-metadata" role="img" aria-label="Lịch sử hạng">{e.rankHistory}</div>}
        </div>}
      </div></div>
    </div>;
  }
  return <div data-shortcut-variant={`${e.kind}-rank`} className={`shortcut-song-card shortcut-${e.kind}-card${canDetail?' shortcut-song-card-action':''}`} role={canDetail?'button':undefined} tabIndex={canDetail?0:undefined}
    aria-label={canDetail?`Mở chi tiết ${label.toLowerCase()}: ${e.title}`:undefined} aria-disabled={canDetail?undefined:true}
    onClick={canDetail?onDetail:undefined} onKeyDown={canDetail?event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onDetail();}}:undefined}>
    <div className="shortcut-song-cover">
      {e.image?<img src={e.image} alt={`Bìa ${e.album || e.title}`} />:<span aria-hidden="true">{e.initials || e.title.slice(0,2).toUpperCase() || '♫'}</span>}
      {rankBadge&&<ArtworkRank rank={rankBadge.rank} change={rankBadge.change} comparison={rankBadge.comparison} />}
    </div>
    <div className="shortcut-song-details">
      <div className="shortcut-song-summary">
        <div className="shortcut-song-copy">
          <div className="shortcut-song-label">{label}</div>
          <div className={`shortcut-song-title tone-${e.titleTone || 'gray'}`}>
            <span className="shortcut-song-title-text">{e.title}</span>
            {duration&&<span className={`shortcut-song-duration num tone-${durationItem?.tone || 'gray'}`} style={{color:durationItem?.color || `var(--meta-${durationItem?.tone || 'gray'})`}}>{duration}</span>}
          </div>
          {e.kind==='album'&&showArtist&&!artistInMetadata&&<div className={`shortcut-song-artist ell tone-${e.artistTone || 'gray'}`}>{e.artist}</div>}
          {!!rankMetadata?.length&&<div className="shortcut-song-album-line">
            {e.album&&<span className={`shortcut-song-album ell tone-${e.albumTone || 'gray'}`}>{e.album}</span>}
            <MusicMetadata items={rankMetadata}/>
          </div>}
        </div>
        {(showPlays||showListening)&&<div className="shortcut-song-metrics num">
          {showListening&&<strong>{e.listening}</strong>}
          {showPlays&&<span>{e.plays}</span>}
        </div>}
      </div>
    </div>
  </div>;
}

function ArtistRankCards({line}:{line:string}) {
  const match=/^1 tháng (.*?) · 100 ngày (.*?) · từ 04\/2024 (.*?) · All time (.*)$/.exec(line);
  if(!match)return null;
  const rows=[['1 tháng',match[1]],['100 ngày',match[2]],['Từ 04/2024',match[3]],['All time',match[4]]];
  return <div className="shortcut-artist-ranks" aria-label="Thứ hạng nghệ sĩ theo kỳ">
    {rows.map(([label,value])=><div key={label}><strong className="num">{value}</strong><span>{label}</span></div>)}
  </div>;
}

function ShortcutEntityHistoryChart({detail,state,name}:{detail:{currentRank?:number;rows:any[]}|null;state:'loading'|'ready'|'error';name:string}) {
  const rows=Array.isArray(detail?.rows)?detail.rows:[];
  const labels=rows.map(row=>{
    const period=String(row.period || row.month || '');
    return /^T\d{2}\/\d{2}$/.test(period)?period.slice(1):mlab(period.slice(0,7));
  });
  const values=rows.map(row=>Number(row.hours ?? row.monthHours) || 0);
  const ranks=rows.map(row=>Number(row.rank)>0?Number(row.rank):null);
  const [selected,setSelected]=useState(Math.max(0,ranks.length-1));
  useEffect(()=>setSelected(Math.max(0,ranks.length-1)),[name,rows.length]);
  if(!rows.length&&state==='ready')return null;
  return <ShortcutHistoryFrame loading={state==='loading'} error={state==='error'}>
    {rows.length>0&&songHistoryChart(values,ranks,labels,{
      w:MAC_DESKTOP?342:IPAD_CONTENT_LAYOUT?680:342,
      h:MAC_DESKTOP?168:IPAD_CONTENT_LAYOUT?190:156,
      currentRank:detail?.currentRank,
      rankThreshold:50,
      valueFormatter:(value:number)=>`${Math.round(value)}h`,
      sel:Math.min(selected,rows.length-1),
      onSel:setSelected,
      ariaLabel:`Giờ nghe và lịch sử hạng theo tháng của ${name}`,
    })}
  </ShortcutHistoryFrame>;
}

function PlayOptionsButton({disabled,label,children,onPlay,onOptions,className="shortcut-native-primary",target}:{disabled:boolean;label:string;children:ReactNode;onPlay:()=>void;onOptions:()=>void;className?:string;target?:QueueReplacementTarget}) {
 const latest=useRef(onOptions);latest.current=onOptions;
 const gesture=useMemo(()=>longPress(()=>latest.current()),[]);
 useEffect(()=>()=>gesture.cancel(),[gesture]);
 return <button type="button" className={className} disabled={disabled} aria-label={label} aria-description="Nhấn giữ để chọn cách phát"
 onPointerDown={event=>{if(event.button!==0||!event.isPrimary)return;event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);gesture.start(event.clientX,event.clientY);}}
 onPointerMove={event=>gesture.move(event.clientX,event.clientY)} onPointerUp={()=>gesture.end()} onPointerCancel={()=>gesture.cancel()}
 onContextMenu={event=>{event.preventDefault();gesture.cancel();onOptions();}} onKeyDown={event=>{if(event.key==='F10'&&event.shiftKey){event.preventDefault();onOptions();}}} onClick={event=>{event.stopPropagation();if(!gesture.consumeClick()){if(label==='Play/Pause')onPlay();else void runQueueReplacement(nativePlayerSnapshot().state,onPlay,target);}}}>{children}</button>;
}

export function PlayNextMetricButton({entity,disabled=false,children}:{entity:ShortcutEntity;disabled?:boolean;children:ReactNode}) {
  const enqueue=useShortcutEnqueue();
  const [accepted,setAccepted]=useState(false);
  const feedbackTimer=useRef<number|null>(null);
  const acknowledge=()=>{
    setAccepted(false);
    window.requestAnimationFrame(()=>setAccepted(true));
    if(feedbackTimer.current!=null)window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current=window.setTimeout(()=>setAccepted(false),520);
  };
  const latestAction=useRef<(action:PlayNextMetricAction)=>void>(()=>{});
  latestAction.current=action=>{acknowledge();enqueue?.(entity,action);};
  const gesture=useRef<ReturnType<typeof createPlayNextMetricGesture>>();
  if(!gesture.current)gesture.current=createPlayNextMetricGesture(action=>latestAction.current(action),undefined,{holdAction:'last'});
  useEffect(()=>()=>{
    gesture.current?.destroy();
    if(feedbackTimer.current!=null)window.clearTimeout(feedbackTimer.current);
  },[]);
  const stop=(event:React.SyntheticEvent)=>event.stopPropagation();
  return <button type="button" className={`song-play-next-metric${accepted?' is-accepted':''}`} data-shortcut-action disabled={disabled||!enqueue}
    aria-label={`Phát tiếp theo: ${entity.title}; nhấn giữ để Phát sau cùng`}
    aria-description="Chạm: Phát tiếp theo · Nhấn giữ: Phát sau cùng"
    onPointerDown={event=>{stop(event);if(!event.isPrimary||event.button!==0){gesture.current?.pointerCancel();return;}try{event.currentTarget.setPointerCapture(event.pointerId);}catch{}gesture.current?.pointerDown(event.clientX,event.clientY);}}
    onPointerMove={event=>{stop(event);gesture.current?.pointerMove(event.clientX,event.clientY);}}
    onPointerUp={event=>{stop(event);try{event.currentTarget.releasePointerCapture(event.pointerId);}catch{}gesture.current?.pointerUp();}}
    onPointerCancel={event=>{stop(event);try{event.currentTarget.releasePointerCapture(event.pointerId);}catch{}gesture.current?.pointerCancel();}}
    onContextMenu={event=>{event.preventDefault();event.stopPropagation();}}
    onClick={event=>{event.preventDefault();event.stopPropagation();gesture.current?.click();}}>
    {children}
  </button>;
}

function NativeControlIcon({kind}:{kind:NativeTrackAction}) {
  if(kind==='next')return <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <path d="M5 8h12M5 13h12M5 18h12" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"/>
    <path d="m20 5 5 3.5-5 3.5Z" fill="currentColor"/>
  </svg>;
  if(kind==='after')return <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <path d="M5 8h12M5 13h12M5 18h10" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"/>
    <circle cx="19" cy="18" r="1.5" fill="currentColor"/>
    <path d="m21 15 5 3.5-5 3.5Z" fill="currentColor"/>
  </svg>;
  if(kind==='last')return <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <path d="M5 8h12M5 13h12M5 18h12" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"/>
    <path d="m20 15 5 3.5-5 3.5Z" fill="currentColor"/>
  </svg>;
  if(kind==='play')return <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <path d="M8 6.5v15l12-7.5L8 6.5Z" fill="currentColor"/>
  </svg>;
  return <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <path d="M7.8 8v12l8.8-6-8.8-6Z" fill="currentColor"/>
    <path d="M19.2 8.4v11.2M23.2 8.4v11.2" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
  </svg>;
}

function shortcutActionKind(label:string):ShortcutActionIconKind {
  if(/artist|nghệ sĩ/i.test(label))return 'artist';
  if(/album/i.test(label))return 'album';
  if(/playlist/i.test(label))return 'playlist';
  if(/thêm vào/i.test(label))return 'add';
  if(/music/i.test(label))return 'music';
  if(/nghe kèm/i.test(label))return 'weight';
  if(/ẩn bài|dislike/i.test(label))return 'hide';
  if(/saved/i.test(label))return 'saved';
  if(/find|tra cứu/i.test(label))return 'find';
  return 'more';
}

function ShortcutSheet({entity:e,c,vm,canBack,entry,anchor,open:onOpen,back:onBack,close:onDismiss,selectMany,initialShowIncludedPlaylists=false}:{entity:ShortcutEntity;c:Ctx;vm?:VM|null;canBack:boolean;entry:'slide'|'fade';anchor?:ShortcutMenuAnchor|null;open:(entity:ShortcutEntity)=>void;back:()=>void;close:()=>void;viewPlaylists:(entity:ShortcutEntity)=>void;selectMany?:()=>void;initialShowIncludedPlaylists?:boolean}) {
  const portalTarget=usePanePortalTarget();
  const artwork=vm?.artwork || artworkStore.get('/artwork')?.data;
  const {close:closeSheet,exit,ready,motionProps}=useSheetMotion(onDismiss,entry);
  const close=closeSheet;
  const goDirect=(navigate:()=>void)=>exit(()=>{onDismiss();navigate();});
  const goArtist=()=>{
    prepareDetailAmbientNavigation(pathOf('artist',e.artist),shortcutDetailAmbientSource('artist',e,artwork));
    c.go('artist',e.artist);
  };
  const navigateAlbum=e.goAlbum || (()=>{
    const id=albumId(e.albumArtist||e.artist,e.album!);
    c.go('album',id);
  });
  const goAlbum=()=>{
    const id=albumId(e.albumArtist||e.artist,e.album!);
    prepareDetailAmbientNavigation(pathOf('album',id),shortcutDetailAmbientSource('album',e,artwork));
    navigateAlbum();
  };
  const openArtist=()=>open(artistShortcut({name:e.artist,onTap:goArtist}));
  const back=()=>exit(onBack,'fade');
  const open=(entity:ShortcutEntity)=>exit(()=>onOpen(entity),'fade');
  const swipeDismiss=useSheetSwipeDismiss(close);
  const panel=useRef<HTMLDivElement>(null), busy=useRef(false);
  const [menuPosition,setMenuPosition]=useState(anchor || null);
  const [link,setLink]=useState(''), [sharing,setSharing]=useState(false);
  const [linkError,setLinkError]=useState(''), [nativeBusy,setNativeBusy]=useState<NativeTrackAction|null>(null), [nativeStatus,setNativeStatus]=useState('');
  const [nativeAlbumBusy,setNativeAlbumBusy]=useState<NativePlaylistAction|null>(null);
  const [nativeQueueBusy,setNativeQueueBusy]=useState(false);
  const [albumCoverBusy,setAlbumCoverBusy]=useState(false);
  const [artistCoverBusy,setArtistCoverBusy]=useState(false);
  const [artistCoverImage,setArtistCoverImage]=useState('');
  const artistAvatar=artistCoverImage||artwork?.artists?.[e.artist]||e.image;
  const [artistRankExcluded,setArtistRankExcluded]=useState(false);
  const [artistRankLoaded,setArtistRankLoaded]=useState(false);
  const [artistRankBusy,setArtistRankBusy]=useState(false);
  useEffect(()=>{
    if(e.kind!=='artist')return;
    let live=true;setArtistRankLoaded(false);
    getFresh('/settings/artist-ranking').then(data=>{
      if(live&&Array.isArray(data?.settings?.excluded)){
        setArtistRankExcluded(data.settings.excluded.some((name:string)=>name.toLowerCase()===e.artist.toLowerCase()));setArtistRankLoaded(true);
      }
    }).catch(()=>{if(live)setLinkError('Chưa tải được trạng thái xếp hạng nghệ sĩ.');});
    return ()=>{live=false;};
  },[e.kind,e.artist]);
  const toggleArtistRanking=async()=>{
    if(artistRankBusy||!artistRankLoaded)return;
    setArtistRankBusy(true);
    try{
      const result=await postJson('/settings/artist-ranking',{artist:e.artist,excluded:!artistRankExcluded});
      if(result.status!==200)throw new Error(result.data?.error||'Chưa lưu được lựa chọn.');
      setArtistRankExcluded(!artistRankExcluded);
      onDismiss();
      await refreshServerData();
      c.ptoast(artistRankExcluded?'Đã đưa nghệ sĩ lại vào xếp hạng.':'Đã loại nghệ sĩ khỏi xếp hạng.');
    }catch(error){c.ptoast(error instanceof Error?error.message:'Chưa lưu được lựa chọn.');}
    finally{setArtistRankBusy(false);}
  };
  const createArtistCover=async()=>{
    if(artistCoverBusy)return;
    setArtistCoverBusy(true);
    try{
      const result=await postJson('/artist-covers/generate',{artist:e.artist},{timeoutMs:240000});
      if(result.status!==200||!result.data?.url)throw new Error(result.data?.message||'Chưa tạo được cover nghệ sĩ.');
      rememberArtistArtwork(e.artist,result.data.url);setArtistCoverImage(result.data.url);
      c.ptoast('Đã tạo cover nghệ sĩ.');
    }catch(error){c.ptoast(error instanceof Error?error.message:'Chưa tạo được cover nghệ sĩ.');}
    finally{setArtistCoverBusy(false);}
  };

  useSyncExternalStore(subscribeAlbumFavorites,albumFavoritesSnapshot,albumFavoritesSnapshot);
  const albumFavorite=e.kind==='album'&&isAlbumFavorite(e.artist,e.title);
  useEffect(()=>{if(e.kind==='album')void syncAlbumFavorites();},[e.kind,e.artist,e.title]);
  const [albumPullBusy,setAlbumPullBusy]=useState(false);
  const [albumPullImage,setAlbumPullImage]=useState('');
  const [albumMergeOpen,setAlbumMergeOpen]=useState(false);
  const [albumMergeQuery,setAlbumMergeQuery]=useState('');
  const [albumMergeTarget,setAlbumMergeTarget]=useState<AlbumMergeCandidate|null>(null);
  const [albumMergeBusy,setAlbumMergeBusy]=useState(false);
  const [albumMergeStatus,setAlbumMergeStatus]=useState('');
  const planItems=useSyncExternalStore(subscribeListeningPlan,listeningPlanSnapshot,listeningPlanSnapshot);
  const localAlbumPlan=planItems.find(item=>item.kind==='album'&&listeningPlanKey(item)===listeningPlanKey({kind:'album',title:e.title,artist:e.artist}));
  const [albumSaved,setAlbumSaved]=useState(()=>e.kind==='album'&&!!e.artist&&!!e.title&&isReleaseSaved({artist:e.artist,title:e.title}));
  const [addingToLibrary,setAddingToLibrary]=useState(false),[addedToLibrary,setAddedToLibrary]=useState(false);
  const libraryAddPending=useRef(false);
  const [rankWeight,setRankWeight]=useState<number|undefined>(()=>e.kind==='song'&&e.rankWeight!=null?Number(e.rankWeight):undefined);
  const [stopRating,setStopRating]=useState<boolean|undefined>(undefined);
  const [noRating,setNoRating]=useState<boolean|undefined>(undefined);
  const [stopRatingAt,setStopRatingAt]=useState<string|null|undefined>(undefined);
  const [rankWeightBusy,setRankWeightBusy]=useState(false);
  const [showRankWeights,setShowRankWeights]=useState(false);
  const [includedPlaylists,setIncludedPlaylists]=useState<IncludedPlaylist[]|null>(null);
  const [includedPlaylistsError,setIncludedPlaylistsError]=useState(false);
  const [showIncludedPlaylists]=useState(initialShowIncludedPlaylists);
  const [showIncludedOnly,setShowIncludedOnly]=useState(false);
  const [lockedSheetHeight,setLockedSheetHeight]=useState<number|null>(null);
  const [playlistMenu,setPlaylistMenu]=useState<Playlist|null>(null);
  const [resolvedSongID,setResolvedSongID]=useState(()=>e.kind==='song'?e.id || '':'');
  const rankSettingLoadedFor=useRef('');
  const [songHistoryDetail,setSongHistoryDetail]=useState<any>(null);
  const songRank=Number(songHistoryDetail?.allTime?.rank ?? e.allTimeRank);
  const [historyState,setHistoryState]=useState<'loading'|'ready'|'error'>('loading');
  const [entityHistoryDetail,setEntityHistoryDetail]=useState<{kind:'artist'|'album';currentRank?:number;rows:any[];weeks?:any[];asOf?:string}|null>(null);
  const [artistSummary,setArtistSummary]=useState<Partial<ShortcutEntity>|null>(null);
  const query:AppleDetailQuery={kind:e.kind,artist:e.artist,title:e.title,album:e.album,releaseId:e.releaseId,trackId:e.id};
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const overflow=document.body.style.overflow; document.body.style.overflow='hidden';
    const unlockSelection=lockTextSelection();
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true});
    return ()=>{unlockSelection();document.body.style.overflow=overflow;if(previous?.isConnected)previous.focus({preventScroll:true});};
  },[]);
  useEffect(()=>{
    if(!anchor||!panel.current)return;
    const place=()=>{
      const rect=panel.current!.getBoundingClientRect();
      const gap=8;
      const left=Math.max(gap,Math.min(anchor.x,window.innerWidth-rect.width-gap));
      const top=Math.max(gap,Math.min(anchor.y,window.innerHeight-rect.height-gap));
      setMenuPosition(previous=>previous?.x===left&&previous.y===top?previous:{x:left,y:top});
    };
    place();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(place);
    observer?.observe(panel.current);
    window.addEventListener('resize',place);
    return()=>{observer?.disconnect();window.removeEventListener('resize',place);};
  },[anchor?.x,anchor?.y]);
  useEffect(()=>{
    if(!ready||e.kind!=='song'||resolvedSongID)return;
    if(!e.title||!e.artist){setHistoryState('ready');return;}
    let live=true;
    getSavedData(`/library/search?q=${encodeURIComponent(e.title)}&limit=15`)
      .then(data=>{
        if(!live)return;
        const hit=shortcutLocalSongSearchHit(data?.songs || [],e);
        if(hit?.track_id)setResolvedSongID(hit.track_id);
        else setHistoryState('ready');
      })
      .catch(()=>{if(live)setHistoryState('error');});
    return ()=>{live=false;};
  },[ready,e.album,e.artist,e.kind,e.title,resolvedSongID]);
  useEffect(()=>{
    if(!ready||e.kind!=='song'||!resolvedSongID||rankSettingLoadedFor.current===resolvedSongID)return;
    rankSettingLoadedFor.current=resolvedSongID;
    let live=true;
    getFresh(`/settings/song-ranking?track_id=${encodeURIComponent(resolvedSongID)}`)
      .then(data=>{if(live){const weight=Number(data?.setting?.weight);setRankWeight([.25,.5,.75,1].includes(weight)?weight:[.7,.8,.9].includes(weight)?.75:1);setStopRating(!!data?.setting?.stop_rating);setNoRating(!!data?.setting?.no_rating);setStopRatingAt(data?.setting?.stop_rating_at || null);}})
      .catch(()=>{if(live){rankSettingLoadedFor.current='';setRankWeight(value=>value??1);setStopRating(false);setNoRating(false);setStopRatingAt(null);}});
    return ()=>{live=false;};
  },[ready,e.kind,resolvedSongID]);
  useEffect(()=>{
    if(!ready||e.kind!=='song'||!resolvedSongID)return;
    let live=true;
    const detailRequest=getSavedData(`/song/${encodeURIComponent(resolvedSongID)}?history=v3&v=3`);
    const historyRequest=getSavedData(`/history/songs?top=100&months=36&history=v3&v=3`).catch(()=>null);
    Promise.all([detailRequest,historyRequest]).then(([data,history])=>{
      if(!live)return;
      const row=history?.rows?.find((item:any)=>item.track_id===resolvedSongID);
      setSongHistoryDetail(row?.history?.length ? {...data,rankHistory:row.history} : data);
      setHistoryState('ready');
    }).catch(()=>{if(live)setHistoryState('error');});
    return ()=>{live=false;};
  },[ready,e.kind,resolvedSongID]);
  useEffect(()=>{
    if(!ready||e.kind!=='song')return;
    let live=true;
    setIncludedPlaylists(null);setIncludedPlaylistsError(false);
    loadPlaylistSnapshot()
      .then(data=>{
        if(!live)return;
        const rankLibrary=vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary;
        const matches=playlistsContainingTrack(data,{title:e.title,artist:e.artist,album:e.album,albumArtist:e.albumArtist,persistentId:e.applePid});
        // The collapsed action only needs a count. The Mac replacement view and
        // the legacy expanded view also show the playlist rank and sorted rows.
        const includeDetails=showIncludedPlaylists||showIncludedOnly;
        const ranks=includeDetails?buildPlaylistRankRows(data,rankLibrary,data.playlists.length,readPlaylistRankExcludes()):[];
        const rankById=new Map(ranks.map(row=>[row.id,row]));
        setIncludedPlaylists(includeDetails?sortIncludedPlaylists(matches).map(playlist=>{const rankRow=rankById.get(playlist.id);return {...playlist,allTimeRank:rankRow?.rank,rankRow};}):matches);
      })
      .catch(()=>{if(live){setIncludedPlaylists([]);setIncludedPlaylistsError(true);}});
    return ()=>{live=false;};
  },[ready,showIncludedPlaylists,showIncludedOnly,e.album,e.albumArtist,e.applePid,e.artist,e.kind,e.title,vm?.nowPlayingLibrary,vm?.playlistLibrary]);
  useEffect(()=>{
    if(!ready||e.kind==='song')return;
    if(!e.artist){setHistoryState('ready');return;}
    let live=true;
    setEntityHistoryDetail(null);
    setArtistSummary(null);
    void (async()=>{
      if(e.kind==='album'){
        if(!e.title){setHistoryState('ready');return;}
        const data=await getSavedData(`/history/albums?artist=${encodeURIComponent(e.artist)}&album=${encodeURIComponent(e.title)}&months=60`);
        if(live){setEntityHistoryDetail({kind:'album',currentRank:Number(data?.currentRank)||undefined,rows:Array.isArray(data?.rows)?data.rows:[]});setHistoryState('ready');}
        return;
      }
      const detail=await getSavedData(`/artist/${encodeURIComponent(e.artist)}`);
      const currentRank=Number(detail?.ranks?.at)||undefined;
      const ranks=detail?.ranks || {};
      const rankText=(value:unknown)=>Number(value)>0?`#${Number(value)}`:'–';
      const flag=String(detail?.flag || '');
      const lastDay=String(detail?.logged?.last || '').slice(0,10);
      const asOf=String(detail?.asOf || '').slice(0,10);
      const lastMs=/^\d{4}-\d{2}-\d{2}$/.test(lastDay)?Date.parse(`${lastDay}T00:00:00Z`):NaN;
      const asOfMs=/^\d{4}-\d{2}-\d{2}$/.test(asOf)?Date.parse(`${asOf}T00:00:00Z`):NaN;
      const lastDays=Number.isFinite(lastMs)&&Number.isFinite(asOfMs)?Math.max(0,Math.floor((asOfMs-lastMs)/86400000)):undefined;
      const avgGapValue=detail?.avgGapDays==null?NaN:Number(detail.avgGapDays);
      const avgGap=Number.isFinite(avgGapValue)&&avgGapValue>=0?avgGapValue:undefined;
      if(live)setArtistSummary({
        metadata:artistShortcut({name:e.artist,metadata:e.metadata,allSongs:(vm?.nowPlayingLibrary||vm?.playlistLibrary||[]).filter((song:any)=>String(song.album_artist||song.artist||'').toLocaleLowerCase()===e.artist.toLocaleLowerCase()),trackCount:detail?.library?.tracks,added:detail?.library?.first_added,lastPlayedAt:detail?.logged?.last}).metadata,
        artistStatus:flag.includes('!!!')?'Top 10 từ 04/2024 · ít nghe gần đây':flag.includes('*')?'* đang nghe nhiều':undefined,
        artistRankLine:`1 tháng ${rankText(ranks.m1)} · 100 ngày ${rankText(ranks.d100)} · từ 04/2024 ${rankText(ranks.ft0424)} · All time ${rankText(ranks.at)}`,
        artistGap:avgGap!=null?`${d1(avgGap)} ngày`:undefined,
        artistLastDays:lastDays,
        artistLastOverdue:lastDays!=null&&avgGap!=null?lastDays>avgGap:lastDays!=null&&lastDays>=14,
        plays:detail?.allTime?fmtPlays(effectivePlayCount(detail.allTime)):undefined,
        listening:detail?.allTime?fmtH(effectiveListeningHours(detail.allTime)):undefined,
      });
      const history=await getSavedData(`/history/artists?top=${Math.max(300,currentRank || 0)}&months=36`);
      const fold=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').trim();
      const hit=(history?.rows || []).find((row:any)=>fold(row.artist)===fold(e.artist));
      const rows=Array.isArray(hit?.history)&&hit.history.length
        ? hit.history
        : (detail?.months || []).map((row:any)=>({period:row.month,hours:row.hours,rank:null}));
      if(live){setEntityHistoryDetail({kind:'artist',currentRank,rows,weeks:Array.isArray(detail?.weeks)?detail.weeks:[],asOf:detail?.asOf});setHistoryState('ready');}
    })().catch(()=>{if(live)setHistoryState('error');});
    return ()=>{live=false;};
  },[ready,e.artist,e.kind,e.title]);
  const detail=()=>exit(()=>{
    onDismiss();
    if(e.detail)e.detail();
    else if(e.kind==='album')c.go('album',albumId(e.artist,e.title));
    else if(e.kind==='artist')c.go('artist',e.artist);
    else if(resolvedSongID)c.go('song',resolvedSongID);
    if(e.kind==='song'&&resolvedSongID)c.set(()=>({songDetailOrigin:songDetailOrigin(e,resolvedSongID)}));
  });
  const find=()=>exit(()=>{
    onDismiss();
    if(e.kind==='album') { c.go('periodTop','albums~all'); return; }
    c.set(()=>({rankFocus:{key:shortcutKey(e),kind:e.kind as 'song'|'artist',label:e.title,request:Date.now()}}));
    c.go(e.kind==='song'?'top100':'artistsAll');
  });
  const findSongRank=()=>{
    const rank=songRank;
    if(e.kind!=='song'||!Number.isInteger(rank)||rank<1)return;
    exit(()=>{onDismiss();c.go('trend',null,{trendFocus:'Rank',trendRankQuery:String(rank)});});
  };
  const findLabel=e.kind==='song'?'Find in Top 100 All time':e.kind==='artist'?'Find in Top 32 Artist All time':`Find in Top ${MAC_DESKTOP?21:24} Album All time`;
  const toggleAlbumSaved=()=>{
    if(e.kind!=='album'||!e.artist||!e.title)return;
    const next=!(albumSaved||localAlbumPlan);
    if(localAlbumPlan)toggleListeningPlan(localAlbumPlan);
    setReleaseSaved(e.savedRelease || {id:'saved:'+shortcutKey(e),title:e.title,artist:e.artist,date:'',type:'Album',owned:false,url:'',cover:e.image || ''},next,e.savedSource || 'other');
    setAlbumSaved(next);
    c.ptoast(next?'Đã thêm vào Muốn nghe.':'Đã bỏ khỏi Muốn nghe.');
  };
  const pullAlbumCatalog=async()=>{
    if(e.kind!=='album'||!e.artist||!e.title||albumPullBusy)return;
    setAlbumPullBusy(true);
    try {
      const fold=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}]/gu,'');
      let matched:Awaited<ReturnType<typeof loadAppleArtist>>['albums'][number]|undefined;
      let releaseId=/^itunes:[a-z]{2}:\d+$/i.test(e.releaseId || '')?e.releaseId:'';
      let catalog=await loadAppleAlbumTracks(e.artist,e.title,releaseId,undefined,true);
      if(!catalog || catalog.status!=='found' || !catalog.tracks.length){
        const artistCatalog=await loadAppleArtist(e.artist).catch(error=>{
          if(!releaseId)throw error;
          return null;
        });
        matched=artistCatalog?.albums.find(album=>album.id===releaseId)
          || artistCatalog?.albums.find(album=>fold(album.artist)===fold(e.artist)&&fold(album.title)===fold(e.title));
        releaseId=matched?.id || releaseId;
        if(!releaseId)throw new Error('Chưa tìm thấy đúng album này trong MediaLibrary hoặc Apple Music.');
        catalog=await loadAppleAlbumTracks(e.artist,e.title,releaseId,undefined,true);
      }
      if(!catalog || catalog.status!=='found' || !catalog.tracks.length)throw new Error('Chưa tải được danh sách bài hát của album.');
      const cover=matched?.cover || catalog.cover || e.image || '';
      if(!cover)throw new Error('Album đã tải được bài hát nhưng chưa có cover trong MediaLibrary hoặc Apple Music.');
      setAlbumPullImage(cover);
      rememberAlbumArtwork(e.artist,[e.title,matched?.title],cover);
      if(releaseId)rememberReleaseAlbum({id:releaseId,title:e.title,artist:e.artist,date:matched?.year?String(matched.year):'',type:'Album',owned:false,url:matched?.url || catalog.sourceUrl || '',cover});
      c.ptoast(`Đã tải cover và ${catalog.tracks.length} bài của album.`);
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa tải lại được album.');
    } finally {
      setAlbumPullBusy(false);
    }
  };
  const createAlbumCover=async()=>{
    if(e.kind!=='album'||!e.artist||!e.title||albumCoverBusy||albumPullBusy)return;
    setAlbumCoverBusy(true);
    try {
      const result=await postJson('/album-covers/generate',{artist:e.artist,album:e.title},{timeoutMs:240000});
      if(result.status!==200||!result.data?.url)throw new Error(
        result.code==='openrouter_credit_required'?'OpenRouter không đủ số dư để tạo cover.':
        result.status==='timeout'?'Tạo cover mất quá nhiều thời gian.':result.data?.message||'Chưa tạo được cover album.');
      rememberAlbumArtwork(e.artist,[e.title],result.data.url,result.data.trackIds);
      setAlbumPullImage(result.data.url);
      c.ptoast('Đã tạo cover cho album và các bài trong album.');
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa tạo được cover album.');
    } finally {
      setAlbumCoverBusy(false);
    }
  };
  const setContextualSongWeight=async(weight:number)=>{
    if(e.kind!=='song'||!resolvedSongID||rankWeightBusy)return;
    setRankWeightBusy(true);
    const response=await postJson('/settings/song-ranking',{track_id:resolvedSongID,weight});
    setRankWeightBusy(false);
    if(response.status!==200){c.ptoast('Chưa lưu được cách tính thứ hạng.');return;}
    setRankWeight(weight);setStopRating(!!response.data?.setting?.stop_rating);setNoRating(!!response.data?.setting?.no_rating);setStopRatingAt(response.data?.setting?.stop_rating_at || null);
    invalidate(()=>true);
    c.ptoast(weight<1?`Lượt nghe dùng để xếp hạng và tính sao: ${rankWeightDivisorLabel(weight)} tổng lượt phát.`:'Đã khôi phục toàn bộ lượt nghe khi xếp hạng và tính sao.');
  };
  const toggleStopRating=async()=>{
    if(e.kind!=='song'||!resolvedSongID||rankWeightBusy||stopRating===undefined)return;
    const enabled=!stopRating;
    setRankWeightBusy(true);
    const response=await postJson('/settings/song-ranking',{track_id:resolvedSongID,stop_rating:enabled});
    setRankWeightBusy(false);
    if(response.status!==200){c.ptoast('Chưa lưu được Stop rating.');return;}
    const weight=Number(response.data?.setting?.weight);
    if([.25,.5,.75,1].includes(weight))setRankWeight(weight);
    setStopRating(enabled);setNoRating(!!response.data?.setting?.no_rating);setStopRatingAt(response.data?.setting?.stop_rating_at || null);
    invalidate(()=>true);
    c.ptoast(enabled?'Đã bật Stop rating và chốt tại lần nghe cuối.':'Đã tắt Stop rating; bài tiếp tục cập nhật thứ hạng.');
  };
  const toggleNoRating=async()=>{
    if(e.kind!=='song'||!resolvedSongID||rankWeightBusy||noRating===undefined)return;
    const enabled=!noRating;
    setRankWeightBusy(true);
    const response=await postJson('/settings/song-ranking',{track_id:resolvedSongID,no_rating:enabled});
    setRankWeightBusy(false);
    if(response.status!==200){c.ptoast('Chưa lưu được No rating.');return;}
    const weight=Number(response.data?.setting?.weight);
    if([.25,.5,.75,1].includes(weight))setRankWeight(weight);
    setNoRating(enabled);setStopRating(!!response.data?.setting?.stop_rating);setStopRatingAt(response.data?.setting?.stop_rating_at || null);
    invalidate(()=>true);
    c.ptoast(enabled?'Đã bật No rating; bài không còn được xếp hạng.':'Đã tắt No rating; bài được xếp hạng trở lại.');
  };
  const stopRatingDateMatch=String(stopRatingAt || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const stopRatingDateLabel=stopRatingDateMatch?`${stopRatingDateMatch[3]}/${stopRatingDateMatch[2]}/${stopRatingDateMatch[1]}`:'';
  const selectedFlags=[noRating?'No rating':'',stopRating?'Stop':''].filter(Boolean);
  const selectedRankWeight=rankWeight!==undefined?rankWeightDivisorLabel(rankWeight):'';
  const selectedRankWeightShort=[...selectedFlags,selectedRankWeight].filter(Boolean).join(' · ');
  const rankWeightButtonLabel=rankWeightBusy||rankWeight===undefined||stopRating===undefined||noRating===undefined||stopRatingAt===undefined?'Đang kiểm tra…':`Nghe kèm · ${!stopRating&&!noRating&&rankWeight===1?'Bình thường (1×)':selectedRankWeightShort}`;
  const actions=[
    ...(e.kind==='album'&&e.artist&&e.title?[{label:albumSaved?'Bỏ Saved':'Saved',symbol:albumSaved?'−':'✓',onRun:toggleAlbumSaved}]:[]),
    ...(e.kind==='song'?[{label:isDislikedSong(e)?'Bỏ Dislike trong app':'Dislike trong app',symbol:'⊘',onRun:()=>{const hidden=toggleSongHidden(e);c.ptoast(hidden?`Đã Dislike “${e.title}” trong app; bài sẽ không được đưa vào hàng chờ mới.`:`Đã bỏ Dislike “${e.title}” trong app.`);}}]:[]),
    ...(e.actions || []),
  ];
  const songLeadingActions=actions.filter(action=>e.kind==='song'&&action.symbol==='⊘');
  const trailingActions=actions.filter(action=>!songLeadingActions.includes(action)&&!(e.kind==='album'&&action.label.includes('Saved')));
  async function music() {
    if(busy.current||!e.artist||(e.kind!=='artist'&&!e.title))return;
    busy.current=true;setSharing(true);
    try {
      setLinkError('');
      await openShortcutInMusic(e);
      close();
    } catch(error) {
      const message=error instanceof Error?error.message:'Chưa mở được Apple Music.';
      setLinkError(message);c.ptoast(message);
    } finally {busy.current=false;setSharing(false);}
  }
  async function addToLibrary() {
    if(!e.addToLibrary||libraryAddPending.current||addedToLibrary)return;
    libraryAddPending.current=true;setAddingToLibrary(true);
    try {
      const result=e.storeId?{url:e.catalogUrl || ''}:await loadAppleDetail(e.addToLibrary);
      const storeId=e.storeId || appleMusicStoreId(result.url);
      if(!storeId)throw new Error('Chưa lấy được ID Apple Music của bài này.');
      if(!await addTrackToLibraryInNativeApp({...e.addToLibrary,storeId,catalogUrl:e.catalogUrl || result.url}))throw new Error('Chỉ thêm trực tiếp được trong app iPhone hoặc Mac.');
      setAddedToLibrary(true);c.ptoast('Đã thêm vào Apple Music Library.');close();
    } catch(error) {c.ptoast(error instanceof Error?error.message:'Chưa thêm được vào Apple Music Library.');}
    finally {libraryAddPending.current=false;setAddingToLibrary(false);}
  }
  const [playOptions,setPlayOptions]=useState(false);
  function presentPlayback(mode:PlayPresentation){
    requestPlayPresentation(mode,e.title||'',e.artist||'');
    if(mode==='normal')return;
    if(MAC_DESKTOP)window.dispatchEvent(new CustomEvent(MAC_PLAYER_EXPAND_EVENT,{detail:{fullscreen:true}}));
    else c.go('player');
  }
  async function nativeMusic(action:NativeTrackAction,presentation:PlayPresentation='normal',minutes?:number) {
    if(nativeBusy)return;
    setNativeBusy(action);setNativeStatus('');
    try {
      if(action==='play'&&minutes!==undefined){
        c.ptoast(await playShortcutFromHere(e,vm,false,minutes));close();presentPlayback(presentation);return;
      }
      if(action==='play'&&e.queueContext?.kind==='nativeQueue'){
        await playNativeQueueItem(e.queueContext.index);
        await refreshNativePlayer();
        const message='Đang phát bài này trong hàng chờ';
        setNativeStatus(message);c.ptoast(message);close();presentPlayback(presentation);return;
      }
      let ok=false;
      const reward=action==='play'?bonusIntentForShortcut(e,'play'):undefined;
      const sourcePlaylistId=action==='play'&&e.queueContext?.kind==='playlist'?e.queueContext.playlistId:undefined;
      try { ok=await playTrackInNativeApp(e.applePid || '',action,{artist:e.artist,title:e.title,album:e.album,storeId:e.storeId,catalogUrl:e.catalogUrl,sourcePlaylistId},reward); } catch(error) { if(MAC_DESKTOP)throw error; }
      let storeId:string|undefined, catalogUrl:string|undefined;
      if(!ok&&e.artist&&e.title){
        try {
          const result=link?{url:link}:await loadAppleDetail(query);
          storeId=appleMusicStoreId(result.url);
          catalogUrl=result.url;
          if(!link)setLink(result.url);
        } catch {}
      }
      if(!ok&&storeId)ok=await playTrackInNativeApp(e.applePid || '',action,{artist:e.artist,title:e.title,album:e.album,storeId,catalogUrl,sourcePlaylistId},action==='play'?retryBonusIntent(reward):undefined);
      if(!ok)throw new Error('Chưa có ID Apple Music để điều khiển bài này.');
      if(action==='next'||action==='after'||action==='last')await refreshNativePlayer();
      const message=action==='play'?'Đang phát bài này':action==='playpause'?'Đã gửi Play/Pause':action==='next'?'Đã thêm vào phát kế tiếp':action==='after'?'Đã thêm vào Phát sau':'Đã thêm vào cuối hàng chờ';
      setNativeStatus(message);c.ptoast(message);
      if(action==='play'||action==='next'||action==='after'||action==='last')close();
      if(action==='play')presentPlayback(presentation);
    } catch(error) {
      const message=error instanceof Error?error.message:'Chưa điều khiển được Apple Music.';
      setNativeStatus(message);c.ptoast(message);
    } finally {
      setNativeBusy(null);
    }
  }
  async function nativeAlbum(action:NativePlaylistAction,presentation:PlayPresentation='normal',minutes?:number,oldestFirst=false) {
    if(nativeAlbumBusy||e.kind!=='album'||!e.artist||!e.title)return;
    setNativeAlbumBusy(action);
    try {
      const ok=await playAlbumInNativeApp(e.artist,e.title,action,{minutes,oldestFirst},excludedAlbumPersistentIds(vm,e.artist,e.title),undefined,false,action==='shuffle');
      if(!ok)throw new Error('Không tìm thấy album này trong thư viện Apple Music.');
      const message=oldestFirst?'Đang phát các bài lâu chưa nghe trước.':action==='shuffle'?'Đang phát album ở chế độ xáo trộn.':action==='play'?'Đang phát album.':action==='after'?'Đã thêm album vào Phát sau.':action==='last'?'Đã thêm album vào cuối hàng chờ.':'Đã thêm album vào phát tiếp theo.';
      c.ptoast(message);close();
      if(action==='play'||action==='shuffle')await presentCollectionPlayback(c,presentation);
    } catch(error) {
      const message=error instanceof Error?error.message:'Chưa điều khiển được Apple Music.';
      c.ptoast(message);
    } finally {
      setNativeAlbumBusy(null);
    }
  }
  async function nativeQueueFromHere(presentation:PlayPresentation='normal',fullList=false,minutes?:number) {
    if(nativeQueueBusy||!e.queueContext)return;
    setNativeQueueBusy(true);
    try {
      const operation=playShortcutFromHere(e,vm,fullList,minutes);
      // Resolving and appending a mixed Apple Music queue may take a moment;
      // dismiss the sheet immediately so the interaction never feels frozen.
      close();
      c.ptoast(await operation);
      presentPlayback(presentation);
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa điều khiển được Apple Music.');
    } finally {
      setNativeQueueBusy(false);
    }
  }
  async function nativeLastFromHere() {
    if(nativeQueueBusy||nativeBusy||nativeAlbumBusy)return;
    setNativeQueueBusy(true);
    try {c.ptoast(await appendShortcutFromHere(e,vm));close();}
    catch(error){c.ptoast(error instanceof Error?error.message:'Chưa thêm được danh sách.');}
    finally {setNativeQueueBusy(false);}
  }
  async function nativeShuffleFromHere(presentation:PlayPresentation='normal',minutes?:number,oldestFirst=false,oneSongPerArtist=false) {
    const queueContext=e.queueContext;
    if(nativeQueueBusy||!queueContext||(!oneSongPerArtist&&e.kind!=='song'))return;
    setNativeQueueBusy(true);
    try {
      const start={minutes,oldestFirst,persistentId:e.applePid,artist:e.artist,title:e.title};
      const reward=oldestFirst?undefined:bonusIntentForShortcut(e,'play');
      if(oneSongPerArtist&&!oldestFirst){
        let items:NativeQueueItem[]=[];
        if(queueContext.kind==='playlist'){
          const snapshot=await loadPlaylistSnapshot(),playlist=snapshot?.playlists.find(row=>row.id===queueContext.playlistId);
          items=playlist?.items.flatMap(id=>{const track=snapshot?.tracks[id];return track?[{persistentId:track.persistentId||id,artist:track.artist||track.albumArtist||'',title:track.title||'',album:track.album||''}]:[]})||[];
        }else if(queueContext.kind==='album'){
          const album=await loadAppleAlbumTracks(queueContext.artist,queueContext.album,'',undefined,true);
          items=album?.tracks.map(track=>({storeId:track.id,artist:track.artist,title:track.title,album:queueContext.album}))||[];
        }else items=queueContext.items;
        const contextExclusions='excludedPersistentIds' in queueContext?queueContext.excludedPersistentIds:undefined;
        const excluded=new Set(selectedQueueExclusions(e,contextExclusions,excludedPersistentIds(vm)).map(persistentIdKey));
        items=items.filter(item=>!excluded.has(persistentIdKey(item.persistentId))).slice(Math.max(0,('index' in queueContext?queueContext.index:0)||0));
        if(!await playOneSongPerArtist(items,minutes,reward))throw new Error('Chưa tạo được hàng chờ ngẫu nhiên theo nghệ sĩ.');
        c.ptoast('Đang phát ngẫu nhiên một bài cho mỗi nghệ sĩ.');close();presentPlayback(presentation);return;
      }
      const lib=vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary;
      let ok=false;
      let usedSmart=false;
      if(!oldestFirst&&queueContext.kind==='playlist'){
        const smartRes=await playPlaylistWithShuffleStrategyInNativeApp(queueContext.playlistId,selectedQueueExclusions(e,queueContext.excludedPersistentIds,excludedPersistentIds(vm)),lib,{minutes,fixedPersistentId:e.applePid,bonus:reward});
        if(smartRes.handled){ok=smartRes.ok;usedSmart=smartRes.strategy==='smart';}
        else ok=await playPlaylistInNativeApp(queueContext.playlistId,'shuffle',start,selectedQueueExclusions(e,queueContext.excludedPersistentIds,excludedPersistentIds(vm)),reward);
      }else if(!oldestFirst&&(queueContext.kind==='section'||queueContext.kind==='nativeQueue')){
        const smartRes=await playSectionWithShuffleStrategyInNativeApp(queueContext.items,queueContext.index,lib,reward,minutes);
        if(smartRes.handled){ok=smartRes.ok;usedSmart=smartRes.strategy==='smart';}
        else ok=await playSectionFromHereInNativeApp(await catalogQueueItems(queueContext.items),queueContext.index,'shuffle',reward,false,minutes,oldestFirst);
      }else{
        ok=queueContext.kind==='album'
          ? await playAlbumInNativeApp(queueContext.artist,queueContext.album,'shuffle',start,selectedQueueExclusions(e,queueContext.excludedPersistentIds,excludedAlbumPersistentIds(vm,queueContext.artist,queueContext.album)),reward)
          : queueContext.kind==='playlist'
            ? await playPlaylistInNativeApp(queueContext.playlistId,'shuffle',start,selectedQueueExclusions(e,queueContext.excludedPersistentIds,excludedPersistentIds(vm)),reward)
            : await playSectionFromHereInNativeApp(await catalogQueueItems(queueContext.items),queueContext.index,'shuffle',reward,false,minutes,oldestFirst);
      }
      if(!ok)throw new Error('Chưa tạo được hàng chờ xáo trộn từ bài này.');
      c.ptoast(oldestFirst?'Đang phát các bài lâu chưa nghe trước.':usedSmart?`Đang Smart Shuffle từ bài này · ${queueLabel}.`:`Đang xáo trộn từ bài này · ${queueLabel}.`);close();presentPlayback(presentation);
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa điều khiển được Apple Music.');
    } finally {
      setNativeQueueBusy(false);
    }
  }
  const nativeControls=(IOS_APP||BROWSER_PREVIEW)&&e.kind==='song'&&!!(e.applePid || e.artist&&e.title);
  const nativeControlsDisabled=(!IOS_APP&&!BROWSER_PREVIEW)||!!nativeBusy;
  const nativePrimaryAction:NativeTrackAction=e.queueContext||e.primaryPlay?'play':'playpause';
  const queueLabel=e.queueContext?.label || (e.queueContext?.kind==='album'?e.queueContext.album:'Danh sách hiện tại');
  const queueTotal=e.queueContext?.kind==='section'||e.queueContext?.kind==='nativeQueue'
    ? e.queueContext.items.filter(item=>item.persistentId?.trim()||item.storeId?.trim()||item.artist?.trim()&&item.title?.trim()).length
    : e.queueContext&&'itemCount' in e.queueContext?e.queueContext.itemCount:undefined;
  const queueRemaining=e.queueContext?.kind==='section'||e.queueContext?.kind==='nativeQueue'
    ? e.queueContext.items.slice(Math.max(0,e.queueContext.index)).filter(item=>item.persistentId?.trim()||item.storeId?.trim()||item.artist?.trim()&&item.title?.trim()).length
    : e.queueContext&&'itemCount' in e.queueContext&&e.queueContext.itemCount!=null
      ? Math.max(0,e.queueContext.itemCount-(e.queueContext.index || 0))
      : undefined;
  const excludedIds=excludedPersistentIds(vm);
  const albumLibraryMatches=vm?.nowPlayingLibrary?.filter((track:any)=>{
      const fold=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').trim();
      return fold(canonicalAlbum(track.albumArtist||track.album_artist||track.artist,track.album))===fold(canonicalAlbum(e.artist,e.title))
        && fold(track.albumArtist||track.album_artist||track.artist)===fold(e.artist)
        && !isDislikedSong(track);
    }) || [];
  const albumQueueTrackCount=e.kind==='album'
    ? vm?.nowPlayingLibrary?.length ? albumLibraryMatches.length : e.queueContext&&'itemCount' in e.queueContext ? e.queueContext.itemCount : undefined
    : undefined;
  const albumMergeRows=vm?.nowPlayingLibrary || vm?.playlistLibrary || [];
  const albumMergeCandidatesForEntity=useMemo(()=>e.kind==='album'
    ? albumMergeCandidates(albumMergeRows,e.artist,e.title,albumMergeQuery):[],[albumMergeQuery,albumMergeRows,e.artist,e.kind,e.title]);
  const albumMergeSourceTracks=e.kind==='album'?new Set(albumMergeRows.filter((row:any)=>{
    const fold=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').trim();
    return fold(row?.albumArtist || row?.album_artist || row?.artist)===fold(e.artist)
      && fold(row?.originalAlbum || row?.album)===fold(e.title);
  }).map((row:any)=>String(row?.id || row?.track_id || row?.statsTrackId || row?.applePid || row?.apple_pid || row?.persistentId || row?.title))).size:0;
  const albumMergeReview=albumMergeTarget&&e.kind==='album'?albumMergePreview({artist:e.artist,title:e.title,tracks:albumMergeSourceTracks},albumMergeTarget):null;
  const openAlbumMerge=()=>{
    setAlbumMergeQuery('');
    const first=albumMergeCandidates(albumMergeRows,e.artist,e.title)[0] || null;
    setAlbumMergeTarget(first);setAlbumMergeStatus('');setAlbumMergeOpen(true);
  };
  const commitAlbumMerge=async()=>{
    if(e.kind!=='album'||!albumMergeTarget||albumMergeBusy)return;
    if(typeof navigator!=='undefined'&&navigator.onLine===false){setAlbumMergeStatus('Cần kết nối mạng để lưu gộp album. Dữ liệu hiện tại chưa thay đổi.');return;}
    setAlbumMergeBusy(true);setAlbumMergeStatus('');
    const response=await mergeAlbumEdition({artist:e.artist,target:albumMergeTarget.title,edition:e.title});
    setAlbumMergeBusy(false);
    if(response.status!==200){setAlbumMergeStatus(response.status==='mạng'?'Chưa kết nối được máy chủ; album chưa được gộp.':response.data?.error || 'Chưa lưu được gộp album.');return;}
    setAlbumMergeStatus('');setAlbumMergeOpen(false);
    c.ptoast(`Đã gộp ${e.title} vào ${albumMergeTarget.title}.`);
    exit(()=>{onDismiss();c.go('album',albumId(e.artist,albumMergeTarget.title));});
  };
  const nativeAlbumControls=(IOS_APP||BROWSER_PREVIEW)&&e.kind==='album'&&!!e.artist&&!!e.title;
  const savedCover=e.kind==='album'?artwork?.albums?.[`${e.artist}\u001f${e.title}`]:
    e.kind==='song'?artwork?.tracks?.[resolvedSongID || e.id || '']:undefined;
  const generatedCover=savedCover?.includes('/album-covers/image/')?savedCover:undefined;
  const image=(e.kind==='album'?fixedAlbumCover(e.artist,e.title):'') || (e.kind==='artist'?artistAvatar:undefined) || albumPullImage || generatedCover || e.image || (e.kind==='artist'?artwork?.artists?.[e.artist]:e.kind==='album'?artwork?.albums?.[`${e.artist}\u001f${e.title}`]:artwork?.tracks?.[e.id || '']);
  const loadedRankHistory=e.kind==='song'&&songHistoryDetail?.rankHistory?.length
    ? <ShortcutRankHistoryLine rows={songHistoryDetail.rankHistory} currentRank={Number(songHistoryDetail?.allTime?.rank) || undefined}/>
    : undefined;
  const finalSongMetrics=e.kind==='song'?rankedMetricLabels(e.plays,e.listening,rankWeight ?? e.rankWeight,
    songHistoryDetail?.allTime?effectivePlayCount(songHistoryDetail.allTime):undefined,
    songHistoryDetail?.allTime?effectiveListeningHours(songHistoryDetail.allTime):undefined):null;
  const headerEntity={...e,...(e.kind==='artist'?artistSummary:null),...finalSongMetrics,image,rankHistory:e.rankHistory || loadedRankHistory};
  const badgeDetail=e.kind==='song'?songHistoryDetail:entityHistoryDetail;
  const badgeRank=Number(e.kind==='song'?badgeDetail?.allTime?.rank:badgeDetail?.currentRank)||0;
  const badgePoints=(e.kind==='song'?(badgeDetail?.rankHistory || []):(badgeDetail?.rows || []))
    .map((row:any)=>({rank:Number(row?.rank),period:String(row?.period || '')}))
    .filter((point:{rank:number;period:string})=>point.rank>0 && point.rank !== badgeRank);
  const badgeBest=badgePoints.reduce((best:{rank:number;period:string}|undefined,point:{rank:number;period:string})=>!best || point.rank<best.rank?point:best,undefined);
  const rankBadge=badgeRank?{rank:badgeRank,change:badgeBest?badgeBest.rank-badgeRank:undefined,comparison:badgeBest?.period || undefined}:undefined;
  return createPortal(<div {...motionProps} data-covered={!!playlistMenu || undefined} className={`shortcut-backdrop${anchor?' mac-context-shortcut':''}`}
    onClickCapture={motionProps.onClickCapture}
    onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <div {...(anchor?{}:swipeDismiss)} ref={panel} role="dialog" aria-modal={anchor?undefined:true} aria-label={(showIncludedOnly?'Playlist chứa bài: ':'Shortcut actions: ')+e.title} className={`shortcut-sheet${showIncludedOnly?' is-included-playlists':''}`}
      style={{...(anchor&&menuPosition?{left:menuPosition.x,top:menuPosition.y}:{}),...(lockedSheetHeight?{height:lockedSheetHeight,maxHeight:lockedSheetHeight}:{})}} onKeyDown={event=>{
      if(event.key==='Escape'){event.preventDefault();close();}
      if(event.key==='Tab'){
        const buttons=Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []);
        const first=buttons[0],last=buttons[buttons.length-1];
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
      }
    }}>
      <ShortcutSheetNav canBack={!showIncludedOnly&&canBack} back={back} close={close}/>
      {!e.actionsOnly&&<ShortcutEntityHeader
        entity={headerEntity}
        onDetail={detail}
        canDetail={e.kind==='song'?!!(resolvedSongID||e.detail):!!(e.title||e.artist)}
        rankBadge={rankBadge}
      />}
      {!e.actionsOnly&&e.kind==='artist'&&<ArtistRankCards line={headerEntity.artistRankLine || '1 tháng – · 100 ngày – · từ 04/2024 – · All time –'}/>}
      {!e.actionsOnly&&e.kind==='artist'&&headerEntity.artistLastDays!=null&&<div className={`shortcut-artist-recency${headerEntity.artistLastOverdue?' is-overdue':''}`} role="status">
        {headerEntity.artistLastOverdue
          ? <>Đã lâu chưa nghe: {headerEntity.artistLastDays} ngày · vượt mức trung bình {headerEntity.artistGap || 'chưa xác định'}</>
          : <>Nghe gần nhất {headerEntity.artistLastDays} ngày trước · trung bình {headerEntity.artistGap || 'chưa xác định'}</>}
      </div>}
      {!e.actionsOnly&&e.kind!=='song'&&!(IOS_APP||BROWSER_PREVIEW)&&<ShortcutEntityHistoryChart detail={entityHistoryDetail} state={historyState} name={e.title || e.artist}/>}
      {nativeControls&&<div className="shortcut-native-group" role="group" aria-label="Điều khiển và hàng chờ Apple Music">
        {playOptions?<PlayPresentationChoices disabled={nativeControlsDisabled} target={{title:e.title||e.artist,trackCount:e.kind==='song'?1:undefined,durationSec:e.durationSeconds}} onBack={()=>setPlayOptions(false)} onSelect={(mode,minutes)=>void nativeMusic('play',mode,minutes)}/>:<div className={`shortcut-native-controls`}>
          <button type="button" disabled={nativeControlsDisabled} aria-label="Play next" aria-description="Play next" onClick={()=>void nativeMusic('next')}><span aria-hidden="true">{nativeBusy==='next'?'…':<NativeControlIcon kind="next"/>}</span></button>
          <button type="button" disabled={nativeControlsDisabled} aria-label="Phát sau" aria-description="Phát sau" onClick={()=>void nativeMusic('after')}><span aria-hidden="true">{nativeBusy==='after'?'…':<NativeControlIcon kind="after"/>}</span></button>
          <PlayOptionsButton disabled={nativeControlsDisabled} target={{title:e.title||e.artist,trackCount:e.kind==='song'?1:undefined,durationSec:e.durationSeconds}} label={nativePrimaryAction==='play'?'Phát':'Play/Pause'} onPlay={()=>void nativeMusic(nativePrimaryAction)} onOptions={()=>setPlayOptions(value=>!value)}><span aria-hidden="true">{nativeBusy===nativePrimaryAction?'…':<NativeControlIcon kind={nativePrimaryAction}/>}</span></PlayOptionsButton>
          <button type="button" disabled={nativeControlsDisabled} aria-label="Play last" aria-description="Play last" onClick={()=>void nativeMusic('last')}><span aria-hidden="true">{nativeBusy==='last'?'…':<NativeControlIcon kind="last"/>}</span></button>
        </div>}
        {e.queueContext?<FromHereActions key={shortcutKey(e)} label={queueLabel} count={queueRemaining} totalCount={queueTotal} startIndex={e.queueContext.index} disabled={(!IOS_APP&&!BROWSER_PREVIEW)||nativeQueueBusy||!!nativeBusy} oneSongPerArtist={e.queueContext.kind==='playlist'&&isOneSongPerArtist({kind:'playlist',id:e.queueContext.playlistId,title:queueLabel})} energySource={e.queueContext.kind==='playlist'?{kind:'playlist',playlistId:e.queueContext.playlistId}:e.queueContext.kind==='album'?{kind:'album',artist:e.queueContext.artist,title:e.queueContext.album,library:vm?.nowPlayingLibrary||vm?.playlistLibrary}:{kind:'tracks',tracks:e.queueContext.items}} onShuffle={(mode,minutes,oldestFirst)=>void nativeShuffleFromHere(mode,minutes,oldestFirst,!oldestFirst&&e.queueContext?.kind==='playlist'&&isOneSongPerArtist({kind:'playlist',id:e.queueContext.playlistId,title:queueLabel}))} onArtistShuffle={e.queueContext.kind==='playlist'?(()=>{const playlistId=e.queueContext.playlistId;return (minutes?:number)=>void nativeShuffleFromHere('normal',minutes,false,!isOneSongPerArtist({kind:'playlist',id:playlistId,title:queueLabel}));})():undefined} onPlay={(mode,minutes)=>void nativeQueueFromHere(mode,false,minutes)} onPlayAll={(mode,minutes)=>void nativeQueueFromHere(mode,true,minutes)} onLast={()=>void nativeLastFromHere()}/>:null}
      </div>}
      {showIncludedOnly&&<div className="shortcut-included-only">
        <div className="shortcut-included-only-heading"><strong>Playlist chứa bài</strong></div>
        <div className="included-playlists-list">
          {includedPlaylists===null?<div className="shortcut-playlist-included-status" role="status">Đang tải playlist…</div>
            :includedPlaylistsError?<div className="shortcut-playlist-included-status" role="status">Chưa tải được danh sách playlist.</div>
            :includedPlaylists.length===0?<div className="shortcut-playlist-included-status">Không có trong playlist nào.</div>
            :includedPlaylists.map(playlist=><IncludedPlaylistRow key={playlist.id} playlist={playlist} onMenu={()=>setPlaylistMenu(playlist)} onOpen={()=>goDirect(()=>c.go('playlist',playlist.id))}/>)}
        </div>
      </div>}
      {nativeStatus&&(!BROWSER_PREVIEW||MAC_DESKTOP)&&<div className="shortcut-status t3" role="status">{nativeStatus}</div>}
      {nativeAlbumControls&&<div className="shortcut-native-group" role="group" aria-label="Điều khiển album Apple Music">
        
        <FromHereActions fullQueueLines key={shortcutKey(e)} label={e.title} count={albumQueueTrackCount??undefined} oldestFirst={isOldestFirst({kind:'album',artist:e.artist,title:e.title})} energySource={{kind:'album',artist:e.artist,title:e.title,library:vm?.nowPlayingLibrary||vm?.playlistLibrary}} disabled={!!nativeAlbumBusy||nativeQueueBusy} onShuffle={(mode,minutes,oldestFirst)=>void nativeAlbum('shuffle',mode,minutes,oldestFirst)} onPlay={(mode,minutes)=>void nativeAlbum('play',mode,minutes)} onLast={()=>void nativeAlbum('last')}/>
      </div>}
      {e.kind==='song'&&<>
        <div className="shortcut-icon-actions shortcut-navigation-group" role="group" aria-label="Đi tới nghệ sĩ hoặc album">
          <ShortcutMenuLink className="shortcut-icon-action" disabled={!e.artist} onMenu={openArtist} onOpen={()=>goDirect(goArtist)}><ShortcutIconLabel label="Go to Artist" kind="artist"/></ShortcutMenuLink>
          <ShortcutMenuLink className="shortcut-icon-action" disabled={!e.album} onMenu={()=>open(albumShortcut({title:e.album,artist:e.albumArtist||e.artist,img:artwork?.albums?.[`${e.albumArtist||e.artist}\u001f${e.album}`] || e.image,onTap:goAlbum}))} onOpen={()=>goDirect(goAlbum)}><ShortcutIconLabel label="Go to Album" kind="album"/></ShortcutMenuLink>
          <button type="button" className="shortcut-icon-action" aria-label="Open in Music" aria-description="Open in Music" disabled={sharing||!e.artist||!e.title} onClick={()=>void music()}><ShortcutIconLabel label={sharing?'Đang lấy liên kết…':'Open in Music'} kind="music"/></button>
        </div>
        <div className="shortcut-icon-actions shortcut-playlist-actions" role="group" aria-label="Playlist của bài hát">
          <AddToPlaylist onHold={e.queueContext?.kind==='playlist'?()=>{if(e.queueContext?.kind!=='playlist')return;requestPlaylistManagement({action:'remove',playlistId:e.queueContext.playlistId,pids:[e.applePid||''],indices:[e.bonusSource?.sourceIndex??-1],complete:close});}:undefined} key={shortcutKey(e)} compact onComplete={close} onOpenPlaylist={playlist=>c.go('playlist',playlist.id)} library={vm?.playlistLibrary || vm?.nowPlayingLibrary} track={{persistentId:e.applePid,storeId:e.storeId,artist:e.artist,title:e.title,album:e.album}}/>
          <button data-shortcut-action="playlist-included" className="shortcut-playlist-included-toggle shortcut-icon-action" type="button" aria-label="Playlist Included" aria-description="Playlist Included" onPointerDown={event=>event.stopPropagation()} onClick={event=>{
            event.preventDefault();event.stopPropagation();
            const height=panel.current?.getBoundingClientRect().height;
            if(height)setLockedSheetHeight(height);
            setShowIncludedOnly(true);
          }}><ShortcutIconLabel label="Playlist Included" kind="playlist"/><span className="shortcut-included-count">{includedPlaylists===null?'…':includedPlaylists.length}</span></button>
          <ListeningPlanButton item={{kind:"song",id:e.outsideLibrary?undefined:resolvedSongID||e.id,title:e.title,artist:e.artist,album:e.album,applePid:e.applePid,image:e.image,storeId:e.storeId,catalogUrl:e.catalogUrl,outsideLibrary:e.outsideLibrary,durationSeconds:e.durationSeconds}} notify={c.ptoast}/>
        </div>
        {showIncludedPlaylists&&!IOS_APP&&!BROWSER_PREVIEW&&<div id="shortcut-playlist-included" className="shortcut-playlist-included" role="group" aria-label={`Playlist có bài ${e.title}`}>
            {includedPlaylists===null?<div className="shortcut-playlist-included-status" role="status">Đang tải playlist…</div>
              :includedPlaylistsError?<div className="shortcut-playlist-included-status" role="status">Chưa tải được danh sách playlist.</div>
              :includedPlaylists.length===0?<div className="shortcut-playlist-included-status">Không có trong playlist nào.</div>
              :includedPlaylists.map(playlist=><ShortcutMenuLink key={playlist.id} onMenu={()=>setPlaylistMenu(playlist)} onOpen={()=>goDirect(()=>c.go('playlist',playlist.id))}>
                <span className="shortcut-playlist-included-index" aria-label={playlist.allTimeRank?`Hạng All time ${playlist.allTimeRank}`:undefined}>{playlist.allTimeRank}</span>
                <span className="shortcut-playlist-included-copy"><strong><PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/></strong><small>{playlist.path} · {playlist.items.length} bài</small></span>
                <span className="shortcut-playlist-included-chevron" aria-hidden="true">›</span>
              </ShortcutMenuLink>)}
          </div>}
        <div className={`shortcut-icon-actions shortcut-secondary-actions shortcut-song-bottom-actions${showRankWeights?' weight-expanded':''}`} role="group" aria-label="Thao tác khác"> 
          {!showRankWeights&&songLeadingActions.map(action=><button key={action.label} className="shortcut-icon-action shortcut-muted-action" aria-label={action.label} aria-description={action.label} type="button" onClick={()=>exit(()=>{onDismiss();void action.onRun();})}><ShortcutIconLabel label={action.label} kind={shortcutActionKind(action.label)}/></button>)}
      {resolvedSongID&&<div className="shortcut-song-weight-inline" role="group" aria-label="Điều chỉnh trọng số">
        {!showRankWeights&&<button type="button" className="shortcut-icon-action shortcut-rank-weight-toggle" aria-label={rankWeightButtonLabel} aria-description={rankWeightButtonLabel} disabled={rankWeight===undefined||stopRating===undefined||noRating===undefined||stopRatingAt===undefined||rankWeightBusy} aria-expanded={showRankWeights} onClick={()=>setShowRankWeights(value=>!value)}><span className="shortcut-weight-value">{rankWeight===undefined?'…':noRating?'—':stopRating?'0':`${rankWeight}×`}</span><ShortcutIconLabel label={rankWeightButtonLabel} kind="weight"/></button>}
        {showRankWeights&&rankWeight!==undefined&&stopRating!==undefined&&noRating!==undefined&&<div className="shortcut-rank-weight-picker" role="group" aria-label="Hệ số chia lượt nghe dùng để xếp hạng">
          <button type="button" className={`no-rating${noRating?' on':''}`} disabled={rankWeightBusy} aria-pressed={noRating} onClick={()=>void toggleNoRating()}>No rating</button>
          <button type="button" className={`stop-rating${stopRating?' on':''}`} disabled={rankWeightBusy} aria-pressed={stopRating} onClick={()=>void toggleStopRating()}><span>Stop</span>{stopRating&&stopRatingDateLabel&&<small>Từ {stopRatingDateLabel}</small>}</button>
          {[.25,.5,.75].map(weight=><button key={weight} type="button" className={rankWeight===weight?'on':''} disabled={rankWeightBusy} aria-pressed={rankWeight===weight} onClick={()=>void setContextualSongWeight(rankWeight===weight?1:weight)}>{rankWeightDivisorLabel(weight)}</button>)}
        </div>}
      </div>}


        {!showRankWeights&&selectMany&&(e.historySelectable||e.queueContext?.kind==='nativeQueue')&&<button type="button" className="shortcut-icon-action shortcut-queue-select" aria-label={e.historySelectable?"Chọn nhiều bài trong lịch sử":"Chọn nhiều bài trong hàng chờ"} onClick={selectMany}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="m7 12 3 3 7-7"/></svg><span>Chọn nhiều</span></button>}
        {!showRankWeights&&canFindSongInTop100(e,songHistoryDetail)&&<button type="button" className="shortcut-find shortcut-icon-action" aria-label={findLabel} aria-description={findLabel} onClick={find}><ShortcutIconLabel label={findLabel} kind="top"/></button>}
        {e.addToLibrary&&<button type="button" className="shortcut-icon-action shortcut-library-add" disabled={(!IOS_APP&&!BROWSER_PREVIEW)||addingToLibrary||addedToLibrary} aria-busy={addingToLibrary} aria-label={addingToLibrary?'Adding to library…':addedToLibrary?'Added to library':'Add to library'} aria-description={addingToLibrary?'Adding to library…':addedToLibrary?'Added to library':'Add to library'} onClick={()=>void addToLibrary()}><span className="shortcut-library-add-symbol" aria-hidden="true">{addingToLibrary?'…':addedToLibrary?'✓':'+'}</span></button>}
        </div>
      </>}
      {e.kind==='album'&&<>
        <div className="shortcut-icon-actions shortcut-navigation-group" role="group" aria-label="Điều hướng album">
          <ShortcutMenuLink className="shortcut-icon-action" disabled={!e.artist} onMenu={openArtist} onOpen={()=>goDirect(goArtist)}><ShortcutIconLabel label="Go to Artist" kind="artist"/></ShortcutMenuLink>
          <button type="button" className="shortcut-icon-action" disabled={!e.artist||!e.title||albumPullBusy||albumCoverBusy} aria-busy={albumCoverBusy} aria-label="Tạo cover cho album và các bài hát" onClick={()=>void createAlbumCover()}><ShortcutIconLabel label={albumCoverBusy?'Đang tạo…':'Tạo cover'} kind="generate"/></button>
          <button type="button" className="shortcut-icon-action" aria-label="Open in Music" aria-description="Open in Music" disabled={sharing||!e.artist||!e.title} onClick={()=>void music()}><ShortcutIconLabel label={sharing?'Đang lấy liên kết…':'Open in Music'} kind="music"/></button>
        </div>
       <div className="shortcut-icon-actions shortcut-secondary-actions" role="group" aria-label="Thao tác album">
          <FavoriteAction item={{kind:'album',artist:e.artist,title:e.title}} favorite={albumFavorite} disabled={!e.artist||!e.title} onError={c.ptoast} onToggle={()=>{const next=toggleAlbumFavorite(e.artist,e.title,image);c.ptoast(next?'Đã thêm album vào Yêu thích.':'Đã bỏ album khỏi Yêu thích.');}}/>
          <button type="button" className="shortcut-icon-action" aria-expanded={albumMergeOpen} aria-controls="shortcut-album-merge" onClick={openAlbumMerge}><ShortcutIconLabel label="Merge album" kind="merge"/></button>
          {e.artist&&e.title&&<PlanBookmarkButton saved={albumSaved||!!localAlbumPlan} onToggle={toggleAlbumSaved}/>}
        </div>
        {e.kind==='album'&&!e.outsideLibrary&&Number(entityHistoryDetail?.currentRank??e.allTimeRank)>=1&&Number(entityHistoryDetail?.currentRank??e.allTimeRank)<=25&&<div className="shortcut-icon-actions shortcut-secondary-actions shortcut-album-ranking-row" role="group" aria-label="Xếp hạng album">
          <button type="button" className="shortcut-find shortcut-icon-action" aria-label={findLabel} aria-description={findLabel} onClick={find}><ShortcutIconLabel label={findLabel} kind="top"/></button>
        </div>}
        {albumMergeOpen&&<div id="shortcut-album-merge" className="shortcut-album-merge" role="group" aria-label={`Chọn album đích cho ${e.title}`}>
          <label>Tìm album cùng nghệ sĩ<input value={albumMergeQuery} placeholder="Tên album" onChange={event=>{setAlbumMergeQuery(event.target.value);setAlbumMergeTarget(null);}}/></label>
          <div className="shortcut-album-merge-candidates" role="listbox" aria-label="Album có thể gộp">
            {albumMergeCandidatesForEntity.length?albumMergeCandidatesForEntity.map(candidate=><button type="button" role="option" aria-selected={albumMergeTarget?.title===candidate.title} key={candidate.title} onClick={()=>{setAlbumMergeTarget(candidate);setAlbumMergeStatus('');}}>
              <strong>{candidate.title}</strong><small>{[candidate.year,candidate.tracks&&`${candidate.tracks} bài trong Stats`].filter(Boolean).join(' · ')}</small>
            </button>):<p>Không tìm thấy album khác của {e.artist}.</p>}
          </div>
          {albumMergeReview&&<div className="shortcut-album-merge-review" role="status">
            <strong>Xem trước</strong>
            <span>{albumMergeReview.edition} → {albumMergeReview.target}</span>
            <small>Giữ nguyên {albumMergeReview.sourceTracks}+{albumMergeReview.targetTracks} bản ghi bài hát, lượt nghe và metadata; chỉ gộp thành một album {albumMergeReview.groupedTracks} bài trong Stats.</small>
          </div>}
          {albumMergeStatus&&<div className="shortcut-status t3" role="status">{albumMergeStatus}</div>}
          <div className="shortcut-album-merge-actions">
            <button type="button" onClick={()=>{setAlbumMergeOpen(false);setAlbumMergeStatus('');}}>Huỷ</button>
            <button type="button" className="primary" disabled={!albumMergeTarget||albumMergeBusy} onClick={()=>void commitAlbumMerge()}>{albumMergeBusy?'Đang gộp…':'Xác nhận gộp'}</button>
          </div>
        </div>}
      </>}
      {e.kind==='artist'&&<div className="shortcut-icon-actions shortcut-secondary-actions shortcut-artist-actions">
        <button type="button" className={`shortcut-icon-action playlist-rank-exclude-action${artistRankExcluded?' is-active':''}`} disabled={!artistRankLoaded||artistRankBusy} aria-pressed={artistRankExcluded} aria-label={artistRankExcluded?'Đưa lại vào xếp hạng':'Loại khỏi xếp hạng'} onClick={()=>void toggleArtistRanking()}><ShortcutIconLabel label={artistRankExcluded?'Đưa lại vào xếp hạng':'Loại khỏi xếp hạng'} kind="rankExclude"/></button>
        <button type="button" className="shortcut-icon-action shortcut-artist-cover-action" disabled={artistCoverBusy||!e.artist} aria-busy={artistCoverBusy} aria-label="Tạo cover nghệ sĩ" onClick={()=>void createArtistCover()}><ShortcutIconLabel label={artistCoverBusy?'Đang tạo…':'Tạo cover'} kind="generate"/></button>

        <button type="button" className="shortcut-find shortcut-icon-action" aria-label={findLabel} aria-description={findLabel} onClick={find}><ShortcutIconLabel label={findLabel} kind="top"/></button>
        <button type="button" className="shortcut-icon-action" aria-label="Open in Music" aria-description="Open in Music" disabled={sharing||!e.artist} onClick={()=>void music()}><ShortcutIconLabel label={sharing?'Đang lấy liên kết…':'Open in Music'} kind="music"/></button>
      </div>}
      {!!trailingActions.length&&<div className="shortcut-icon-actions shortcut-secondary-actions" role="group" aria-label="Thao tác khác">
        {trailingActions.map(action=><button key={action.label} className={`shortcut-icon-action${action.symbol==='⊘'?' shortcut-muted-action':''}`} aria-label={action.label} aria-description={action.label} type="button" onClick={()=>exit(()=>{onDismiss();void action.onRun();})}><ShortcutIconLabel label={action.label} kind={shortcutActionKind(action.label)}/></button>)}
      </div>}


      {linkError&&<div className="shortcut-status t3" role="status">{linkError}</div>}
      <button type="button" className="shortcut-close" onClick={close}>Đóng</button>
      {playlistMenu&&<PlaylistShortcutSheet library={vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary} playlist={playlistMenu} artwork={vm?.playlistArtwork || {}} excludedIds={excludedIds} c={c} back={()=>setPlaylistMenu(null)} close={onDismiss}/>}
    </div>
  </div>,anchor?document.body:portalTarget);
}

export function PlaylistShortcutSheet({playlist,library,artwork,excludedIds,c,canBack=true,back:onBack,close:onDismiss}:{playlist:Playlist;library?:any[];artwork:Record<string,string>;excludedIds:string[];c:Ctx;canBack?:boolean;back:()=>void;close:()=>void}) {
  const showTopPlaylist=usePlaylistTopMenu(playlist.id,library);
  useSyncExternalStore(subscribePlaylistCovers,playlistCoverSnapshot,playlistCoverSnapshot);
  useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
  const portalTarget=usePanePortalTarget();
  const {close,exit,motionProps}=useSheetMotion(onDismiss,'fade');
  const back=()=>exit(onBack,'fade');
  const swipeDismiss=useSheetSwipeDismiss(close);
  const [busy,setBusy]=useState<'play'|'shuffle'|'next'|'after'|'last'|'music'|'cover'|''>('');
  const [,setPebble]=useState(!!(playlist.favorite || playlist.favourite));
  const [rankExcluded,setRankExcluded]=useState(()=>isPlaylistRankExcluded(playlist));
  const [favorite,setFavorite]=useState(()=>isPlaylistFavorite(playlist));
  const playlistItemKeys=new Set(playlist.items.map(persistentIdKey));
  const playlistExcludedIds=excludedIds.filter(id=>playlistItemKeys.has(persistentIdKey(id)));
  const excludedPlaylistKeys=new Set(playlistExcludedIds.map(persistentIdKey));
  const playablePlaylistCount=Math.max(0,playlist.items.length-playlist.items.filter(id=>excludedPlaylistKeys.has(persistentIdKey(id))).length);
  const run=async(kind:'play'|'shuffle'|'next'|'after'|'last'|'music',presentation:PlayPresentation='normal',minutes?:number,oldestFirst=false,oneSongPerArtist=false)=>{
    if(busy)return;
    setBusy(kind);
    try {
      let ok=false;
      let usedSmart=false;
      if(kind==='music'){
        ok=await openPlaylistInMusicNativeApp(playlist.id);
      }else if(oneSongPerArtist&&kind==='shuffle'&&!oldestFirst){
        ok=await playPlaylistOneSongPerArtistInNativeApp(playlist.id,playlistExcludedIds,minutes);
      }else if(kind==='shuffle'&&!oldestFirst){
        const smartRes=await playPlaylistWithShuffleStrategyInNativeApp(playlist.id,playlistExcludedIds,library,{minutes});
        if(smartRes.handled){ok=smartRes.ok;usedSmart=smartRes.strategy==='smart';}
        else ok=await playPlaylistInNativeApp(playlist.id,kind,{minutes,oldestFirst},playlistExcludedIds,undefined,false,true);
      }else{
        ok=await playPlaylistInNativeApp(playlist.id,kind,{minutes,oldestFirst},playlistExcludedIds,undefined,false,kind==='shuffle'&&!oldestFirst);
      }
      if(!ok)throw new Error('Chỉ điều khiển Apple Music được trên iPhone.');
      c.ptoast(kind==='music'?'Đang mở playlist trong Apple Music.'
        :oneSongPerArtist?'Đang phát ngẫu nhiên một bài cho mỗi nghệ sĩ.':oldestFirst?'Đang phát các bài lâu chưa nghe trước.':kind==='shuffle'?(usedSmart?'Đang phát playlist ở chế độ Smart Shuffle.':'Đang phát playlist ở chế độ xáo trộn.'):kind==='play'?'Đang phát playlist.':kind==='next'?'Đã thêm playlist vào phát tiếp theo.':kind==='after'?'Đã thêm playlist vào Phát sau.':'Đã thêm playlist vào cuối hàng chờ.');
      close();
      if(kind==='play'||kind==='shuffle')await presentCollectionPlayback(c,presentation);
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa thực hiện được.');
    } finally { setBusy(''); }
  };
  const appendPlaylistFromHere=async()=>{
    if(busy)return;
    setBusy('last');
    try {
      const snapshot=await loadPlaylistSnapshot();
      const first=playlist.items.map(id=>({...snapshot?.tracks[id],persistentId:snapshot?.tracks[id]?.persistentId||id})).find(item=>!excludedPlaylistKeys.has(persistentIdKey(item.persistentId)));
      if(!first)throw new Error('Không có bài để thêm.');
      c.ptoast(await appendShortcutFromHere({kind:'song',title:first.title||'',artist:first.artist||'',applePid:first.persistentId,queueContext:{kind:'playlist',playlistId:playlist.id,excludedPersistentIds:playlistExcludedIds}}));close();
    }catch(error){c.ptoast(error instanceof Error?error.message:'Chưa thêm được playlist.');}
    finally{setBusy('');}
  };
  const generateCover=async()=>{
    if(busy)return;
    setBusy('cover');
    c.ptoast('Đang tạo cover bằng AI…');
    try {
      await generateAndAssignPlaylistCover(playlist);
      c.ptoast('Đã tạo và gán cover cho playlist.');
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa tạo được cover.');
    } finally { setBusy(''); }
  };
  return createPortal(<div {...motionProps} className="shortcut-backdrop shortcut-nested-backdrop" onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <div {...swipeDismiss} role="dialog" aria-modal="true" aria-label={'Playlist actions: '+playlist.name} className="shortcut-sheet" onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();back();}}}>
      <ShortcutSheetNav canBack={canBack} back={back} close={close}/>
      <button type="button" className="shortcut-heading shortcut-heading-link playlist-menu-heading" onClick={()=>{if(MAC_DESKTOP){close();requestPlaylistManagement({action:'update',playlist});}else exit(()=>{onDismiss();c.go('playlist',playlist.id);});}}>
        <PlaylistMenuCover name={playlist.name} items={playlist.items} artwork={artwork} cover={fixedPlaylistCover(playlist)}/>
        <PlaylistMenuMetadata playlist={playlist}/>
      </button>
      <div className="shortcut-native-group" role="group" aria-label="Điều khiển playlist Apple Music">
        
        <FromHereActions fullQueueLines key={playlist.id} label={<PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/>} count={playablePlaylistCount} oldestFirst={isOldestFirst({kind:'playlist',id:playlist.id,title:playlist.name})} oneSongPerArtist={isOneSongPerArtist({kind:'playlist',id:playlist.id,title:playlist.name})} energySource={{kind:'playlist',playlistId:playlist.id}} disabled={!!busy} onShuffle={(mode,minutes,oldestFirst)=>void run('shuffle',mode,minutes,oldestFirst,!oldestFirst&&isOneSongPerArtist({kind:'playlist',id:playlist.id,title:playlist.name}))} onArtistShuffle={minutes=>void run('shuffle','normal',minutes,false,!isOneSongPerArtist({kind:'playlist',id:playlist.id,title:playlist.name}))} onPlay={(mode,minutes)=>void run('play',mode,minutes)} onLast={()=>void appendPlaylistFromHere()}/>
      </div>
      <div className="shortcut-icon-actions shortcut-playlist-menu-actions" role="group" aria-label="Thao tác playlist">
        <FavoriteAction item={{kind:'playlist',id:playlist.id,title:playlist.name}} favorite={favorite} onError={c.ptoast} onToggle={()=>{const next=togglePlaylistFavorite(playlist);setFavorite(next);if(IOS_APP){void setPlaylistFavoriteInNativeApp(playlist.id,next).then(()=>setPebble(next)).catch(()=>{});}c.ptoast(next?'Đã thêm playlist vào Yêu thích.':'Đã bỏ playlist khỏi Yêu thích.');}}/>
        <button type="button" className="shortcut-icon-action playlist-generate-cover-action" disabled={!!busy} aria-label="Tạo cover bằng AI" aria-description="Tạo cover bằng AI" onClick={()=>void generateCover()}><ShortcutIconLabel label={busy==='cover'?'Đang tạo…':'Tạo cover'} kind="generate"/></button>
        <button type="button" className="shortcut-icon-action" disabled={!!busy} aria-label="Open in Music" aria-description="Open in Music" onClick={()=>void run('music')}><ShortcutIconLabel label={busy==='music'?'Đang mở trong Music':'Open in Music'} kind="music"/></button>
        <button type="button" className="shortcut-icon-action playlist-hide-action" aria-label="Ẩn playlist" aria-description="Ẩn playlist" onClick={()=>{togglePlaylistHidden(playlist);c.ptoast('Đã ẩn playlist trong Stats.');close();}}><ShortcutIconLabel label="Ẩn playlist" kind="hide"/></button>
        <button type="button" className={`shortcut-icon-action playlist-rank-exclude-action${rankExcluded?' is-active':''}`} aria-pressed={rankExcluded} aria-label={rankExcluded?'Đưa lại vào ranking':'Loại khỏi ranking'} aria-description={rankExcluded?'Đưa lại vào ranking':'Loại khỏi ranking'} onClick={()=>{const next=togglePlaylistRankExclude(playlist);setRankExcluded(next);c.ptoast(next?'Đã loại playlist khỏi ranking.':'Đã đưa playlist lại vào ranking.');}}><ShortcutIconLabel label={rankExcluded?'Đưa lại vào ranking':'Loại khỏi ranking'} kind="rankExclude"/></button>
        <ListeningPlanButton item={{kind:"playlist",id:playlist.id,title:playlist.name,image:fixedPlaylistCover(playlist)}} notify={c.ptoast}/>
        <PlaylistManagementActions playlist={playlist} close={close}/>
        {showTopPlaylist&&<button type="button" className="shortcut-find shortcut-icon-action" aria-label="Go to Top playlist" aria-description="Go to Top playlist" onClick={()=>exit(()=>{onDismiss();c.go('topPlaylists');})}><ShortcutIconLabel label="Go to Top playlist" kind="top"/></button>}
      </div>
      <button type="button" className="shortcut-close" onClick={close}>Đóng</button>
    </div>
  </div>,portalTarget);
}

export function RankFocus({c,rows,kind}:{c:Ctx;rows:any[];kind:'song'|'artist'}) {
  const focus=c.p.rankFocus;
  const match=focus?.kind===kind ? rows.slice(0,100).find(row=>shortcutKey(kind==='song'?songShortcut(row):artistShortcut(row))===focus.key) : undefined;
  const done=useRef<number>();
  useEffect(()=>{
    if(!match||!focus||done.current===focus.request)return;
    const frame=requestAnimationFrame(()=>{
      const el=Array.from(document.querySelectorAll<HTMLElement>('.screen-foreground [data-shortcut-key]')).find(node=>node.dataset.shortcutKey===focus.key);
      if(el){el.scrollIntoView({block:'center'});el.focus({preventScroll:true});done.current=focus.request;}
    });
    return ()=>cancelAnimationFrame(frame);
  },[match,focus]);
  if(!focus||focus.kind!==kind)return null;
  return null;
}

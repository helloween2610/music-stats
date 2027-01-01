import {largeCacheStorage} from './large-cache';
import {createIosPlaylistRemovalTracker} from './ios-playlist-removal';
import {loadPlaylistActivityInNativeApp} from './ios-bridge';
import {playlistChangeRefresh} from './playlist-change-refresh';
import {playlistRankingEpoch, RANKING_REFRESH_EVENT} from './ranking-refresh';
import {playlistContentWeight} from '../../../../shared/playlist-content-score';
import {playlistAbsoluteContentScore,playlistRawContentScore} from '../../../../shared/playlist-content-score';
import { qualifiedUsageTrackKeys, dailyUsageCounts, qualifiedUsageDays, qualifiedUsageTrackDays, playlistUsagePoints, qualifiedUsageActivity } from './playlist-usage-days';
import { API_BASE, API_TOKEN, CAN_WRITE, DATA_SOURCE, FETCH_TIMEOUT_MS } from "@/config";
import { fmtH, fmtPlays, per, vn } from './fmt';
import { elapsedAgeLabel, lastPlayedColor, type MetaItem } from './metadata';
import { LastGoodStore, cacheScope } from './last-good';
import { persistentIdKey } from './song-visibility';
import { BROWSER_PREVIEW, IOS_APP, MAC_APP } from '@/config';
import { loadLocalPlaylistProjectionSettingsInNativeApp, loadLocalSettingInNativeApp, loadNativePlaylistSnapshotInNativeApp, loadPlaylistPreferencesInNativeApp, savePlaylistPreferenceInNativeApp, syncPlaylistPreferenceCommandsInNativeApp } from './ios-bridge';
import { decodePlaylistProjectionSettings, PLAYLIST_PROJECTION_INDEX_KEY } from '../../../../shared/playlist-projection-transport';
import { registerOfflineStore } from './offline-snapshot';
import { readPlaylistRosterFile, readPlaylistRosterStatus, writePlaylistRosterDiagnostic, writePlaylistRosterFile } from './playlist-roster-file';
import type { PlaylistRosterPreparationResult } from './playlist-roster-startup';
import playlistFolders from '@/data/playlist-folders.json';
import playlistFavourites from '@/data/playlist-favourites.json';
import { applyPlaylistRankingFormula, PLAYLIST_RANKING_FORMULA_EDIT_EVENT, readPlaylistRankingFormula, type PlaylistRankingFormula } from './ranking-preferences';
import { canonicalAlbum } from './album-groups';
import { lastPlayedSeconds, latestLastPlayed } from './last-played';
export type PlaylistTrack = {
  title: string; artist?: string; album?: string; albumArtist?: string; duration?: number;
  year?: number; persistentId?: string; inLibrary?: boolean; missing?: boolean; disliked?: boolean;
  grouping?: string; disc?: number; trackNumber?: number;
  dateAdded?: string; lastPlayed?: string; updated?: string;
};
export type Playlist = {id:string; name:string; description?:string; folder:string; favourite?:boolean; favorite?:boolean; path:string; items:string[]; dateAdded?:string; dateCreated?:string; dateModified?:string; usageActivity?:number[]; usageTrackDays?:Record<string,number>;usageTrackKeysByDay?:Record<string,string[]>; usageDays?:Record<string,number>; usageSessions?:number; usageDepthSum?:number; usageLastPlayedAt?:number};
export type PlaylistPreferenceField='rankExcluded'|'hidden'|'favorite';
export type PlaylistPreferenceStamp={value:boolean;updatedAt:number;deviceId:string;commandId:string};
export type PlaylistPreferenceRecord={ids:string[];name:string;nameKey:string;rankExcluded?:PlaylistPreferenceStamp;hidden?:PlaylistPreferenceStamp;favorite?:PlaylistPreferenceStamp};
export type PlaylistSnapshot = {exportedAt:string|null; folders:string[]; playlists:Playlist[]; tracks:Record<string,PlaylistTrack>; source?:string; refreshedPlaylistIds?:string[]; bestAlbumPlaylist?:Playlist; localProjectionVersion?:number; folderTreeVersion?:number};
export const PLAYLIST_LOCAL_PROJECTION_SETTING=PLAYLIST_PROJECTION_INDEX_KEY;
export type PlaylistAuditionState = 'unplayed'|'played'|'skipped';
export const PLAYLIST_TILE_TONE_COUNT=9;
export function playlistTileToneStyle(seed:unknown) {
  const value=String(seed || 'playlist');
  let hash=2166136261;
  for(let index=0;index<value.length;index++)hash=Math.imul(hash^value.charCodeAt(index),16777619);
  const tone=(hash>>>0)%PLAYLIST_TILE_TONE_COUNT;
  return {
    backgroundColor:`var(--playlist-tone-${tone},var(--surface2))`,
  };
}
export const isAuditionPlaylist = (name:string) => /^[NM]_/i.test(name.trim());
export function playlistLastPlayedSeconds(value:unknown) {
  return lastPlayedSeconds(value as string|number|null|undefined);
}

export function mergePlaylistPlaybackDates(library:any[]|undefined, queue:any[]|undefined) {
  if(!library?.length || !queue?.length)return library;
  const latestByTrackId=new Map<string,{value:string;seconds:number}>();
  const latestByPersistentId=new Map<string,{value:string;seconds:number}>();
  for(const item of queue) {
    const seconds=playlistLastPlayedSeconds(item?.lastPlayed);
    if(!Number.isFinite(seconds))continue;
    const value={value:String(item.lastPlayed),seconds};
    const trackId=String(item?.trackID || item?.track_id || item?.libraryTrackId || '').trim();
    const persistentId=persistentIdKey(item?.id || item?.persistentID || item?.persistentId);
    if(trackId && seconds>(latestByTrackId.get(trackId)?.seconds ?? -Infinity))latestByTrackId.set(trackId,value);
    if(persistentId && seconds>(latestByPersistentId.get(persistentId)?.seconds ?? -Infinity))latestByPersistentId.set(persistentId,value);
  }
  let changed=false;
  const merged=library.map(row=>{
    const trackId=String(row?.id || row?.trackID || row?.track_id || row?.libraryTrackId || '').trim();
    const persistentId=persistentIdKey(row?.apple_pid || row?.persistentId || row?.persistentID);
    const live=(trackId?latestByTrackId.get(trackId):undefined) || (persistentId?latestByPersistentId.get(persistentId):undefined);
    const previous=playlistLastPlayedSeconds(latestLastPlayed(row?.last_played,row?.lastPlayed));
    if(!live || live.seconds<=previous)return row;
    changed=true;
    return {...row,last_played:live.value};
  });
  return changed?merged:library;
}
export function groupPlaylistAuditions<T>(rows:T[], classify:(row:T)=>{added:boolean;auditionState?:PlaylistAuditionState}) {
  const groups:{added:T[];unplayed:T[];played:T[];skipped:T[]}={added:[],unplayed:[],played:[],skipped:[]};
  for(const row of rows){
    const {added,auditionState}=classify(row);
    groups[added?'added':auditionState==='skipped'?'skipped':auditionState==='played'?'played':'unplayed'].push(row);
  }
  return groups;
}
export const PLAYLIST_SNAPSHOT_EVENT = 'music-stats:playlist-snapshot';
export const PLAYLIST_SNAPSHOT_REFRESH_EVENT = 'music-stats:playlist-snapshot-refresh';
export const PLAYLIST_ROSTER_PERSIST_EVENT = 'music-stats:playlist-roster-persist';
export const PLAYLIST_FOLDERS = [
  "_New Music", "__AEPHANEMER", "__MONO", "__WINTERSUN",
  "00_COLLECTION", "01_CREATIVE", "02_PAIN", "03_SCREAM",
] as const;
const HIDDEN_PLAYLIST_FOLDERS = ['_Everlasting.Light', '_Music Replay / _REPLAY', '_Music Replay / Most Played Songs'];
export function playlistMetricMode(folder:string,_track:PlaylistTrack,libraryReady:boolean,owned:boolean) {
  if(!libraryReady)return 'waiting';
  return !owned || folder==='_New Music' ? 'community' : 'local';
}

export function playlistTrackLibraryState(track:PlaylistTrack,native:{inLibrary?:boolean}|undefined,owned:unknown,libraryReady:boolean,declaredMembershipAuthoritative=false):boolean|undefined {
  // Native playlist rows come directly from the current Music library. Treat
  // that positive membership as authoritative even when the server row has an
  // older/differently formatted persistent ID and has not matched yet.
  if(native?.inLibrary===true)return true;
  if(native?.inLibrary===false)return false;
  if(declaredMembershipAuthoritative&&track.inLibrary===true)return true;
  if(declaredMembershipAuthoritative&&track.inLibrary===false)return false;
  if(owned)return true;
  // A populated library array is not necessarily complete on iOS. Missing
  // from that array is unknown unless a verified complete roster explicitly
  // declared membership; never turn partial bootstrap/native data into a
  // removal merely because some other rows loaded.
  if(libraryReady)return track.inLibrary;
  return track.inLibrary;
}

let snapshot: Promise<PlaylistSnapshot> | undefined;
let snapshotRefresh: Promise<PlaylistSnapshot> | undefined;
let nativeSnapshotRetry: Promise<PlaylistSnapshot|null> | undefined;
let lastSnapshot: PlaylistSnapshot | undefined;
let lastRawSnapshot: PlaylistSnapshot | undefined;
let playlistSnapshotRefreshPending = false;
let playlistStorage: Storage | undefined;
try { playlistStorage=window.localStorage; } catch {}
const playlistStoreScope=cacheScope(API_BASE,API_TOKEN);
const playlistSnapshotStore = new LastGoodStore(playlistStoreScope+':playlist-snapshot:v1',playlistStorage,(IOS_APP||MAC_APP)?12_000_000:1_500_000);
// Membership is intentionally separate from rule projection metadata. A short
// MPMediaQuery result must not replace the last complete roster just because
// the four projected Rating/Best-album playlists were available in SQLite.
const playlistRosterStore = new LastGoodStore(playlistStoreScope+':playlist-device-roster:v2',playlistStorage,(IOS_APP||MAC_APP)?12_000_000:1_500_000);
registerOfflineStore('playlists', playlistSnapshotStore);
registerOfflineStore('playlist-device-roster',playlistRosterStore);
const PLAYLIST_SNAPSHOT_CACHE_KEY='latest';
const PLAYLIST_ROSTER_CACHE_KEY='latest';
const PLAYLIST_ROSTER_VERIFIED='same-device-complete-v1';
const PLAYLIST_ROSTER_CANDIDATE='native-candidate-v1';
let playlistRosterFileHydration:Promise<void>|undefined;
let playlistRosterFileVerified=false;
let pendingPlaylistRosterFile:Awaited<ReturnType<typeof readPlaylistRosterFile>>|undefined;
let playlistRosterFileWrite:Promise<void>|undefined;
let playlistRosterFileWriteAgain:PlaylistSnapshot|undefined;
let macPlaylistRefreshScheduled=false;
function setPlaylistSnapshotRefreshPending(value:boolean) {
  if(playlistSnapshotRefreshPending===value)return;
  playlistSnapshotRefreshPending=value;
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(PLAYLIST_SNAPSHOT_REFRESH_EVENT,{detail:value}));
}
function scheduleMacPlaylistRefresh(task:()=>Promise<void>) {
  if(macPlaylistRefreshScheduled)return;
  macPlaylistRefreshScheduled=true;
  let waitingForVisible=false;
  const hidden=()=>typeof document!=='undefined'&&document.visibilityState==='hidden';
  const waitForVisible=()=>{
    if(waitingForVisible||typeof document==='undefined')return;
    waitingForVisible=true;
    const resume=()=>{
      if(hidden())return;
      document.removeEventListener('visibilitychange',resume);
      waitingForVisible=false;
      afterPaint();
    };
    document.addEventListener('visibilitychange',resume);
  };
  const start=()=>{
    if(hidden()){waitForVisible();return;}
    setTimeout(()=>{
      if(hidden()){waitForVisible();return;}
      void task().finally(()=>{macPlaylistRefreshScheduled=false;});
    },150);
  };
  function afterPaint(){
    const raf=typeof window!=='undefined'?window.requestAnimationFrame:undefined;
    if(raf)window.requestAnimationFrame(()=>window.requestAnimationFrame(start));
    else setTimeout(start,0);
  }
  afterPaint();
}
export function isPlaylistSnapshotRefreshPending() { return playlistSnapshotRefreshPending; }
function bundledPlaylistSnapshot() {
  return import('@/data/playlists.json').then(data=>data.default as PlaylistSnapshot);
}
function validPlaylistSnapshotShape(value:unknown,allowEmpty=false): value is PlaylistSnapshot {
  if(!value || typeof value!=='object' || Array.isArray(value))return false;
  const data=value as PlaylistSnapshot;
  if(!Array.isArray(data.folders)||!Array.isArray(data.playlists)||!data.tracks||typeof data.tracks!=='object'||Array.isArray(data.tracks))return false;
  const trackIds=new Set(Object.keys(data.tracks));
  if(!allowEmpty&&(!data.playlists.length||!trackIds.size))return false;
  let references=0;
  for(const playlist of data.playlists){
    if(!playlist||typeof playlist.id!=='string'||!playlist.id.trim()||typeof playlist.name!=='string'||!playlist.name.trim()||!Array.isArray(playlist.items))return false;
    for(const id of playlist.items){
      const track=typeof id==='string'?data.tracks[id]:undefined;
      if(!track||typeof track.title!=='string'||!track.title.trim())return false;
      references++;
    }
  }
  return allowEmpty||references>0;
}
export function usablePlaylistSnapshot(value:unknown): value is PlaylistSnapshot {
  return validPlaylistSnapshotShape(value,false);
}
function validMirroredPlaylistProjection(value:unknown):value is PlaylistSnapshot {
  return validPlaylistSnapshotShape(value,true)
    && textKey((value as PlaylistSnapshot).source)==='playlist local projection'
    && (value as PlaylistSnapshot).localProjectionVersion===1
    && (value as PlaylistSnapshot).playlists.every(isLocalPlaylistProjectionPlaylist);
}
function savedPlaylistSnapshot() {
  const saved=playlistSnapshotStore.get(PLAYLIST_SNAPSHOT_CACHE_KEY)?.data;
  if(!usablePlaylistSnapshot(saved))return undefined;
  // Playlist persistent IDs belong to one Apple Music library/device. A Mac
  // must never reuse the newer iPhone/server snapshot as its membership source.
  if(!playlistSnapshotMatchesNativePlatform(saved))return undefined;
  return saved;
}


async function serverPlaylistSnapshot() {
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const to = setTimeout(() => ctl?.abort(), FETCH_TIMEOUT_MS);
  try {
    const r = await fetch(API_BASE + "/library/playlists", { headers: { Authorization: "Bearer " + API_TOKEN }, signal: ctl?.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const data = await r.json();
    if (!usablePlaylistSnapshot(data)) throw new Error('invalid playlist snapshot');
    return data as PlaylistSnapshot;
  } finally { clearTimeout(to); }
}
const textKey = (value: unknown) => String(value || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g,' ');
const foldedPlaylistText=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const normalizedPlaylistId=(value:unknown)=>String(value || '').normalize('NFC').trim().toLowerCase();
const PLAYLIST_PREFERENCES_KEY='music-stats:playlist-preferences:v1';
const PLAYLIST_PREFERENCE_DEVICE_KEY='music-stats:playlist-preference-device:v1';
export const PLAYLIST_PREFERENCES_EVENT='music-stats:playlist-preferences-changed';

function preferenceStamp(value:unknown):PlaylistPreferenceStamp|undefined {
  if(!value||typeof value!=='object')return undefined;
  const row=value as any,updatedAt=Number(row.updatedAt),deviceId=String(row.deviceId||''),commandId=String(row.commandId||'');
  if(typeof row.value!=='boolean'||!Number.isSafeInteger(updatedAt)||updatedAt<=0||!deviceId||!commandId)return undefined;
  return {value:row.value,updatedAt,deviceId,commandId};
}
function preferenceRecord(value:unknown):PlaylistPreferenceRecord|undefined {
  if(!value||typeof value!=='object')return undefined;
  const row=value as any,name=String(row.name||'').trim(),nameKey=foldedPlaylistText(row.nameKey||name);
  const ids:string[]=[...new Set<string>((Array.isArray(row.ids)?row.ids:[]).map((id:unknown)=>normalizedPlaylistId(id)).filter((id:string)=>!!id))];
  if(!nameKey&&!ids.length)return undefined;
  return {ids,name,nameKey,rankExcluded:preferenceStamp(row.rankExcluded),hidden:preferenceStamp(row.hidden),favorite:preferenceStamp(row.favorite)};
}
function stampOrder(a?:PlaylistPreferenceStamp,b?:PlaylistPreferenceStamp) {
  if(!a)return -1;if(!b)return 1;
  return a.updatedAt-b.updatedAt||a.deviceId.localeCompare(b.deviceId)||a.commandId.localeCompare(b.commandId);
}
export function mergePlaylistPreferences(...sources:unknown[]):PlaylistPreferenceRecord[] {
  let records=sources.flatMap(source=>Array.isArray(source)?source:[]).map(preferenceRecord).filter((row):row is PlaylistPreferenceRecord=>!!row);
  const combine=(group:PlaylistPreferenceRecord[])=>group.reduce((current,next)=>({
    ids:[...new Set([...current.ids,...next.ids])],name:next.name||current.name,nameKey:next.nameKey||current.nameKey,
    rankExcluded:stampOrder(next.rankExcluded,current.rankExcluded)>=0?next.rankExcluded:current.rankExcluded,
    hidden:stampOrder(next.hidden,current.hidden)>=0?next.hidden:current.hidden,
    favorite:stampOrder(next.favorite,current.favorite)>=0?next.favorite:current.favorite,
  }));
  // A server record may bridge IDs that were learned independently on two
  // devices. Coalesce every intersecting component, not only the first hit.
  let changed=true;
  while(changed){
    changed=false;
    outer:for(let i=0;i<records.length;i++)for(let j=i+1;j<records.length;j++){
      if(!records[i].ids.some(id=>records[j].ids.includes(id)))continue;
      records.splice(i,1,combine([records[i],records[j]]));records.splice(j,1);changed=true;break outer;
    }
  }
  // When there is no ID bridge, folded-name fallback is safe only when the
  // name identifies exactly one pair. Three same-name components are
  // ambiguous and deliberately remain isolated.
  const byName=new Map<string,number[]>();
  records.forEach((record,index)=>{if(record.nameKey)byName.set(record.nameKey,[...(byName.get(record.nameKey)||[]),index]);});
  const pairs=[...byName.values()].filter(indexes=>indexes.length===2).sort((a,b)=>b[0]-a[0]);
  for(const [a,b] of pairs){records[a]=combine([records[a],records[b]]);records.splice(b,1);}
  return records;
}
export function readPlaylistPreferences():PlaylistPreferenceRecord[] {
  if(typeof window==='undefined')return [];
  try{return mergePlaylistPreferences(JSON.parse(window.localStorage.getItem(PLAYLIST_PREFERENCES_KEY)||'[]'));}catch{return [];}
}
function writePlaylistPreferences(records:PlaylistPreferenceRecord[],notify=true) {
  const next=mergePlaylistPreferences(records);
  let changed=true;
  try{const value=JSON.stringify(next);changed=window.localStorage.getItem(PLAYLIST_PREFERENCES_KEY)!==value;if(changed)window.localStorage.setItem(PLAYLIST_PREFERENCES_KEY,value);}catch{}
  if(changed&&notify){invalidatePlaylistSnapshot();try{window.dispatchEvent(new Event(PLAYLIST_PREFERENCES_EVENT));window.dispatchEvent(new Event(PLAYLIST_SNAPSHOT_EVENT));}catch{}}
  return next;
}
export function playlistPreferenceIdentity(playlist:Pick<Playlist,'id'|'name'>) {
  const rawId=String(playlist.id||'').normalize('NFC').trim();
  const id=normalizedPlaylistId(rawId),nameKey=foldedPlaylistText(playlist.name);
  return {id:id||undefined,rawId:rawId||undefined,nameKey,key:id?`id:${id}`:`name:${nameKey}`};
}
export function playlistPreferenceFor(playlist:Pick<Playlist,'id'|'name'>,records=readPlaylistPreferences()) {
  const identity=playlistPreferenceIdentity(playlist);
  if(identity.id){const exact=records.find(record=>record.ids.includes(identity.id!));if(exact)return exact;}
  const matches=records.filter(record=>record.nameKey===identity.nameKey);
  return matches.length===1?matches[0]:undefined;
}
export const isPlaylistHidden=(playlist:Pick<Playlist,'id'|'name'>,records=readPlaylistPreferences())=>playlistPreferenceFor(playlist,records)?.hidden?.value===true;
export const playlistFavoriteOverride=(playlist:Pick<Playlist,'id'|'name'>,records=readPlaylistPreferences())=>playlistPreferenceFor(playlist,records)?.favorite?.value;
export const isPlaylistFavorite=(playlist:Pick<Playlist,'id'|'name'> & Partial<Pick<Playlist,'favorite'|'favourite'>>,records=readPlaylistPreferences())=>{
  const override=playlistFavoriteOverride(playlist,records);
  return override!==undefined?override:!!(playlist.favorite||playlist.favourite||isFavouriteSongsPlaylist(playlist)||isConfiguredFavouritePlaylist(playlist));
};
export function filterHiddenPlaylistsForDisplay<T extends Pick<Playlist,'id'|'name'>>(playlists:readonly T[],records=readPlaylistPreferences()) {
  return playlists.filter(playlist=>!isPlaylistHidden(playlist,records));
}
export const isPlaylistRankExcluded=(playlist:Pick<Playlist,'id'|'name'>,records=readPlaylistPreferences())=>{
  const stamp=playlistPreferenceFor(playlist,records)?.rankExcluded;
  return stamp?stamp.value:readPlaylistRankExcludes().has(playlistRankExcludeKey(playlist));
};

export function playlistPreferenceDeviceId() {
  try{
    const saved=window.localStorage.getItem(PLAYLIST_PREFERENCE_DEVICE_KEY);if(saved)return saved;
    const id=`playlist-device:${globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
    window.localStorage.setItem(PLAYLIST_PREFERENCE_DEVICE_KEY,id);return id;
  }catch{return 'playlist-device:local';}
}
function playlistPreferenceCommandId(){return `playlist-preference:${globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`}`;}
function applyPlaylistPreferenceRecords(records:unknown) {
  const merged=mergePlaylistPreferences(readPlaylistPreferences(),records);
  writePlaylistPreferences(merged);
  return merged;
}
function replacePlaylistPreferenceRecords(records:unknown) {
  return writePlaylistPreferences(mergePlaylistPreferences(records));
}
export function reconcilePlaylistPreferencesFromNative(envelope:any) {
  const preferences=envelope?.settings?.preferences??envelope?.preferences;
  return preferences?replacePlaylistPreferenceRecords(preferences):readPlaylistPreferences();
}
function rollbackPlaylistPreferenceCommand(commandId:string,before:PlaylistPreferenceRecord[]) {
  const fallback=new Map(before.flatMap(record=>record.ids.map(id=>[`id:${id}`,record] as const)));
  const fallbackNames=new Map(before.filter(record=>!record.ids.length).map(record=>[`name:${record.nameKey}`,record] as const));
  const next=readPlaylistPreferences().flatMap(record=>{
    const old=record.ids.map(id=>fallback.get(`id:${id}`)).find(Boolean)||fallbackNames.get(`name:${record.nameKey}`);
    const restored={...record,
      rankExcluded:record.rankExcluded?.commandId===commandId?old?.rankExcluded:record.rankExcluded,
      hidden:record.hidden?.commandId===commandId?old?.hidden:record.hidden,
      favorite:record.favorite?.commandId===commandId?old?.favorite:record.favorite};
    return restored.rankExcluded||restored.hidden||restored.favorite?[restored]:[];
  });
  return writePlaylistPreferences(next);
}
export function setPlaylistPreference(playlist:Pick<Playlist,'id'|'name'>,field:PlaylistPreferenceField,value:boolean) {
  const records=readPlaylistPreferences(),identity=playlistPreferenceIdentity(playlist),current=playlistPreferenceFor(playlist,records);
  const commandId=playlistPreferenceCommandId(),updatedAt=Math.max(Date.now(),(current?.[field]?.updatedAt||0)+1),deviceId=playlistPreferenceDeviceId();
  const next:PlaylistPreferenceRecord={ids:identity.id?[identity.id]:[],name:String(playlist.name||'').trim(),nameKey:identity.nameKey,
    rankExcluded:current?.rankExcluded,hidden:current?.hidden,favorite:current?.favorite,[field]:{value,updatedAt,deviceId,commandId}};
  const optimistic=mergePlaylistPreferences(records,[next]);writePlaylistPreferences(optimistic);
  if(field==='rankExcluded'){
    const excludes=readPlaylistRankExcludes(),key=playlistRankExcludeKey(playlist);
    if(value)excludes.add(key);else excludes.delete(key);
    writePlaylistRankExcludesLocal(excludes);
    try{window.dispatchEvent(new Event(PLAYLIST_RANK_EXCLUDES_EVENT));}catch{}
  }
  const input={commandId,playlist:{...(identity.rawId?{id:identity.rawId}:{}),name:playlist.name},field,value,updatedAt,deviceId};
  void ((IOS_APP||MAC_APP)
    ?savePlaylistPreferenceInNativeApp(input)
    :fetch(API_BASE+'/settings/playlist-ranking/preference',{method:'POST',headers:{Authorization:'Bearer '+API_TOKEN,'content-type':'application/json'},body:JSON.stringify(input)}).then(async response=>{
      if(!response.ok){const error=Object.assign(new Error('HTTP '+response.status),{definite:response.status>=400&&response.status<500&&response.status!==408&&response.status!==429});throw error;}
      return response.json();
    }))
    .then(async response=>{
      const settings=response?.settings||response?.data?.settings;if(settings?.preferences)(IOS_APP||MAC_APP?replacePlaylistPreferenceRecords:applyPlaylistPreferenceRecords)(settings.preferences);
      if(IOS_APP||MAC_APP){await syncPlaylistPreferenceCommandsInNativeApp(API_BASE,API_TOKEN).catch(()=>null);const local=await loadPlaylistPreferencesInNativeApp().catch(()=>null);if(local)reconcilePlaylistPreferencesFromNative(local);}
    })
    .catch((error:any)=>{if(!(IOS_APP||MAC_APP)&&error?.definite)rollbackPlaylistPreferenceCommand(commandId,records);});
  return value;
}
export const togglePlaylistHidden=(playlist:Pick<Playlist,'id'|'name'>)=>setPlaylistPreference(playlist,'hidden',!isPlaylistHidden(playlist));
export const togglePlaylistRankExclude=(playlist:Pick<Playlist,'id'|'name'>)=>setPlaylistPreference(playlist,'rankExcluded',!isPlaylistRankExcluded(playlist));
export const togglePlaylistFavorite=(playlist:Pick<Playlist,'id'|'name'>)=>setPlaylistPreference(playlist,'favorite',!isPlaylistFavorite(playlist));
const LOCAL_PROJECTION_PLAYLIST_NAMES=new Set([
  '_best album','__best albums','rating: stop rating','rating: best songs',
  'rating: downgrade lv1','rating: downgrade lv2','archive',
]);
export function isLocalPlaylistProjectionPlaylist(playlist:Pick<Playlist,'name'>) {
  return LOCAL_PROJECTION_PLAYLIST_NAMES.has(textKey(playlist.name));
}
function hasLocalPlaylistProjection(snapshot:PlaylistSnapshot|undefined) {
  return snapshot?.localProjectionVersion===1 || !!snapshot?.playlists.some(isLocalPlaylistProjectionPlaylist);
}
export function playlistSnapshotMatchesNativePlatform(value:Pick<PlaylistSnapshot,'source'>,platform:'mac'|'ios'|null=MAC_APP?'mac':IOS_APP?'ios':null) {
  const source=textKey(value?.source);
  if(platform==='mac')return source.includes('macos media library');
  if(platform==='ios')return source.includes('ios music library');
  return true;
}
function playlistSnapshotSourcePlatform(value:Pick<PlaylistSnapshot,'source'>):'mac'|'ios'|null {
  const source=textKey(value?.source);
  if(source.includes('macos media library'))return 'mac';
  if(source.includes('ios music library'))return 'ios';
  return null;
}
export function isFavouriteSongsPlaylist(playlist:Pick<Playlist,'name'>) {
  const name=textKey(playlist.name);
  return name==='favourite songs'
    || name==='favorite songs'
    || name==='bài hát yêu thích'
    || name==='bai hat yeu thich';
}
const INTERNAL_TEMPORARY_QUEUE_NAMES=new Set(['sổ nghe nhạc queue','sổ nghe nhạc queue 2']);
const INTERNAL_TEMPORARY_QUEUE_MARKERS=new Set(['com.minlab.musicstats.queue.a','com.minlab.musicstats.queue.b']);
export function isInternalTemporaryQueuePlaylist(playlist:Pick<Playlist,'name'|'description'>) {
  return INTERNAL_TEMPORARY_QUEUE_NAMES.has(textKey(playlist.name))
    || INTERNAL_TEMPORARY_QUEUE_MARKERS.has(textKey(playlist.description));
}
export function isGloballyHiddenPlaylist(playlist:Pick<Playlist,'name'|'description'>) {
  return isFavouriteSongsPlaylist(playlist) || isInternalTemporaryQueuePlaylist(playlist);
}
export const pebblePlaylistNameKey=(playlist:Pick<Playlist,'name'>)=>`name:${String(playlist.name || '').normalize('NFC').trim().toLocaleLowerCase('vi')}`;
export const isPebblePlaylistFavorite=(playlist:Pick<Playlist,'id'|'name'>,favoriteIds?:ReadonlySet<string>|null)=>!!favoriteIds&&(favoriteIds.has(playlist.id)||favoriteIds.has(pebblePlaylistNameKey(playlist)));
export function isLovedPlaylist(playlist:Playlist,favoriteIds?:ReadonlySet<string>|null) {
  // MediaPlayer/iTunesLibrary do not expose the Music favourite flag, and an
  // untouched app-side store is legitimately empty. Keep the reviewed shared
  // Loved list as the baseline on both native shells, then add any explicit
  // app-side favourites. The reviewed list deliberately excludes playlists
  // the user has unfavourited.
  const override=playlistFavoriteOverride(playlist);
  if(override!==undefined)return override;
  if(IOS_APP||MAC_APP)return !!(playlist.favourite || playlist.favorite || isFavouriteSongsPlaylist(playlist)
    || isConfiguredFavouritePlaylist(playlist));
  return !!(playlist.favourite || playlist.favorite || isFavouriteSongsPlaylist(playlist)
    || isPebblePlaylistFavorite(playlist,favoriteIds));
}
// Import only explicit app-side favorites, never snapshot/onTheGo hints.
// The old timestamp lets every subsequent explicit choice (including false)
// win even if another device imports its legacy store later.
export function legacyFavoriteCandidates(snapshot:Pick<PlaylistSnapshot,'playlists'>,ids:ReadonlySet<string>,records=readPlaylistPreferences()) {
  const exact=new Set([...ids].filter(id=>!id.startsWith('name:')).map(playlistIdKey));
  return snapshot.playlists.filter(p=>exact.has(playlistIdKey(p.id))
    && !isGloballyHiddenPlaylist(p) && playlistFavoriteOverride(p,records)===undefined);
}
let favoriteMigration:Promise<void>|undefined;
export function migrateLegacyPlaylistFavorites(snapshot:Pick<PlaylistSnapshot,'playlists'>,ids:ReadonlySet<string>) {
  if(favoriteMigration)return favoriteMigration;
  favoriteMigration=(async()=>{
    await syncPlaylistRankingSettings();
    const candidates=legacyFavoriteCandidates(snapshot,ids);
    if(!candidates.length)return;
    for(const playlist of candidates) {
      const deviceId=playlistPreferenceDeviceId();
      const input={commandId:`legacy-favorite-v1:${deviceId}:${playlistIdKey(playlist.id)}`,
        deviceId,playlist:{id:playlist.id,name:playlist.name},field:'favorite' as const,value:true,updatedAt:1};
      // Native persistence owns retries; do not mark imported before it succeeds.
      await savePlaylistPreferenceInNativeApp(input);
    }
    await syncPlaylistPreferenceCommandsInNativeApp(API_BASE,API_TOKEN);
    const local=await loadPlaylistPreferencesInNativeApp();
    if(local)reconcilePlaylistPreferencesFromNative(local);
  })().finally(()=>{favoriteMigration=undefined;});
  return favoriteMigration;
}

export function lovedPlaylists(snapshot:Pick<PlaylistSnapshot,'playlists'>,favoriteIds?:ReadonlySet<string>|null) {
  const configured=configuredFavouritePlaylistMatches(snapshot.playlists);
  const preferences=readPlaylistPreferences();
  return snapshot.playlists.filter(playlist=>{
    if(isInternalTemporaryQueuePlaylist(playlist))return false;
    const override=playlistFavoriteOverride(playlist,preferences);
    if(override!==undefined)return override;
    return IOS_APP||MAC_APP ? configured.has(playlistIdKey(playlist.id)) : isLovedPlaylist(playlist,favoriteIds);
  });
}
export function findBestAlbumPlaylist(playlists:Playlist[]) {
  return playlists.find(playlist=>textKey(playlist.name)==='_best album')
    || playlists.find(playlist=>textKey(playlist.name)==='__best albums');
}
export function playlistAddTargets(snapshot:PlaylistSnapshot) {
  const best=snapshot.bestAlbumPlaylist;
  return best&&!snapshot.playlists.some(playlist=>playlist.id===best.id)
    ? [best,...snapshot.playlists] : snapshot.playlists;
}
const playlistIdKey = (value: unknown) => {
  const id=String(value || '').trim();
  if(!id)return '';
  try { return (/^\d+$/.test(id) ? BigInt(id).toString(16) : id).toUpperCase(); }
  catch { return id.toUpperCase(); }
};
function playlistCanonicalMemberKeys(snapshot:PlaylistSnapshot,playlist:Playlist) {
  const keys=new Set<string>();
  for(const item of playlist.items){
    const persistent=persistentIdKey(snapshot.tracks[item]?.persistentId);
    if(persistent)keys.add(persistent);
  }
  return keys;
}
function playlistContentMemberKeys(snapshot:PlaylistSnapshot,playlist:Playlist) {
  const keys=new Set<string>();
  for(const item of playlist.items){
    const track=snapshot.tracks[item];
    if(!track)continue;
    const title=textKey(track.title);
    const artist=textKey(track.albumArtist || track.artist);
    const album=textKey(track.album);
    // The alternate proof deliberately requires all three fields. A title-only
    // match is far too weak for common playlists and must not establish device
    // ownership.
    if(title&&artist&&album)keys.add(`${title}\u001f${artist}\u001f${album}`);
  }
  return keys;
}
function uniqueOrdinaryPlaylistsByName(snapshot:PlaylistSnapshot) {
  const rows=new Map<string,Playlist|null>();
  for(const playlist of snapshot.playlists){
    if(isLocalPlaylistProjectionPlaylist(playlist))continue;
    const key=textKey(playlist.name);
    // Ignore empty or generic names: they cannot be a reliable cross-capture
    // anchor even when unique in one particular snapshot.
    if(!key || /^(?:playlist|music|songs?|favourites?|favorites?|untitled)(?: \d+)?$/.test(key))continue;
    rows.set(key,rows.has(key)?null:playlist);
  }
  return rows;
}
export function playlistRosterProof(current:PlaylistSnapshot,candidate:PlaylistSnapshot) {
  const base={nativePlaylists:current.playlists.length,candidatePlaylists:candidate.playlists.length,
    exactMatches:0,rawOverlap:false,canonicalOverlap:false,nameMatches:0,contentPlaylistMatches:0,
    contentIdentityOverlap:0,contentIdentityCoverage:0,branch:'rejected',accepted:false};
  const currentPlatform=playlistSnapshotSourcePlatform(current);
  const candidatePlatform=playlistSnapshotSourcePlatform(candidate);
  if(!playlistSnapshotMatchesNativePlatform(current)||!playlistSnapshotMatchesNativePlatform(candidate)
    ||!currentPlatform||currentPlatform!==candidatePlatform)return base;
  const rows=current.playlists.filter(playlist=>!isLocalPlaylistProjectionPlaylist(playlist));
  if(!rows.length)return base;
  const candidates=new Map(candidate.playlists.map(playlist=>[playlistIdKey(playlist.id),playlist]));
  let identities=0,rawOverlap=false,canonicalOverlap=false;
  for(const playlist of rows){
    const match=candidates.get(playlistIdKey(playlist.id));
    if(!match||textKey(match.name)!==textKey(playlist.name))continue;
    identities++;
    if(playlist.items.some(id=>match.items.includes(id)))rawOverlap=true;
    const currentPersistent=playlistCanonicalMemberKeys(current,playlist);
    if(currentPersistent.size){
      const candidatePersistent=playlistCanonicalMemberKeys(candidate,match);
      if([...currentPersistent].some(id=>candidatePersistent.has(id)))canonicalOverlap=true;
    }
  }
  // Preserve the compact stable-ID proof for captures whose MediaPlayer and
  // server namespaces are linked.
  const stableAccepted=identities>=Math.min(2,rows.length)&&(rawOverlap||canonicalOverlap);
  if(stableAccepted)return {...base,exactMatches:identities,rawOverlap,canonicalOverlap,branch:'stable-id',accepted:true};

  // Existing iOS installs can legitimately have disjoint playlist and track
  // identifier namespaces. In that case require a broad, deduplicated content
  // proof across many uniquely named ordinary playlists. This is intentionally
  // much stronger than source/platform or one shared playlist name.
  const currentByName=uniqueOrdinaryPlaylistsByName(current);
  const candidateByName=uniqueOrdinaryPlaylistsByName(candidate);
  const currentIdentities=new Set<string>();
  const sharedIdentities=new Set<string>();
  let nameMatches=0,contentPlaylistMatches=0;
  for(const [name,playlist] of currentByName){
    if(!playlist)continue;
    const match=candidateByName.get(name);
    if(!match)continue;
    nameMatches++;
    const nativeKeys=playlistContentMemberKeys(current,playlist);
    const candidateKeys=playlistContentMemberKeys(candidate,match);
    let pairOverlap=0;
    for(const key of nativeKeys){
      currentIdentities.add(key);
      if(candidateKeys.has(key)){
        sharedIdentities.add(key);
        pairOverlap++;
      }
    }
    if(pairOverlap>=2)contentPlaylistMatches++;
  }
  const contentIdentityCoverage=currentIdentities.size?sharedIdentities.size/currentIdentities.size:0;
  const requiredNameMatches=Math.max(5,Math.ceil(rows.length*0.5));
  const contentAccepted=nameMatches>=requiredNameMatches
    && contentPlaylistMatches>=5
    && sharedIdentities.size>=25
    && contentIdentityCoverage>=0.5;
  return {...base,exactMatches:identities,rawOverlap,canonicalOverlap,nameMatches,contentPlaylistMatches,
    contentIdentityOverlap:sharedIdentities.size,contentIdentityCoverage,
    branch:contentAccepted?'strong-content':'rejected',accepted:contentAccepted};
}
export function playlistSnapshotsShareDeviceRoster(current:PlaylistSnapshot,candidate:PlaylistSnapshot) {
  return playlistRosterProof(current,candidate).accepted;
}
type ConfiguredFavouritePlaylist={ids:string[];name:string};
const configuredFavouritePlaylists:ConfiguredFavouritePlaylist[]=(Array.isArray((playlistFavourites as any).playlists)?(playlistFavourites as any).playlists:[]).flatMap((value:any)=>{
  const ids=Array.isArray(value?.ids)?value.ids.map(playlistIdKey).filter(Boolean):[];
  const name=String(value?.name || '').normalize('NFC').trim();
  return ids.length||name?[{ids,name}]:[];
});
const favouritePlaylistIds = new Set([...playlistFavourites.playlistIds.map(playlistIdKey),...configuredFavouritePlaylists.flatMap(value=>value.ids)]);
export function isConfiguredFavouritePlaylist(playlist:Pick<Playlist,'id'>) {
  return favouritePlaylistIds.has(playlistIdKey(playlist.id));
}
export function configuredFavouritePlaylistMatches(playlists:readonly Pick<Playlist,'id'|'name'>[]) {
  const matches=new Set<string>();
  for(const configured of configuredFavouritePlaylists){
    const nameKey=foldedPlaylistText(configured.name);
    const candidates=playlists.filter(playlist=>foldedPlaylistText(playlist.name)===nameKey);
    const exact=candidates.filter(playlist=>configured.ids.includes(playlistIdKey(playlist.id)));
    if(exact.length===1)matches.add(playlistIdKey(exact[0].id));
    else if(candidates.length===1)matches.add(playlistIdKey(candidates[0].id));
  }
  return matches;
}
function mergePlaylistTrackLibraryMetadata(preferred:Record<string,PlaylistTrack>,fallback:Record<string,PlaylistTrack>,fallbackOverrides=false) {
  const fallbackByPersistentId=new Map<string,PlaylistTrack|null>();
  const fallbackByIdentity=new Map<string,PlaylistTrack|null>();
  const addUnique=(map:Map<string,PlaylistTrack|null>,key:string,track:PlaylistTrack)=>{
    if(!key)return;
    map.set(key,map.has(key)?null:track);
  };
  const identity=(track:PlaylistTrack)=>textKey(`${track.title}\u001f${track.albumArtist || track.artist || ''}\u001f${track.album || ''}`);
  for(const track of Object.values(fallback)) {
    addUnique(fallbackByPersistentId,persistentIdKey(track.persistentId),track);
    addUnique(fallbackByIdentity,identity(track),track);
  }
  let changed=false;
  const tracks=Object.fromEntries(Object.entries(preferred).map(([id,track])=>{
    const fallbackTrack=fallback[id]
      || fallbackByPersistentId.get(persistentIdKey(track.persistentId))
      || fallbackByIdentity.get(identity(track));
    if(typeof track.inLibrary==='boolean'&&!fallbackOverrides)return [id,track];
    if(!fallbackTrack || typeof fallbackTrack.inLibrary!=='boolean')return [id,track];
    if(track.inLibrary===fallbackTrack.inLibrary)return [id,track];
    changed=true;
    return [id,{...track,inLibrary:fallbackTrack.inLibrary}];
  }));
  return changed?tracks:preferred;
}
export function mergePlaylistSnapshotMetadata(preferred:PlaylistSnapshot|undefined,fallback:PlaylistSnapshot,appendAllUnmatched=true):PlaylistSnapshot {
  if(!preferred)return fallback;
  const fallbackById=new Map(fallback.playlists.map(playlist=>[playlistIdKey(playlist.id),playlist]));
  const fallbackByName=new Map<string,Playlist|null>();
  for(const playlist of fallback.playlists){
    const key=textKey(playlist.name);
    fallbackByName.set(key,fallbackByName.has(key)?null:playlist);
  }
  const matched=new Set<Playlist>();
  const playlists:Playlist[]=preferred.playlists.map(playlist=>{
    const fallbackMatch=fallbackById.get(playlistIdKey(playlist.id)) || fallbackByName.get(textKey(playlist.name));
    if(fallbackMatch)matched.add(fallbackMatch);
    const hasExplicitFavourite=typeof playlist.favourite==='boolean'||typeof playlist.favorite==='boolean';
    return {
      ...fallbackMatch,
      ...playlist,
      // A live/native false is an explicit unfavourite. Do not resurrect an
      // old bundled Loved flag while merging metadata from an older snapshot.
      favourite:hasExplicitFavourite
        ?!!(playlist.favourite || playlist.favorite || isFavouriteSongsPlaylist(playlist))
        :!!(fallbackMatch?.favourite || fallbackMatch?.favorite || isFavouriteSongsPlaylist(playlist)),
      folder:playlist.folder || fallbackMatch?.folder || '',
      path:playlist.path || fallbackMatch?.path || '',
    };
  });
  for(const playlist of fallback.playlists)if(!matched.has(playlist)&&(appendAllUnmatched||isLocalPlaylistProjectionPlaylist(playlist)))playlists.push(playlist);
  return {
    ...fallback,
    ...preferred,
    folderTreeVersion:preferred.folderTreeVersion,
    folders:[...new Set([...preferred.folders,...fallback.folders])],
    playlists,
    // Keep fallback-only track metadata as well. Native iOS snapshots contain
    // only tracks referenced by playlists currently exposed by MediaPlayer,
    // while hidden archive playlists such as __Best albums can come from the
    // saved/server snapshot and still need their item metadata to render.
    tracks:{...fallback.tracks,...mergePlaylistTrackLibraryMetadata(preferred.tracks,fallback.tracks)},
    bestAlbumPlaylist:preferred.bestAlbumPlaylist || fallback.bestAlbumPlaylist,
    localProjectionVersion:Math.max(preferred.localProjectionVersion || 0,fallback.localProjectionVersion || 0) || undefined,
  };
}

function playlistMemberOccurrenceKey(snapshot:PlaylistSnapshot,item:string) {
  const persistent=persistentIdKey(snapshot.tracks[item]?.persistentId);
  return persistent?`pid:${persistent}`:`item:${item}`;
}
function completePlaylistItemsWithNativeAdditions(
  currentSnapshot:PlaylistSnapshot,
  current:Playlist,
  completeSnapshot:PlaylistSnapshot,
  complete:Playlist,
) {
  const completeCounts=new Map<string,number>();
  for(const item of complete.items){
    const key=playlistMemberOccurrenceKey(completeSnapshot,item);
    completeCounts.set(key,(completeCounts.get(key)||0)+1);
  }
  const currentCounts=new Map<string,number>();
  for(const item of current.items){
    const key=playlistMemberOccurrenceKey(currentSnapshot,item);
    currentCounts.set(key,(currentCounts.get(key)||0)+1);
  }
  // A live enumeration that covers every committed occurrence is complete
  // enough to supply its latest order (and any additions). A shorter
  // MediaPlayer result is only a positive overlay: keep the committed order
  // and duplicate occurrences, then append genuinely new live occurrences.
  const coversComplete=[...completeCounts].every(([key,count])=>(currentCounts.get(key)||0)>=count);
  if(coversComplete)return current.items;
  const seen=new Map<string,number>();
  const additions:string[]=[];
  for(const item of current.items){
    const key=playlistMemberOccurrenceKey(currentSnapshot,item);
    const occurrence=(seen.get(key)||0)+1;
    seen.set(key,occurrence);
    if(occurrence>(completeCounts.get(key)||0))additions.push(item);
  }
  return [...complete.items,...additions];
}

export function mergePlaylistDeviceRoster(current:PlaylistSnapshot,completeRoster:PlaylistSnapshot) {
  // ITLibrary enumerates the full Mac roster, including removals and order.
  if(playlistSnapshotSourcePlatform(current)==='mac')return current;
  const refreshed=new Set(Array.isArray(current.refreshedPlaylistIds)?current.refreshedPlaylistIds.filter(id=>typeof id==='string'):[]);
  const completeById=new Map(completeRoster.playlists.map(playlist=>[playlistIdKey(playlist.id),playlist]));
  const completeByName=new Map<string,Playlist|null>();
  for(const playlist of completeRoster.playlists){
    const key=textKey(playlist.name);
    completeByName.set(key,completeByName.has(key)?null:playlist);
  }
  const playlists=current.playlists.map(playlist=>{
    // Only a complete same-device MusicKit read authorizes replacement. Rows
    // retained by a partial snapshot keep the conservative fallback behavior.
    if(refreshed.has(playlist.id)&&completeById.has(playlistIdKey(playlist.id)))return playlist;
    const complete=completeById.get(playlistIdKey(playlist.id)) || completeByName.get(textKey(playlist.name));
    return complete?{...playlist,items:completePlaylistItemsWithNativeAdditions(current,playlist,completeRoster,complete)}:playlist;
  });
  const currentBest=current.bestAlbumPlaylist;
  const completeBest=completeRoster.bestAlbumPlaylist;
  const bestAlbumPlaylist=currentBest&&completeBest
    && (playlistIdKey(currentBest.id)===playlistIdKey(completeBest.id)||textKey(currentBest.name)===textKey(completeBest.name))
    ? {...currentBest,items:completePlaylistItemsWithNativeAdditions(current,currentBest,completeRoster,completeBest)}
    : currentBest;
  // A current native match may be incomplete while offline. It can refresh
  // metadata/order only when it covers every committed occurrence; otherwise
  // it may add membership but never erase the validated SQLite roster.
  return mergePlaylistSnapshotMetadata({...current,playlists,bestAlbumPlaylist},completeRoster,true);
}

function savedPlaylistRosterEntry() {
  const entry=playlistRosterStore.get(PLAYLIST_ROSTER_CACHE_KEY);
  if(!usablePlaylistSnapshot(entry?.data)||!playlistSnapshotMatchesNativePlatform(entry.data))return undefined;
  return entry;
}
function savedPlaylistRoster() { return savedPlaylistRosterEntry()?.data as PlaylistSnapshot|undefined; }
function canPromoteCachedPlaylistRoster(native:PlaylistSnapshot,entry= savedPlaylistRosterEntry()) {
  const roster=entry?.data as PlaylistSnapshot|undefined;
  return !playlistRosterFileVerified
    && entry?.generation===PLAYLIST_ROSTER_VERIFIED
    && !!roster
    && roster.playlists.length>native.playlists.length
    && playlistSnapshotsShareDeviceRoster(native,roster);
}
function hydratePlaylistRosterFile() {
  if(!IOS_APP&&!MAC_APP)return Promise.resolve();
  return playlistRosterFileHydration ||= readPlaylistRosterFile().then(file=>{
    if(file?.generation!==PLAYLIST_ROSTER_VERIFIED||!usablePlaylistSnapshot(file.snapshot)
      ||!playlistSnapshotMatchesNativePlatform(file.snapshot))return;
    // This native SQLite row is written only after an accepted same-device
    // proof and is validated by schema, fixed generation, byte count and
    // checksum on every chunked read. It is therefore the durable offline
    // authority for this installed container; a transient/unavailable
    // MediaPlayer enumeration must not demote it to the bundled shortlist.
    playlistRosterFileVerified=true;
    if(MAC_APP||IOS_APP)persistedDeviceRosterRevision=macRosterRevision(file.snapshot);
    pendingPlaylistRosterFile=undefined;
    const current=savedPlaylistRosterEntry();
    if(!current||current.at<file.savedAt)playlistRosterStore.importEntries({
      [PLAYLIST_ROSTER_CACHE_KEY]:{data:file.snapshot,at:file.savedAt,generation:file.generation},
    });
  }).catch(()=>{});
}
function corroboratePlaylistRosterFile(native:PlaylistSnapshot) {
  const file=pendingPlaylistRosterFile;
  if(!file)return false;
  const fileSnapshot=file.snapshot as PlaylistSnapshot;
  const proof=playlistRosterProof(native,fileSnapshot);
  if(!proof.accepted){
    void writePlaylistRosterDiagnostic({stage:'sqlite-roster-rejected',...proof});
    return false;
  }
  playlistRosterFileVerified=true;
  pendingPlaylistRosterFile=undefined;
  const current=savedPlaylistRosterEntry();
  if(!current||current.at<file.savedAt)playlistRosterStore.importEntries({
    [PLAYLIST_ROSTER_CACHE_KEY]:{data:fileSnapshot,at:file.savedAt,generation:file.generation},
  });
  void writePlaylistRosterDiagnostic({stage:'sqlite-roster-corroborated',...proof});
  return true;
}
let persistedDeviceRosterRevision='';
function macRosterRevision(raw:PlaylistSnapshot) {
  function* parts(){
    for(const p of raw.playlists){
      yield p.id;yield p.name;yield p.folder;yield p.path;yield p.favourite;yield p.description;
      yield p.items.length;yield* p.items;
    }
  }
  return playlistContentHash(parts());
}
function persistPlaylistRosterFile(raw:PlaylistSnapshot,retries=0) {
  if(!IOS_APP&&!MAC_APP)return;
  if(playlistRosterFileWrite){playlistRosterFileWriteAgain=raw;return;}
  playlistRosterFileWrite=writePlaylistRosterFile({
    version:2,savedAt:Date.now(),generation:PLAYLIST_ROSTER_VERIFIED,snapshot:raw,
  }).then(ok=>{
    if(!ok)throw new Error('playlist roster write unavailable');
    if(MAC_APP||IOS_APP)persistedDeviceRosterRevision=macRosterRevision(raw);
    playlistRosterFileVerified=true;
    if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(PLAYLIST_ROSTER_PERSIST_EVENT,{detail:{status:'ready'}}));
  }).catch(()=>{
    if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(PLAYLIST_ROSTER_PERSIST_EVENT,{detail:{status:'retrying',attempt:retries+1}}));
    // Keep the in-memory/localStorage copy and retry after the next verified
    // roster event. Page rendering never waits for filesystem availability.
    if(retries<2)setTimeout(()=>persistPlaylistRosterFile(raw,retries+1),1000);
  }).finally(()=>{
    playlistRosterFileWrite=undefined;
    const retry=playlistRosterFileWriteAgain;
    playlistRosterFileWriteAgain=undefined;
    if(retry)setTimeout(()=>persistPlaylistRosterFile(retry),0);
  });
}
function savedPlaylistDisplaySnapshot() {
  const roster=savedPlaylistRosterEntry();
  // A verified same-platform roster is safe as display-only startup data on
  // both native shells. The current SQLite/native roster is still checked in
  // the background and replaces this snapshot in place; waiting for that read
  // made Loved playlist and Best album appear several seconds after Home.
  if(roster?.generation===PLAYLIST_ROSTER_VERIFIED)return roster.data as PlaylistSnapshot;
  // Native caches are only display-ready after the current Media Library has
  // corroborated them. Web keeps its previous last-good behavior.
  if(IOS_APP||MAC_APP)return undefined;
  return savedPlaylistSnapshot() || roster?.data as PlaylistSnapshot|undefined;
}
function rememberPlaylistRoster(raw:PlaylistSnapshot,generation:string,replaceVerified=false) {
  if(!usablePlaylistSnapshot(raw)||!playlistSnapshotMatchesNativePlatform(raw))return;
  const sanitized={...raw,refreshedPlaylistIds:undefined,playlists:raw.playlists.filter(playlist=>!isInternalTemporaryQueuePlaylist(playlist))};
  playlistRosterStore.set(PLAYLIST_ROSTER_CACHE_KEY,sanitized,Date.now(),generation);
  if(generation===PLAYLIST_ROSTER_VERIFIED&&(replaceVerified||!playlistRosterFileVerified||((MAC_APP||IOS_APP)&&(!!playlistRosterFileWrite||macRosterRevision(sanitized)!==persistedDeviceRosterRevision))))persistPlaylistRosterFile(sanitized);
  // Once v2 is corroborated, remove the duplicate legacy payload. The roster
  // is about 2.5 MB, so keeping both copies can exceed WKWebView storage.
  if(generation===PLAYLIST_ROSTER_VERIFIED)playlistSnapshotStore.removeWhere(()=>true);
}

type MirroredPlaylistProjection =
  | {state:'missing'}
  | {state:'invalid'}
  | {state:'ready';snapshot:PlaylistSnapshot};
const decodedProjections=new WeakMap<object,Promise<MirroredPlaylistProjection>>();
async function mirroredPlaylistProjection():Promise<MirroredPlaylistProjection> {
  if(!IOS_APP&&!MAC_APP)return {state:'missing'};
  const rows=await loadLocalPlaylistProjectionSettingsInNativeApp().catch(()=>null);
  if(!rows?.length)return {state:'missing'};
  const saved=decodedProjections.get(rows);
  if(saved)return saved;
  const decoded=decodePlaylistProjectionSettings(rows).then((value):MirroredPlaylistProjection=>
    validMirroredPlaylistProjection(value)?{state:'ready',snapshot:value}:{state:'invalid'}
  ).catch(():MirroredPlaylistProjection=>({state:'invalid'}));
  decodedProjections.set(rows,decoded);
  return decoded;
}

/**
 * Raw, unfiltered local playlist data for Star Up and other rule engines.
 * This function deliberately performs no HTTP request: current membership and
 * order come from the device Media Library, while hidden rule metadata can be
 * restored from the SQLite settings mirror or the durable device snapshot.
 */
async function loadLocalPlaylistSnapshot(requireRuleProjection:boolean):Promise<PlaylistSnapshot|null> {
  await hydratePlaylistRosterFile();
  const saved=savedPlaylistSnapshot();
  let rosterEntry=savedPlaylistRosterEntry();
  let roster=rosterEntry?.data as PlaylistSnapshot|undefined;
  const [native,mirrored,bundled]=await Promise.all([
    (IOS_APP&&!BROWSER_PREVIEW)||MAC_APP?loadNativePlaylistSnapshotInNativeApp().catch(()=>null):Promise.resolve(null),
    mirroredPlaylistProjection(),
    bundledPlaylistSnapshot().catch(()=>undefined),
  ]);
  const local=usablePlaylistSnapshot(native)&&playlistSnapshotMatchesNativePlatform(native)?native:undefined;
  if(local&&corroboratePlaylistRosterFile(local)){
    rosterEntry=savedPlaylistRosterEntry();
    roster=rosterEntry?.data as PlaylistSnapshot|undefined;
  }
  const mirror=mirrored.state==='ready'?mirrored.snapshot:undefined;
  const reliableRules=!!mirror || hasLocalPlaylistProjection(saved) || hasLocalPlaylistProjection(local);
  // An advertised generation with missing/corrupt parts must never replace a
  // previously complete Rating/Best-album snapshot. On a fresh restore, defer
  // Star Up until the transactional settings delta is complete.
  if(requireRuleProjection&&!reliableRules&&mirrored.state==='invalid')return null;
  if(requireRuleProjection&&!reliableRules)return null;
  let metadata=mirror;
  if(saved)metadata=metadata?mergePlaylistSnapshotMetadata(saved,metadata,false):saved;
  // Bundled JSON is metadata enrichment only. It is not authoritative for
  // current membership and must not invent playlists when a verified empty
  // projection says that no rule playlist exists.
  if(bundled&&metadata)metadata=mergePlaylistSnapshotMetadata(metadata,bundled,false);
  let primary:PlaylistSnapshot|undefined;
  if(local){
    const legacyRoster=!roster&&saved&&playlistSnapshotsShareDeviceRoster(local,saved)?saved:undefined;
    const candidateWithLegacy=roster&&rosterEntry?.generation!==PLAYLIST_ROSTER_VERIFIED&&saved&&playlistSnapshotsShareDeviceRoster(local,saved)
      ?mergePlaylistDeviceRoster(roster,saved):undefined;
    const corroboratedRoster=roster&&playlistSnapshotsShareDeviceRoster(local,roster)?roster:undefined;
    const baseline=candidateWithLegacy||corroboratedRoster||legacyRoster;
    primary=baseline?mergePlaylistDeviceRoster(local,baseline):local;
    // Upgrade an already complete, corroborated same-device cache directly to
    // the native file. Equality is deliberately insufficient: the historical
    // 68-row MediaPlayer capture could carry a stale verified marker while
    // still omitting playlists. That case goes through one bounded repair.
    const promoteCachedRoster=canPromoteCachedPlaylistRoster(local,rosterEntry);
    rememberPlaylistRoster(primary,playlistRosterFileVerified||promoteCachedRoster
      ?PLAYLIST_ROSTER_VERIFIED:PLAYLIST_ROSTER_CANDIDATE);
    if(!requireRuleProjection&&!playlistRosterFileVerified&&!promoteCachedRoster)void bootstrapPlaylistRoster(local,bundled);
  } else primary=playlistRosterFileVerified?roster:undefined;
  if(!primary)primary=saved||mirror||(!requireRuleProjection?bundled:undefined);
  if(!primary)return null;
  const merged=metadata&&metadata!==primary?mergePlaylistSnapshotMetadata(primary,metadata,false):primary;
  return usablePlaylistSnapshot(merged)||validMirroredPlaylistProjection(merged)?merged:null;
}
export async function loadLocalStarUpPlaylistSnapshot():Promise<PlaylistSnapshot|null> {
  return loadLocalPlaylistSnapshot(true);
}
function inferredFolder(playlist: Playlist) {
  const name = String(playlist.name || '').trim();
  if (/^visions? of atlantis plt$/i.test(name)) return '01_CREATIVE';
  if (/^M0/i.test(name)) return '03_SCREAM';
  if (/^[AMN]_/i.test(name)) return '_New Music';
  if (/^(?:0[1-9]|[1-9]\d)(?!\.)/i.test(name)) return '00_COLLECTION';
  return '';
}
function hiddenPlaylist(playlist: Playlist) {
  const name = String(playlist.name || '').trim();
  if (!name) return true;
  if (isGloballyHiddenPlaylist(playlist)) return true;
  return /__/.test(name)
    || /^A_(?:Forgotten Rated|LAST PLAYED|NHAC VIET|RECENTLY ADDED)/i.test(name)
    || /^(?:\d+\s+)?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)_/i.test(name)
    || /^(?:WW|YY)\b/i.test(name)
    || playlistLibraryKeywordHidden(name);
}
function hiddenPlaylistFolder(folder:string) {
  const value=textKey(folder);
  if(value===textKey('_Music Replay'))return true;
  return HIDDEN_PLAYLIST_FOLDERS.some(hidden=>value===textKey(hidden)||value.startsWith(textKey(hidden)+' / '));
}
function playlistVisibleInFolder(playlist:Playlist) {
  const folder=textKey(playlist.folder);
  if(folder===textKey('99_ARCHIVE')||folder.startsWith(textKey('99_ARCHIVE')+' / ')) {
    const name=textKey(playlist.name);
    return name===textKey('Test')||name===textKey('Reading');
  }
  return true;
}
function orderedFolders(playlists: Playlist[], folders: string[] = []) {
  const seen = new Set<string>();
  const add = (folder?: string) => {
    const value = String(folder || '').trim();
    if (value) seen.add(value);
  };
  PLAYLIST_FOLDERS.forEach(add);
  folders.forEach(add);
  playlists.forEach(p => add(p.folder));
  return [...seen].filter(folder => playlists.some(p => p.folder === folder));
}
export function resolveSharedPlaylistFolder(playlist:Pick<Playlist,'id'|'name'>,local:readonly Pick<Playlist,'id'|'name'>[],folders:readonly {id:string;name:string;folder:string}[]) {
  const exact=folders.find(row=>playlistIdKey(row.id)===playlistIdKey(playlist.id));
  if(exact)return exact.folder;
  const key=textKey(playlist.name),matches=folders.filter(row=>textKey(row.name)===key);
  return matches.length===1&&local.filter(row=>textKey(row.name)===key).length===1?matches[0].folder:undefined;
}
function scopePlaylistSnapshot(data: PlaylistSnapshot, bundled?: PlaylistSnapshot, fallbackLibraryState=false): PlaylistSnapshot {
  const folderById = new Map(playlistFolders.playlists.map(playlist=>[playlistIdKey(playlist.id),playlist]));
  const folderByName = new Map<string, typeof playlistFolders.playlists[number] | null>();
  for (const playlist of playlistFolders.playlists) {
    const key=textKey(playlist.name);
    folderByName.set(key,folderByName.has(key)?null:playlist);
  }
  const bundledByName = new Map<string, Playlist | null>();
  for (const playlist of bundled?.playlists || []) {
    const key = textKey(playlist.name);
    bundledByName.set(key, bundledByName.has(key) ? null : playlist);
  }
  const preferences=readPlaylistPreferences();
  const configuredFavourites=configuredFavouritePlaylistMatches(data.playlists);
  const playlists = filterHiddenPlaylistsForDisplay(data.playlists.filter(playlist => !hiddenPlaylist(playlist)),preferences).map(playlist => {
    const key=textKey(playlist.name);
    const mapped=folderById.get(playlistIdKey(playlist.id)) || folderByName.get(key);
    const bundledMatch=bundledByName.get(key);
    const liveFolders=data.folderTreeVersion===1;
    const sharedFolder=resolveSharedPlaylistFolder(playlist,data.playlists,canonicalPlaylistRanks?.folders || []);
    const folder=liveFolders ? (playlist.folder || 'Apple Music') : sharedFolder || mapped?.folder || inferredFolder(playlist) || bundledMatch?.folder || playlist.folder || 'Apple Music';
    const path=liveFolders ? (playlist.path || folder) : sharedFolder || mapped?.path || bundledMatch?.path || (folder===playlist.folder?playlist.path:folder);
    const hasExplicitFavourite=typeof playlist.favourite==='boolean'||typeof playlist.favorite==='boolean';
    // Old iOS snapshots used onTheGo as a favourite flag. Ignore those
    // hints, including cached true values; shared preferences are applied
    // by isLovedPlaylist after the reviewed cross-device baseline.
    const favourite=configuredFavourites.has(playlistIdKey(playlist.id))
      || (playlistSnapshotSourcePlatform(data)!=='ios' && (hasExplicitFavourite
        ?!!(playlist.favourite || playlist.favorite || isFavouriteSongsPlaylist(playlist))
        :!!(bundledMatch?.favourite || bundledMatch?.favorite || isFavouriteSongsPlaylist(playlist))));
    return { ...playlist, favourite, folder, path };
  }).filter(playlist=>!hiddenPlaylistFolder(playlist.folder)&&playlistVisibleInFolder(playlist));
  const bestAlbumCandidate=data.bestAlbumPlaylist || bundled?.bestAlbumPlaylist || findBestAlbumPlaylist(data.playlists) || findBestAlbumPlaylist(bundled?.playlists || []);
  const bestAlbumPlaylist=bestAlbumCandidate&&!isPlaylistHidden(bestAlbumCandidate,preferences)?bestAlbumCandidate:undefined;
  const tracks=bundled?{...bundled.tracks,...mergePlaylistTrackLibraryMetadata(data.tracks,bundled.tracks,fallbackLibraryState)}:data.tracks;
  return { ...data, bestAlbumPlaylist, folders: orderedFolders(playlists,[...playlistFolders.folders,...data.folders]), playlists, tracks };
}
function rememberPlaylistSnapshot(raw:PlaylistSnapshot,bundled?:PlaylistSnapshot,fallbackLibraryState=false) {
  const data=scopePlaylistSnapshot(raw,bundled,fallbackLibraryState);
  if(!usablePlaylistSnapshot(data))return null;
  // Native apps persist membership in the dedicated roster store. v1 remains
  // a migration source only; web keeps its previous last-good behavior.
  if(!IOS_APP&&!MAC_APP)playlistSnapshotStore.set(PLAYLIST_SNAPSHOT_CACHE_KEY,raw);
  lastRawSnapshot=raw;
  lastSnapshot=data;
  snapshot=Promise.resolve(data);
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(PLAYLIST_SNAPSHOT_EVENT));
  return data;
}
type PlaylistRosterBootstrapResult = 'ready'|'offline'|'proof-rejected'|'fetch-write-error';
let playlistRosterBootstrap:Promise<PlaylistRosterBootstrapResult>|undefined;
function bootstrapPlaylistRoster(native:PlaylistSnapshot,bundled?:PlaylistSnapshot) {
  if(playlistRosterBootstrap)return playlistRosterBootstrap;
  if(playlistRosterFileVerified)return Promise.resolve<PlaylistRosterBootstrapResult>('ready');
  if(DATA_SOURCE!=='Server')return Promise.resolve<PlaylistRosterBootstrapResult>('proof-rejected');
  if(playlistRosterFileWrite)return playlistRosterFileWrite
    .then<PlaylistRosterBootstrapResult>(()=>playlistRosterFileVerified?'ready':'fetch-write-error')
    .catch<PlaylistRosterBootstrapResult>(()=>'fetch-write-error');
  // ITLibrary is the authoritative complete Music library on this Mac. Unlike
  // iOS MPMediaQuery, it is not a potentially short device enumeration, and a
  // server roster may legitimately belong to the user's other device. Persist
  // this platform-scoped native roster directly; checksum/schema validation on
  // every later SQLite read remains the durable acceptance boundary.
  if(MAC_APP){
    playlistRosterBootstrap=(async()=>{
      rememberPlaylistRoster(native,PLAYLIST_ROSTER_VERIFIED);
      if(playlistRosterFileWrite)await playlistRosterFileWrite;
      if(!playlistRosterFileVerified)return 'fetch-write-error' as const;
      const current=lastRawSnapshot;
      const raw=current?mergePlaylistSnapshotMetadata(native,current,false):native;
      rememberPlaylistSnapshot(raw,bundled,true);
      return 'ready' as const;
    })().catch(()=> 'fetch-write-error' as const)
      .finally(()=>{playlistRosterBootstrap=undefined;});
    return playlistRosterBootstrap;
  }
  // Do not spend the one repair attempt while the device is known offline.
  // Connectivity alone does not prove MediaPlayer completeness; the server
  // response still has to match persistent playlist and member identities.
  if(typeof navigator!=='undefined'&&navigator.onLine===false)return Promise.resolve<PlaylistRosterBootstrapResult>('offline');
  void writePlaylistRosterDiagnostic({stage:'bootstrap-start',nativePlaylists:native.playlists.length});
  playlistRosterBootstrap=serverPlaylistSnapshot().then(async server=>{
    const proof=playlistRosterProof(native,server);
    await writePlaylistRosterDiagnostic({stage:proof.accepted?'proof-accepted':'proof-rejected',...proof});
    if(!proof.accepted)return 'proof-rejected' as const;
    const roster=mergePlaylistDeviceRoster(native,server);
    rememberPlaylistRoster(roster,PLAYLIST_ROSTER_VERIFIED);
    if(playlistRosterFileWrite)await playlistRosterFileWrite;
    if(!playlistRosterFileVerified)return 'fetch-write-error' as const;
    const current=lastRawSnapshot;
    const raw=current?mergePlaylistSnapshotMetadata(roster,current,false):roster;
    rememberPlaylistSnapshot(raw,bundled,true);
    return 'ready' as const;
  }).catch(async error=>{
    await writePlaylistRosterDiagnostic({stage:'bootstrap-error',nativePlaylists:native.playlists.length,
      error:error instanceof Error?error.name:'error'});
    return 'fetch-write-error' as const;
  }).finally(()=>{playlistRosterBootstrap=undefined;});
  return playlistRosterBootstrap;
}
function waitForPlaylistRetry(ms:number) {
  return new Promise<void>(resolve=>setTimeout(resolve,ms));
}
function retryNativePlaylistSnapshot() {
  if((!IOS_APP&&!MAC_APP)||nativeSnapshotRetry)return nativeSnapshotRetry;
  nativeSnapshotRetry=(async()=>{
    for(const delay of [750,2500,7500]){
      await waitForPlaylistRetry(delay);
      const native=await loadNativePlaylistSnapshotInNativeApp().catch(()=>null);
      if(!usablePlaylistSnapshot(native)||!playlistSnapshotMatchesNativePlatform(native))continue;
      const [bundled,mirrored]=await Promise.all([bundledPlaylistSnapshot().catch(()=>undefined),mirroredPlaylistProjection()]);
      let metadata=mirrored.state==='ready'?mirrored.snapshot:undefined;
      if(bundled&&metadata)metadata=mergePlaylistSnapshotMetadata(metadata,bundled,false);
      const saved=savedPlaylistSnapshot();
      if(saved)metadata=metadata?mergePlaylistSnapshotMetadata(saved,metadata,false):saved;
      corroboratePlaylistRosterFile(native);
      const candidateRoster=savedPlaylistRosterEntry()?.generation===PLAYLIST_ROSTER_VERIFIED?savedPlaylistRoster():undefined;
      const verifiedRoster=candidateRoster&&playlistSnapshotsShareDeviceRoster(native,candidateRoster)?candidateRoster:undefined;
      const displayRoster=savedPlaylistDisplaySnapshot();
      const roster=verifiedRoster || (displayRoster&&playlistSnapshotsShareDeviceRoster(native,displayRoster)?displayRoster:undefined);
      const membership=roster?mergePlaylistDeviceRoster(native,roster):native;
      const promoteCachedRoster=canPromoteCachedPlaylistRoster(native);
      rememberPlaylistRoster(membership,playlistRosterFileVerified||promoteCachedRoster
        ?PLAYLIST_ROSTER_VERIFIED:PLAYLIST_ROSTER_CANDIDATE);
      const raw=metadata?mergePlaylistSnapshotMetadata(membership,metadata,false):membership;
      const data=rememberPlaylistSnapshot(raw);
      if(data&&!playlistRosterFileVerified&&!promoteCachedRoster)void bootstrapPlaylistRoster(native,bundled);
      if(data)return data;
    }
    return null;
  })().finally(()=>{nativeSnapshotRetry=undefined;});
  return nativeSnapshotRetry;
}
function refreshPlaylistSnapshot() {
  if(DATA_SOURCE !== 'Server')return Promise.resolve(null);
  if(snapshotRefresh)return snapshotRefresh;
  setPlaylistSnapshotRefreshPending(true);
  snapshotRefresh = Promise.all([
    serverPlaylistSnapshot(),
    bundledPlaylistSnapshot().catch(()=>undefined),
    (IOS_APP&&!BROWSER_PREVIEW)||MAC_APP?loadNativePlaylistSnapshotInNativeApp().catch(()=>null):Promise.resolve(null),
  ])
    .then(([raw,bundled,native])=>{
      const local=usablePlaylistSnapshot(native)&&playlistSnapshotMatchesNativePlatform(native)?native:undefined;
      const metadata=bundled?mergePlaylistSnapshotMetadata(raw,bundled):raw;
      // A successful server roster corroborated by the current device is the
      // explicit replacement signal. This allows intentional deletions to
      // disappear instead of retaining fallback playlists forever.
      const verified=local&&playlistSnapshotsShareDeviceRoster(local,raw)
        ?mergePlaylistDeviceRoster(local,raw)
        :undefined;
      if(verified)rememberPlaylistRoster(verified,PLAYLIST_ROSTER_VERIFIED);
      const next=verified?mergePlaylistSnapshotMetadata(verified,metadata,false):raw;
      const data=scopePlaylistSnapshot(next,bundled,true);
      if(!usablePlaylistSnapshot(data))throw new Error('empty scoped playlist snapshot');
      if(!IOS_APP&&!MAC_APP||!verified)playlistSnapshotStore.set(PLAYLIST_SNAPSHOT_CACHE_KEY,next);
      lastRawSnapshot=next;
      lastSnapshot=data;
      snapshot=Promise.resolve(data);
      if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(PLAYLIST_SNAPSHOT_EVENT));
      return data;
    })
    .finally(()=>{snapshotRefresh=undefined;setPlaylistSnapshotRefreshPending(false);});
  return snapshotRefresh;
}
const iosPlaylistRemovalTracker=createIosPlaylistRemovalTracker();
let iosRemovalConfirmTimer:ReturnType<typeof setTimeout>|undefined;
const clearIosRemovalConfirmTimer=()=>{if(iosRemovalConfirmTimer!==undefined){clearTimeout(iosRemovalConfirmTimer);iosRemovalConfirmTimer=undefined;}};
export function invalidatePlaylistSnapshot() { snapshot = undefined; }
export function refreshPlaylistSnapshotNow(authoritativeNativeReplacement=false,playlistId?:string) {
  snapshot = undefined;
  // Called only after a successful native sync reports an accepted playlist
  // fingerprint change. Reuse that complete device enumeration instead of
  // downloading the same ~2.5 MB server snapshot. It is the reliable local
  // replacement/deletion signal; ordinary navigation never enters this path.
  if(IOS_APP||MAC_APP)return (async()=>{
    const [native,bundled,mirrored]=await Promise.all([
      loadNativePlaylistSnapshotInNativeApp(true,playlistId,authoritativeNativeReplacement&&!playlistId),
      bundledPlaylistSnapshot().catch(()=>undefined),
      mirroredPlaylistProjection(),
    ]);
    if(!usablePlaylistSnapshot(native)||!playlistSnapshotMatchesNativePlatform(native))throw new Error('native playlist roster unavailable');
    corroboratePlaylistRosterFile(native);
    const currentEntry=savedPlaylistRosterEntry();
    const current=currentEntry?.generation===PLAYLIST_ROSTER_VERIFIED
      && playlistSnapshotsShareDeviceRoster(native,currentEntry.data as PlaylistSnapshot)
      ?currentEntry.data as PlaylistSnapshot:undefined;
    // A successful MediaPlayer enumeration is still allowed to lag (the real
    // device previously returned 68 rows for a 386-playlist library). Never
    // let that short capture destroy a larger corroborated roster. On iPhone,
    // allow safe auto-removal only after 2 consecutive healthy full scans both
    // confirm the playlist is gone.
    let confirmedIosRemoval=false;
    let effectiveCurrent=current;
    if(authoritativeNativeReplacement){
      iosPlaylistRemovalTracker.reset();
      clearIosRemovalConfirmTimer();
    }else if(IOS_APP&&!playlistId&&current){
      const removal=iosPlaylistRemovalTracker.reconcile(native,current);
      effectiveCurrent=removal.prunedCurrent;
      confirmedIosRemoval=removal.confirmedRemovedIds.size>0;
      if(removal.pendingCount>0&&iosRemovalConfirmTimer===undefined){
        iosRemovalConfirmTimer=setTimeout(()=>{
          iosRemovalConfirmTimer=undefined;
          if(typeof document==='undefined'||!document.hidden){
            void refreshPlaylistSnapshotNow(false).catch(()=>{});
          }
        },4000);
      }else if(removal.pendingCount===0){
        clearIosRemovalConfirmTimer();
      }
    }
    const membership=authoritativeNativeReplacement
      ? native
      : effectiveCurrent ? mergePlaylistDeviceRoster(native,effectiveCurrent) : native;
    // `authoritativeNativeReplacement` is used only after an explicit complete
    // native-device roster read; `confirmedIosRemoval` persists 2-scan-verified
    // deletions on iPhone. Ordinary/offline reads remain positive-only.
    const verified=authoritativeNativeReplacement||!!effectiveCurrent||playlistRosterFileVerified;
    const persistDeletion=IOS_APP&&(authoritativeNativeReplacement||confirmedIosRemoval);
    rememberPlaylistRoster(membership,verified?PLAYLIST_ROSTER_VERIFIED:PLAYLIST_ROSTER_CANDIDATE,persistDeletion);
    if(persistDeletion)await playlistRosterFileWrite;
    if(!verified)void bootstrapPlaylistRoster(native,bundled);
    let metadata=mirrored.state==='ready'?mirrored.snapshot:undefined;
    if(bundled&&metadata)metadata=mergePlaylistSnapshotMetadata(metadata,bundled,false);
    const raw=metadata?mergePlaylistSnapshotMetadata(membership,metadata,false):membership;
    const data=rememberPlaylistSnapshot(raw,bundled,true);
    if(!data)throw new Error('native playlist roster unavailable');
    return data;
  })();
  return DATA_SOURCE==='Server'?refreshPlaylistSnapshot():loadPlaylistSnapshot();
}
if((MAC_APP||IOS_APP)&&typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  const refreshNativePlaylistActivity=playlistChangeRefresh(()=>refreshPlaylistSnapshotNow(MAC_APP));
  window.addEventListener('stats:music-library-changed',()=>{void refreshNativePlaylistActivity().catch(()=>{});});
  // A completion still records Usage natively; it no longer rebuilds the roster/ranks.
  window.addEventListener(RANKING_REFRESH_EVENT,(event:Event)=>{
    if(!(event as CustomEvent).detail?.playlist)return;
    const task=(async()=>{
      await refreshNativePlaylistActivity();
      await syncPlaylistRankingSettings(true);
      playlistProjectionAuthorized=true;
      playlistStatsCache.clear();playlistRankBaseCache.clear();playlistMetaCache.clear();playlistPeriodCache.clear();
      try{largeCacheStorage.removeItem('stats:playlist-derived-window:v2');}catch{}
      window.dispatchEvent(new Event(PLAYLIST_SNAPSHOT_EVENT));
    })();
    (event as CustomEvent).detail.tasks.push(task);
  });
}
export function peekPlaylistSnapshot() {
  if(!lastSnapshot){
    const saved=savedPlaylistDisplaySnapshot();
    if(saved){
      const scoped=scopePlaylistSnapshot(saved);
      if(usablePlaylistSnapshot(scoped)){lastRawSnapshot=saved;lastSnapshot=scoped;}
    }
  }
  return lastSnapshot || null;
}
export function loadPlaylistSnapshot() {
  return snapshot ||= (async()=>{
    // Do not put the Mac's 3+ MB native roster transfer in front of an already
    // verified, same-platform LastGood first paint. `loadLocalPlaylistSnapshot`
    // below still hydrates/checks SQLite and refreshes the cache asynchronously.
    const immediate=(IOS_APP&&!BROWSER_PREVIEW)||MAC_APP?savedPlaylistDisplaySnapshot():undefined;
    if(!immediate)await hydratePlaylistRosterFile();
    const bundled=await bundledPlaylistSnapshot();
    if(DATA_SOURCE!=='Server')return scopePlaylistSnapshot(bundled);
    const saved=immediate||savedPlaylistDisplaySnapshot();
    if(saved){
      lastRawSnapshot=saved;
      const initial=scopePlaylistSnapshot(saved,bundled);
      if(usablePlaylistSnapshot(initial)){
        // Render the durable device snapshot first. Native Media Library and
        // mirrored hidden metadata refresh in the background without delaying
        // route navigation or issuing an HTTP request.
        if((IOS_APP&&!BROWSER_PREVIEW)||MAC_APP){
          const refresh=()=>loadLocalPlaylistSnapshot(false).then(raw=>{
            if(raw&&usablePlaylistSnapshot(raw))rememberPlaylistSnapshot(raw,bundled);
          }).catch(()=>{void retryNativePlaylistSnapshot();});
          // On Mac, commit the cached first paint before starting the 3+ MB
          // native roster verification. The work remains bounded, shared and
          // eventually persists SQLite, but cannot occupy the bridge/JSON
          // parser ahead of the route the user just opened. iOS retains its
          // established startup ordering and SQLite authority gate.
          if(MAC_APP)scheduleMacPlaylistRefresh(refresh);
          else void refresh();
        } else void refreshPlaylistSnapshot().catch(()=>{});
        return initial;
      }
    }
    if((IOS_APP&&!BROWSER_PREVIEW)||MAC_APP){
      const local=await loadLocalPlaylistSnapshot(false);
      if(local&&usablePlaylistSnapshot(local)){
        const initial=rememberPlaylistSnapshot(local,bundled);
        if(initial){
          return initial;
        }
      }
    }
    const refreshed=await refreshPlaylistSnapshot();
    if(refreshed)return refreshed;
    const fallback=scopePlaylistSnapshot(bundled);
    if(usablePlaylistSnapshot(fallback))return fallback;
    throw new Error('playlist snapshot unavailable');
  })()
    .then(data=>{if(!usablePlaylistSnapshot(data))throw new Error('playlist snapshot unavailable');lastSnapshot=data;return data;})
    .catch(error=>{snapshot=undefined;throw error;});
}
/**
 * One-time native startup seed for installs that have not opened Playlist yet.
 * App startup calls this only after the principal UI has painted, independently
 * of optional page warmup. A verified SQLite row makes the call local-only on
 * later launches.
 */
export async function preparePlaylistRosterOffline():Promise<PlaylistRosterPreparationResult> {
  if(!IOS_APP&&!MAC_APP)return {ready:true,retryable:false,stage:'not-native'};
  try {
    // Mac can paint immediately from its WebView last-good roster, so the
    // normal load path may not await the native SQLite row. Check that durable
    // authority before starting any live enumeration: a transient shorter
    // ITLibrary result must never overwrite an already verified complete row.
    // Startup only needs a readiness bit. Avoid transferring and decoding the
    // Mac's multi-megabyte membership graph merely to rediscover that its
    // checksum-valid SQLite row already exists.
    const status=await readPlaylistRosterStatus();
    if(status?.generation===PLAYLIST_ROSTER_VERIFIED)return {ready:true,retryable:false,stage:'already-ready'};
    await hydratePlaylistRosterFile();
    if(playlistRosterFileVerified)return {ready:true,retryable:false,stage:'already-ready'};
    await loadPlaylistSnapshot();
    if(playlistRosterFileVerified)return {ready:true,retryable:false,stage:'already-ready'};
    // A cold local load already starts the one bounded server corroboration.
    // Reuse it instead of enumerating the full Media Library a second time.
    if(playlistRosterBootstrap){
      const result=await playlistRosterBootstrap;
      if(result==='ready')return {ready:true,retryable:false,stage:'ready'};
      if(result==='proof-rejected')return {ready:false,retryable:false,stage:'proof-rejected'};
      if(result==='offline')return {ready:false,retryable:true,stage:'offline'};
      return {ready:false,retryable:true,stage:'fetch-write-error'};
    }
    if(typeof navigator!=='undefined'&&navigator.onLine===false)
      return {ready:false,retryable:true,stage:'offline'};
    if(!playlistRosterFileVerified&&typeof navigator!=='undefined'&&navigator.onLine!==false){
      const [native,bundled]=await Promise.all([
        loadNativePlaylistSnapshotInNativeApp().catch(()=>null),
        bundledPlaylistSnapshot().catch(()=>undefined),
      ]);
      if(!usablePlaylistSnapshot(native)||!playlistSnapshotMatchesNativePlatform(native)){
        await writePlaylistRosterDiagnostic({stage:'native-unavailable'});
        return {ready:false,retryable:true,stage:'native-unavailable'};
      }
      corroboratePlaylistRosterFile(native);
      if(playlistRosterFileVerified)return {ready:true,retryable:false,stage:'ready'};
      const result=await bootstrapPlaylistRoster(native,bundled);
      if(result==='proof-rejected')return {ready:false,retryable:false,stage:'proof-rejected'};
      if(result==='offline')return {ready:false,retryable:true,stage:'offline'};
      if(result!=='ready')return {ready:false,retryable:true,stage:'fetch-write-error'};
    }
    await playlistRosterBootstrap;
    if(playlistRosterFileWrite)await playlistRosterFileWrite;
    return playlistRosterFileVerified
      ?{ready:true,retryable:false,stage:'ready'}
      :{ready:false,retryable:true,stage:'fetch-write-error'};
  } catch(error) {
    await writePlaylistRosterDiagnostic({stage:'startup-error',error:error instanceof Error?error.name:'error'});
    return {ready:false,retryable:true,stage:'startup-error'};
  }
}
const key = textKey;
export function playlistsContainingTrack(snapshot:PlaylistSnapshot|null|undefined,track:Pick<PlaylistTrack,'title'|'artist'|'album'|'albumArtist'|'persistentId'>) {
  if(!snapshot)return [];
  const persistentId=key(track.persistentId);
  const title=key(track.title),artist=key(track.artist || track.albumArtist),album=key(track.album);
  const matches=snapshot.playlists.filter(playlist=>playlist.items.some(item=>{
    const candidate=snapshot.tracks[item];
    if(!candidate||candidate.missing)return false;
    if(persistentId&&key(candidate.persistentId)===persistentId)return true;
    if(!title||!artist||key(candidate.title)!==title||key(candidate.artist || candidate.albumArtist)!==artist)return false;
    return !album||key(candidate.album)===album;
  }));
  const seen=new Set<string>();
  return matches.filter((playlist,index)=>{
    const identity=key(playlist.name)||String(playlist.id||`playlist:${index}`);
    if(seen.has(identity))return false;
    seen.add(identity);
    return true;
  });
}

type PlaylistMembershipIndex={
  pid:Map<string,Set<string>>;
  titleArtist:Map<string,Set<string>>;
  titleArtistAlbum:Map<string,Set<string>>;
};
const playlistMembershipIndexCache=new WeakMap<PlaylistSnapshot,Map<string,PlaylistMembershipIndex>>();
function playlistMembershipIndex(
  snapshot:PlaylistSnapshot,
  excludedNameFragments:ReadonlyArray<string>,
  excludedExactNames:ReadonlyArray<string>,
  excludedNamePrefixes:ReadonlyArray<string>,
) {
  const excluded=excludedNameFragments.map(key).filter(Boolean).sort();
  const excludedExact=[...new Set(excludedExactNames.map(key).filter(Boolean))].sort();
  const excludedPrefixes=[...new Set(excludedNamePrefixes.map(key).filter(Boolean))].sort();
  const cacheKey=`${excluded.join('\u001f')}\u001e${excludedExact.join('\u001f')}\u001e${excludedPrefixes.join('\u001f')}`;
  const snapshotCache=playlistMembershipIndexCache.get(snapshot)||new Map<string,PlaylistMembershipIndex>();
  playlistMembershipIndexCache.set(snapshot,snapshotCache);
  const cached=snapshotCache.get(cacheKey);
  if(cached)return cached;
  const index:PlaylistMembershipIndex={pid:new Map(),titleArtist:new Map(),titleArtistAlbum:new Map()};
  const add=(target:Map<string,Set<string>>,identity:string,playlistId:string)=>{
    if(!identity)return;
    const values=target.get(identity)||new Set<string>();
    values.add(playlistId);
    target.set(identity,values);
  };
  snapshot.playlists.forEach((playlist,playlistIndex)=>{
    const playlistName=key(playlist.name);
    if(excludedExact.includes(playlistName)
      || excluded.some(fragment=>playlistName.includes(fragment))
      || excludedPrefixes.some(prefix=>playlistName.startsWith(prefix)))return;
    // Apple Music can expose the same logical playlist more than once with
    // different persistent IDs. Count identical normalized names only once.
    const playlistId=playlistName||String(playlist.id||`playlist:${playlistIndex}`);
    playlist.items.forEach(item=>{
      const candidate=snapshot.tracks[item];
      if(!candidate||candidate.missing)return;
      const persistentId=key(candidate.persistentId);
      if(persistentId)add(index.pid,persistentId,playlistId);
      const title=key(candidate.title),artist=key(candidate.artist||candidate.albumArtist);
      if(!title||!artist)return;
      const base=`${title}\u001f${artist}`;
      add(index.titleArtist,base,playlistId);
      add(index.titleArtistAlbum,`${base}\u001f${key(candidate.album)}`,playlistId);
    });
  });
  snapshotCache.set(cacheKey,index);
  return index;
}

/**
 * Count playlist membership for many tracks in one roster pass. Matching is
 * intentionally identical to playlistsContainingTrack: persistent ID first,
 * then canonical title + artist + optional album. Each playlist contributes at
 * most once even when it contains the same song more than once.
 */
export function playlistInclusionCounts(
  snapshot:PlaylistSnapshot|null|undefined,
  tracks:ReadonlyArray<Pick<PlaylistTrack,'title'|'artist'|'album'|'albumArtist'|'persistentId'>>,
  excludedNameFragments:ReadonlyArray<string>=[],
  excludedExactNames:ReadonlyArray<string>=[],
  excludedNamePrefixes:ReadonlyArray<string>=[],
) {
  if(!snapshot)return tracks.map(()=>0);
  const {pid,titleArtist,titleArtistAlbum}=playlistMembershipIndex(snapshot,excludedNameFragments,excludedExactNames,excludedNamePrefixes);
  return tracks.map(track=>{
    const matches=new Set<string>();
    const persistentId=key(track.persistentId);
    if(persistentId)pid.get(persistentId)?.forEach(id=>matches.add(id));
    const title=key(track.title),artist=key(track.artist||track.albumArtist);
    if(title&&artist){
      const base=`${title}\u001f${artist}`;
      const album=key(track.album);
      (album?titleArtistAlbum.get(`${base}\u001f${album}`):titleArtist.get(base))?.forEach(id=>matches.add(id));
    }
    return matches.size;
  });
}
// Display metadata excludes Plt/Spl; Content keeps its independent scoring rules.
export function playlistMetadataInclusionCounts(snapshot:PlaylistSnapshot|null|undefined,tracks:ReadonlyArray<PlaylistTrack>,currentPlaylistId?:string) {
  const current=currentPlaylistId?snapshot?.playlists.find(playlist=>playlist.id===currentPlaylistId):undefined;
  return playlistInclusionCounts(snapshot,tracks,['plt','spl'],['test',...(current?[current.name]:[])],['n_','m_']);
}
export function playlistLibraryIndex(rows: any[]) {
  const pid = new Map<string, any[]>(), identity = new Map<string, any[]>(), titleArtist = new Map<string, any[]>();
  for (const row of rows) {
    // Native/legacy snapshots may omit the flag even though every row belongs
    // to the local library. Only an explicit zero means outside the library.
    if (row.in_library === 0) continue;
    const rowPid=persistentIdKey(row.apple_pid || row.persistentId || row.persistentID);
    if (rowPid) pid.set(rowPid,[...(pid.get(rowPid)||[]),row]);
    const rowArtist=row.artist || row.album_artist;
    const k = [row.title,rowArtist,canonicalAlbum(row.album_artist || rowArtist,row.album)].map(key).join('\u001f');
    identity.set(k,[...(identity.get(k)||[]),row]);
    const titleArtistKey = [row.title,row.artist || row.album_artist].map(key).join('\u001f');
    titleArtist.set(titleArtistKey,[...(titleArtist.get(titleArtistKey)||[]),row]);
  }
  return (track:PlaylistTrack) => {
    if (track.missing) return undefined;
    const trackPid=persistentIdKey(track.persistentId);
    const matches = trackPid ? pid.get(trackPid) : undefined;
    if (matches?.length === 1) return matches[0];
    const trackArtist=track.artist || track.albumArtist;
    const byName = identity.get([track.title,trackArtist,canonicalAlbum(track.albumArtist || trackArtist,track.album)].map(key).join('\u001f'));
    if(byName?.length === 1)return byName[0];
    // Playlist exports and the live library can name the same release
    // differently (for example a base album versus a deluxe edition). A
    // unique title + artist is still an unambiguous library identity.
    const byTitleArtist = titleArtist.get([track.title,track.artist || track.albumArtist].map(key).join('\u001f'));
    return byTitleArtist?.length === 1 ? byTitleArtist[0] : undefined;
  };
}


export type PlaylistRankRow = { contentContribution?:number; usageContribution?:number; usageScore?:number; usageSessions?:number; id:string; name:string; rank:number; allTimeRank?:number; metadata:MetaItem[]; v:string; avg:number; score:number; referenceScore:number; recency:number; trackCount:number; lastPlayedMs:number; hue:number; explanation:string; change?:number; comparison?:string; bestRank?:number; loved?:boolean; path?:string; rawPlays?:number; effectivePlays?:number; rawHours?:number; effectiveHours?:number };
export type PlaylistMetaRow = { contentContribution:number; usageContribution:number; id:string; metadata:MetaItem[]; explanation:string; avg:number; referenceScore:number; recency:number; trackCount:number; lastPlayedMs:number };

export function sortPlaylistsByRank(playlists:Playlist[],rankRows:Pick<PlaylistRankRow,'id'|'rank'>[],source:Playlist[]=playlists) {
  const rankById=new Map(rankRows.map(row=>[row.id,row.rank]));
  void source;
  return [...playlists].sort((a,b)=>
    (rankById.get(a.id)??Infinity)-(rankById.get(b.id)??Infinity)
    ||String(a.name || '').localeCompare(String(b.name || ''),'vi',{sensitivity:'base'})
    ||String(a.id || '').localeCompare(String(b.id || ''),'en'),
  );
}

const includedPlaylistCollator=new Intl.Collator('vi',{sensitivity:'base',numeric:true});
const includedPlaylistSortKey=(value:unknown)=>String(value || '').normalize('NFC').trim().replace(/^[\s\p{P}\p{S}_]+/u,'').trim();
export function sortIncludedPlaylists(playlists:Playlist[]) {
  return [...playlists].sort((a,b)=>{
    const left=includedPlaylistSortKey(a.name),right=includedPlaylistSortKey(b.name);
    const leftNumeric=/^\p{N}/u.test(left),rightNumeric=/^\p{N}/u.test(right);
    return Number(rightNumeric)-Number(leftNumeric)
      ||includedPlaylistCollator.compare(left,right)
      ||String(a.id || '').localeCompare(String(b.id || ''),'en');
  });
}

type PlaylistActivity = NonNullable<CanonicalPlaylistRankEnvelope['playlistActivity']>;
function indexPlaylistActivity(rows:PlaylistActivity) {
  const byId=new Map<string,number>();
  const byName=new Map<string,number>();
  for(const row of rows){
    const time=Math.max(0,Number(row.lastPlayedAt)||0)*1000;
    for(const alias of row.aliases){
      const id=playlistIdKey(alias.localId);
      if(!byId.has(id))byId.set(id,time);
    }
    const name=foldedPlaylistText(row.name);
    byName.set(name,byName.has(name)?0:time);
  }
  return {byId,byName};
}
let activityIndex:{rows:PlaylistActivity;index:ReturnType<typeof indexPlaylistActivity>}|undefined;
export function sharedPlaylistLastPlayed(playlist:Pick<Playlist,'id'|'name'> & {usageLastPlayedAt?:number},rows=canonicalPlaylistRanks?.playlistActivity) {
  const localTime=Math.max(0,Number(playlist.usageLastPlayedAt)||0)*1000;
  if(!rows?.length)return localTime;
  if(activityIndex?.rows!==rows)activityIndex={rows,index:indexPlaylistActivity(rows)};
  const {byId,byName}=activityIndex.index;
  return Math.max(localTime,byId.get(playlistIdKey(playlist.id)) ?? byName.get(foldedPlaylistText(playlist.name)) ?? 0);
}
export function lovedPlaylistSortTime(_playlist:Pick<Playlist,'id'|'name'>,lastPlayedMs:number,_records=readPlaylistPreferences()) {
  // Favoriting changes membership, never listening recency.
  return Number.isFinite(lastPlayedMs)?Math.max(0,lastPlayedMs):0;
}
export function sortPlaylistRowsByLastPlayed<T extends Pick<PlaylistRankRow,'lastPlayedMs'>>(rows:readonly T[]):T[] {
  const timestamp=(row:T)=>Number.isFinite(row.lastPlayedMs) && row.lastPlayedMs>0 ? row.lastPlayedMs : -Infinity;
  return rows.map((row,index)=>({row,index}))
    .sort((a,b)=>timestamp(b.row)-timestamp(a.row) || a.index-b.index)
    .map(({row})=>row);
}

export const PLAYLIST_KEYWORDS_EVENT = 'music-stats:playlist-keywords-changed';
export type PlaylistKeywordRule = { keyword:string; enabled:boolean; match?:'contains'|'exact'|'rawContains'|'word' };
const LIBRARY_HIDDEN_PLAYLIST_KEYWORDS = [
  'Top','Now','MP','MM','Rating','Archive','LM','0_',
  'New Songs','New Unplayed Song','Good Old Songs','Rated Songs','Songs to Review','Songdata','Songs Play',
  'Bo sung play artist','Bai Hat Yeu Thich','Bài Hát Yêu Thích','Lastest Scrobbles',
];
const PLAYLIST_KEYWORDS_KEY = 'music-stats:playlist-rank-keywords:v1';
export const DEFAULT_PLAYLIST_KEYWORDS: PlaylistKeywordRule[] = [
  {keyword:'_',enabled:true,match:'rawContains'},
  {keyword:'Test',enabled:true,match:'exact'},
  {keyword:'Rating STOP RATING',enabled:true,match:'contains'},
  {keyword:'Top Tracks last week',enabled:true,match:'exact'},
  {keyword:'Best',enabled:true,match:'contains'},
  {keyword:'SPL',enabled:true,match:'contains'},
  {keyword:'BXH',enabled:true,match:'contains'},
  {keyword:'POST ROCK MP',enabled:true,match:'contains'},
];
function playlistKeywordKey(keyword:string) { return keyword.includes('_')?keyword.normalize('NFC').toLowerCase().trim():foldedPlaylistText(keyword); }
function normalizePlaylistKeywordRules(value:unknown): PlaylistKeywordRule[] {
  const source=Array.isArray(value)?value:DEFAULT_PLAYLIST_KEYWORDS;
  const seen=new Set<string>();
  return source.flatMap((item:any)=>{
    const keyword=String(typeof item==='string'?item:item?.keyword || '').trim();
    const key=playlistKeywordKey(keyword);
    if(!key || seen.has(key))return [];
    seen.add(key);
    const match=item?.match==='exact'||item?.match==='rawContains'||item?.match==='word'||item?.match==='contains'?item.match:undefined;
    return [{keyword,enabled:item?.enabled!==false,match}];
  });
}
export function readPlaylistKeywordRules(): PlaylistKeywordRule[] {
  if(typeof window==='undefined')return DEFAULT_PLAYLIST_KEYWORDS;
  try {
    const raw=window.localStorage.getItem(PLAYLIST_KEYWORDS_KEY);
    if(!raw)return DEFAULT_PLAYLIST_KEYWORDS;
    const parsed=JSON.parse(raw);
    const saved=normalizePlaylistKeywordRules(parsed);
    const hasTypedRules=Array.isArray(parsed) && parsed.some((item:any)=>item && typeof item==='object' && 'keyword' in item);
    if(hasTypedRules)return saved;
    const seen=new Set(saved.map(rule=>playlistKeywordKey(rule.keyword)));
    return [...DEFAULT_PLAYLIST_KEYWORDS.filter(rule=>!seen.has(playlistKeywordKey(rule.keyword))),...saved];
  } catch { return DEFAULT_PLAYLIST_KEYWORDS; }
}
export function savePlaylistKeywordRules(rules:PlaylistKeywordRule[]) {
  const next=normalizePlaylistKeywordRules(rules);
  try { window.localStorage.setItem(PLAYLIST_KEYWORDS_KEY,JSON.stringify(next)); } catch {}
  invalidatePlaylistSnapshot();
  try { window.dispatchEvent(new Event(PLAYLIST_KEYWORDS_EVENT)); } catch {}
  queuePlaylistKeywordSave(next);
  return next;
}
export function resetPlaylistKeywordRules() {
  try { window.localStorage.removeItem(PLAYLIST_KEYWORDS_KEY); } catch {}
  invalidatePlaylistSnapshot();
  try { window.dispatchEvent(new Event(PLAYLIST_KEYWORDS_EVENT)); } catch {}
  queuePlaylistKeywordSave(DEFAULT_PLAYLIST_KEYWORDS);
  return DEFAULT_PLAYLIST_KEYWORDS;
}
function playlistKeywordExcluded(name:string) {
  const folded=foldedPlaylistText(name);
  return readPlaylistKeywordRules().some(rule=>{
    if(!rule.enabled)return false;
    const key=playlistKeywordKey(rule.keyword);
    if(!key)return false;
    if(rule.match==='rawContains'||rule.keyword.includes('_'))return name.toLowerCase().includes(rule.keyword.toLowerCase());
    if(rule.match==='exact')return folded===key;
    if(/^[\p{L}\p{N}]{1,3}$/u.test(key))return new RegExp(`(^|\\s)${key.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(\\s|$)`,'u').test(folded);
    return folded.includes(key);
  });
}
function playlistLibraryKeywordHidden(name:string) {
  const folded=foldedPlaylistText(name);
  return LIBRARY_HIDDEN_PLAYLIST_KEYWORDS.some(keyword=>{
    const key=playlistKeywordKey(keyword);
    if(!key)return false;
    if(/^[\p{L}\p{N}]{1,3}$/u.test(key))return new RegExp(`(^|\\s)${key.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(\\s|$)`,'u').test(folded);
    return folded.includes(key);
  });
}

export const PLAYLIST_RANK_EXCLUDES_EVENT = 'music-stats:playlist-rank-excludes-changed';

// Storage notifications include unrelated API/artwork caches from other tabs.
// Only the owning setting (or localStorage.clear) can invalidate these inputs.
export function playlistSettingEventAffects(event:Event, setting:'keywords'|'excludes'|'preferences') {
  if(event.type!=='storage')return true;
  const storageEvent=event as StorageEvent;
  if(storageEvent.storageArea && storageEvent.storageArea!==window.localStorage)return false;
  return storageEvent.key===null || storageEvent.key===(setting==='keywords'?PLAYLIST_KEYWORDS_KEY:setting==='excludes'?PLAYLIST_RANK_EXCLUDES_KEY:PLAYLIST_PREFERENCES_KEY);
}
const PLAYLIST_RANK_EXCLUDES_KEY = 'music-stats:playlist-rank-excludes:v1';
export function playlistRankExcludeKey(playlist:Pick<Playlist,'id'|'name'>) {
  return normalizedPlaylistId(playlist.id) || foldedPlaylistText(playlist.name);
}
export function readPlaylistRankExcludes() {
  try {
    const value=JSON.parse(window.localStorage.getItem(PLAYLIST_RANK_EXCLUDES_KEY) || '[]');
    return new Set(Array.isArray(value) ? value.filter(item=>typeof item==='string').map(normalizedPlaylistId).filter(Boolean) : []);
  } catch { return new Set<string>(); }
}
export function addPlaylistRankExclude(playlist:Pick<Playlist,'id'|'name'>) {
  setPlaylistPreference(playlist,'rankExcluded',true);
  return readPlaylistRankExcludes();
}
export function removePlaylistRankExclude(playlist:Pick<Playlist,'id'|'name'>) {
  setPlaylistPreference(playlist,'rankExcluded',false);
  return readPlaylistRankExcludes();
}

const PLAYLIST_RANK_HISTORY_KEY = 'music-stats:playlist-rank-history:v2';
export const PLAYLIST_RANK_HISTORY_EVENT = 'music-stats:playlist-rank-history-changed';
export type PlaylistRankHistoryPoint = { id:string; name:string; rank:number };
export type PlaylistRankHistorySnapshot = { period:string; rows:PlaylistRankHistoryPoint[] };
type PlaylistRankingSettings={keywordsUpdatedAt?:number;keywords?:PlaylistKeywordRule[];excludes?:string[];preferences?:PlaylistPreferenceRecord[];history?:PlaylistRankHistorySnapshot[];formula?:PlaylistRankingFormula;updatedAt?:string}|null;
let playlistRankingSync:Promise<void>|undefined;
function dispatchPlaylistRankingEvents(keywordsChanged:boolean,excludesChanged:boolean) {
  if(keywordsChanged){invalidatePlaylistSnapshot();try{window.dispatchEvent(new Event(PLAYLIST_KEYWORDS_EVENT));}catch{}}
  if(excludesChanged)try{window.dispatchEvent(new Event(PLAYLIST_RANK_EXCLUDES_EVENT));}catch{}
}
function writePlaylistKeywordRulesLocal(rules:PlaylistKeywordRule[]) {
  const next=normalizePlaylistKeywordRules(rules);
  try { window.localStorage.setItem(PLAYLIST_KEYWORDS_KEY,JSON.stringify(next)); } catch {}
  return next;
}
function writePlaylistRankExcludesLocal(excludes:ReadonlySet<string>|string[]) {
  const next=[...(excludes instanceof Set ? excludes : new Set(excludes))].filter(item=>typeof item==='string'&&item.trim());
  try { window.localStorage.setItem(PLAYLIST_RANK_EXCLUDES_KEY,JSON.stringify(next)); } catch {}
  return new Set(next);
}
function hasCustomLocalPlaylistRankingSettings() {
  if(typeof window==='undefined')return false;
  try {
    if(readPlaylistRankExcludes().size)return true;
    if(readPlaylistRankHistory().length)return true;
    if(!window.localStorage.getItem(PLAYLIST_KEYWORDS_KEY))return false;
    return JSON.stringify(readPlaylistKeywordRules())!==JSON.stringify(DEFAULT_PLAYLIST_KEYWORDS);
  } catch { return false; }
}
function applyPlaylistRankingSettings(settings:PlaylistRankingSettings, readHistory=false) {
  if(!settings || typeof window==='undefined')return;
  const stamp=Date.parse(settings.updatedAt||'');
  const last=Number(window.localStorage.getItem('music-stats:playlist-settings-applied-at')||0);
  if(Number.isFinite(stamp)&&stamp<last)return;
  if(Number.isFinite(stamp))window.localStorage.setItem('music-stats:playlist-settings-applied-at',String(stamp));
  let keywordsChanged=false,excludesChanged=false;
  const keywordStamp=Number(settings.keywordsUpdatedAt)||0;
  const lastKeywordStamp=Number(window.localStorage.getItem('music-stats:playlist-keywords-applied-at')||0);
  if(Array.isArray(settings.keywords)&&!pendingPlaylistKeywords()&&keywordStamp>=lastKeywordStamp) {
    window.localStorage.setItem('music-stats:playlist-keywords-applied-at',String(keywordStamp));
    const next=normalizePlaylistKeywordRules(settings.keywords);
    if(JSON.stringify(next)!==JSON.stringify(readPlaylistKeywordRules())) {
      writePlaylistKeywordRulesLocal(next);
      keywordsChanged=true;
    }
  }
  if(Array.isArray(settings.excludes)) {
    const current=[...readPlaylistRankExcludes()].sort();
    const next=[...new Set(settings.excludes.filter(item=>typeof item==='string'&&item.trim()))].sort();
    if(JSON.stringify(next)!==JSON.stringify(current)) {
      writePlaylistRankExcludesLocal(next);
      excludesChanged=true;
    }
  }
  if(Array.isArray(settings.preferences))applyPlaylistPreferenceRecords(settings.preferences);
  if(settings.formula)applyPlaylistRankingFormula(settings.formula);
  if(readHistory && Array.isArray(settings.history)) {
    const remote=normalizePlaylistRankHistory(settings.history);
    const merged=mergePlaylistRankHistory(readPlaylistRankHistory(),remote);
    writePlaylistRankHistoryLocal(merged);
    if(CAN_WRITE && JSON.stringify(merged)!==JSON.stringify(remote)) {
      void fetchPlaylistRankingSettings('POST',{history:merged}).then(applyPlaylistRankingSettings).catch(()=>undefined);
    }
  }
  dispatchPlaylistRankingEvents(keywordsChanged,excludesChanged);
}
async function fetchPlaylistRankingSettings(method:'GET'|'POST',body?:unknown):Promise<PlaylistRankingSettings> {
  if(DATA_SOURCE!=='Server')return null;
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const to = setTimeout(() => ctl?.abort(), FETCH_TIMEOUT_MS);
  try {
    const response=await fetch(API_BASE+'/settings/playlist-ranking',{
      method,
      headers:{Authorization:'Bearer '+API_TOKEN,...(method==='POST'?{'content-type':'application/json'}:{})},
      body:method==='POST'?JSON.stringify(body || {}):undefined,
      signal:ctl?.signal,
    });
    if(!response.ok)throw new Error('HTTP '+response.status);
    const data=await response.json();
    return data?.settings ?? null;
  } catch(error) {
    if(method==='GET')return await loadLocalSettingInNativeApp('playlist_ranking_settings').catch(()=>null) as PlaylistRankingSettings;
    throw error;
  } finally { clearTimeout(to); }
}
function pushPlaylistRankingSettings(patch:NonNullable<PlaylistRankingSettings>) {
  if(!CAN_WRITE || DATA_SOURCE!=='Server')return;
  void fetchPlaylistRankingSettings('POST',patch).then(applyPlaylistRankingSettings).catch(()=>undefined);
}
const PLAYLIST_KEYWORD_PENDING_KEY='music-stats:playlist-keywords-pending:v1';
function pendingPlaylistKeywords():{keywords:PlaylistKeywordRule[];keywordsUpdatedAt:number}|null {
  try{return JSON.parse(window.localStorage.getItem(PLAYLIST_KEYWORD_PENDING_KEY)||'null');}catch{return null;}
}
function queuePlaylistKeywordSave(keywords:PlaylistKeywordRule[]) {
  const keywordsUpdatedAt=Math.max(Date.now(),(pendingPlaylistKeywords()?.keywordsUpdatedAt||0)+1);
  window.localStorage.setItem(PLAYLIST_KEYWORD_PENDING_KEY,JSON.stringify({keywords,keywordsUpdatedAt}));
  void flushPlaylistKeywordSave();
}
async function flushPlaylistKeywordSave() {
  const pending=pendingPlaylistKeywords();
  if(!pending||!CAN_WRITE||DATA_SOURCE!=='Server')return;
  try{
    const saved=await fetchPlaylistRankingSettings('POST',pending);
    if(saved&&Number(saved.keywordsUpdatedAt)>=pending.keywordsUpdatedAt&&pendingPlaylistKeywords()?.keywordsUpdatedAt===pending.keywordsUpdatedAt){
      window.localStorage.removeItem(PLAYLIST_KEYWORD_PENDING_KEY);
      applyPlaylistRankingSettings(saved);
    }
  }catch{/* Retain pending edit for the next sync, including after restart. */}
}
let playlistSettingsEpoch=playlistRankingEpoch();
export function syncPlaylistRankingSettings(force=false) {
  if(!force && playlistSettingsEpoch===playlistRankingEpoch())return playlistRankingSync||Promise.resolve();
  playlistSettingsEpoch=playlistRankingEpoch();
  if(!force && playlistRankingSync)return playlistRankingSync;
  playlistRankingSync=(async()=>{
    if(IOS_APP||MAC_APP){
      const local=await loadPlaylistPreferencesInNativeApp().catch(()=>null);
      if(local)reconcilePlaylistPreferencesFromNative(local);
      void syncPlaylistPreferenceCommandsInNativeApp(API_BASE,API_TOKEN).then(async()=>{const refreshed=await loadPlaylistPreferencesInNativeApp().catch(()=>null);if(refreshed)reconcilePlaylistPreferencesFromNative(refreshed);}).catch(()=>null);
    }
    await flushPlaylistKeywordSave();
    const settings=await fetchPlaylistRankingSettings('GET').catch(()=>null);
    if(settings) {
      applyPlaylistRankingSettings(settings,true);
    } else if(CAN_WRITE && hasCustomLocalPlaylistRankingSettings()) {
      await fetchPlaylistRankingSettings('POST',{keywords:readPlaylistKeywordRules(),excludes:[...readPlaylistRankExcludes()],preferences:readPlaylistPreferences(),formula:readPlaylistRankingFormula()}).then(applyPlaylistRankingSettings);
    }
    await fetchCanonicalPlaylistRanks('GET').catch(()=>null);
  })().catch(()=>undefined).finally(()=>{playlistRankingSync=undefined;});
  return playlistRankingSync;
}

let playlistFormulaPushTimer:ReturnType<typeof setTimeout>|undefined;
if(typeof window!=='undefined'&&typeof window.addEventListener==='function')window.addEventListener(PLAYLIST_RANKING_FORMULA_EDIT_EVENT,()=>{
  if(playlistFormulaPushTimer)clearTimeout(playlistFormulaPushTimer);
  playlistFormulaPushTimer=setTimeout(()=>pushPlaylistRankingSettings({formula:readPlaylistRankingFormula()}),350);
});

type CanonicalPlaylistRankAlias={deviceId:string;platform:'ios'|'mac';localId:string};
type CanonicalPlaylistRankRow={
  key:string;rank:number;localId:string;name:string;nameKey:string;memberFingerprint:string;
  trackCount:number;rawPlays:number;effectivePlays:number;contentPlays?:number;rawHours:number;effectiveHours:number;
  usageTrackDays?:Record<string,number>;usageTrackKeysByDay?:Record<string,string[]>;usageActivity?:number[];
  usageSessions:number;usageDepthSum:number;usageLastPlayedAt:number;usageDepth:number;confidence:number;globalConfidence:number;
  avg:number;level:number;coverage:number;score:number;legacyScore:number;usageScore:number;aliases:CanonicalPlaylistRankAlias[];
};
export function sharedAlbumActivity(){return canonicalPlaylistRanks?.albumActivity;}
type CanonicalPlaylistRankEnvelope={preferences?:PlaylistPreferenceRecord[];albumActivity?:{artist:string;album:string;lastPlayedAt:number}[];playlistActivity?:{name:string;aliases:CanonicalPlaylistRankAlias[];lastPlayedAt:number}[];folders?:{id:string;name:string;folder:string}[];formula?:PlaylistRankingFormula;devices?:{deviceId:string;platform:'ios'|'mac';revision:string;submittedAt:number;playlistCount:number}[];rows?:CanonicalPlaylistRankRow[]};
const PLAYLIST_CANONICAL_RANKS_KEY='music-stats:playlist-canonical-ranks:v1';
function usableCachedCanonicalPlaylistRanks(value:unknown):CanonicalPlaylistRankEnvelope|null{
  if(!value||typeof value!=='object'||!Array.isArray((value as any).rows))return null;
  const envelope=value as CanonicalPlaylistRankEnvelope,rows=envelope.rows||[];
  const nativeDisplayFloor=IOS_APP?20:MAC_APP?18:0;
  // At cold start the device projection can still be unavailable, so its
  // playlistCount cannot protect us from a truncated cache. Native screens
  // have a fixed Top 20/18 contract: wait for the canonical GET instead of
  // briefly painting a smaller stale response.
  if(nativeDisplayFloor&&rows.length<nativeDisplayFloor)return null;
  const largestProjection=Math.max(0,...(envelope.devices||[]).map(device=>Number(device.playlistCount)||0));
  // A previous interrupted/settings-transition response left two canonical rows
  // beside a 250+ playlist device projection. Do not paint that partial cache on
  // the next launch; wait for the authoritative GET instead. A live response is
  // still accepted below even when the user has intentionally excluded most rows.
  if(largestProjection>=18&&rows.length<Math.min(18,largestProjection))return null;
  return envelope;
}
let canonicalPlaylistRanks:CanonicalPlaylistRankEnvelope|null=(()=>{
  if(typeof window==='undefined')return null;
  try{return usableCachedCanonicalPlaylistRanks(JSON.parse(largeCacheStorage.getItem(PLAYLIST_CANONICAL_RANKS_KEY)||'null'));}catch{return null;}
})();

function applyCanonicalPlaylistRanks(value:unknown){
  if(!value||typeof value!=='object'||!Array.isArray((value as any).rows))return canonicalPlaylistRanks;
  const next=value as CanonicalPlaylistRankEnvelope;
  // An empty projection response must not erase a usable saved ranking while
  // startup/library hydration is incomplete. Explicit exclusions filter locally.
  if(!next.rows?.length&&canonicalPlaylistRanks?.rows?.length)return canonicalPlaylistRanks;
  if(Array.isArray(next.preferences))applyPlaylistPreferenceRecords(next.preferences);
  const changed=JSON.stringify(next)!==JSON.stringify(canonicalPlaylistRanks);
  const foldersChanged=JSON.stringify(next.folders)!==JSON.stringify(canonicalPlaylistRanks?.folders);
  canonicalPlaylistRanks=next;
  if(foldersChanged){
    snapshot=undefined;
    if(lastRawSnapshot)lastSnapshot=scopePlaylistSnapshot(lastRawSnapshot);
    try{window.dispatchEvent(new Event(PLAYLIST_SNAPSHOT_EVENT));}catch{}
  }
  if(next.formula)applyPlaylistRankingFormula(next.formula);
  if(changed){
    try{largeCacheStorage.setItem(PLAYLIST_CANONICAL_RANKS_KEY,JSON.stringify(next));}catch{}
    playlistRankBaseCache.clear();playlistPeriodCache.clear();
    try{window.dispatchEvent(new Event(PLAYLIST_RANK_HISTORY_EVENT));}catch{}
  }
  return canonicalPlaylistRanks;
}

async function fetchCanonicalPlaylistRanks(method:'GET'|'POST',body?:unknown){
  if(DATA_SOURCE!=='Server')return canonicalPlaylistRanks;
  const ctl=typeof AbortController!=='undefined'?new AbortController():null;
  const to=setTimeout(()=>ctl?.abort(),FETCH_TIMEOUT_MS);
  try{
    const response=await fetch(API_BASE+'/settings/playlist-ranking/projection',{
      method,headers:{Authorization:'Bearer '+API_TOKEN,...(method==='POST'?{'content-type':'application/json'}:{})},
      body:method==='POST'?JSON.stringify(body||{}):undefined,signal:ctl?.signal,
    });
    if(!response.ok)throw new Error('HTTP '+response.status);
    return applyCanonicalPlaylistRanks(await response.json());
  }finally{clearTimeout(to);}
}

let playlistProjectionTimer:ReturnType<typeof setTimeout>|undefined;
let pendingPlaylistProjection:unknown;
let playlistProjectionAuthorized=false;
let lastPlaylistProjectionRevision='';
function schedulePlaylistRankProjection(payload:any){
  if((!IOS_APP&&!MAC_APP)||!CAN_WRITE||DATA_SOURCE!=='Server'||!playlistProjectionAuthorized||!payload.rows?.length)return;
  pendingPlaylistProjection=payload;
  if(payload.revision===lastPlaylistProjectionRevision){playlistProjectionAuthorized=false;return;}
  if(playlistProjectionTimer)clearTimeout(playlistProjectionTimer);
  playlistProjectionTimer=setTimeout(()=>{
    playlistProjectionTimer=undefined;
    const next=pendingPlaylistProjection as any;
    if(!next||next.revision===lastPlaylistProjectionRevision)return;
    void fetchCanonicalPlaylistRanks('POST',next).then(()=>{lastPlaylistProjectionRevision=next.revision;playlistProjectionAuthorized=false;}).catch(()=>undefined);
  },500);
}

function canUseLocalStorage() { return typeof window !== 'undefined' && !!window.localStorage; }
function playlistRankPeriod(snapshot:PlaylistSnapshot|null) {
  const ym = /^\d{4}-\d{2}/.exec(String(snapshot?.exportedAt || ''))?.[0]
    || new Date(Date.now()+7*3600e3).toISOString().slice(0,7);
  return per(ym);
}
export function normalizePlaylistRankHistory(value:unknown):PlaylistRankHistorySnapshot[] {
  if(!Array.isArray(value))return [];
  const periods=new Map<string,Map<string,PlaylistRankHistoryPoint>>();
  for(const snapshot of value.slice(-36)) {
    const period=typeof snapshot?.period==='string'?snapshot.period.trim().slice(0,32):'';
    if(!period || !Array.isArray(snapshot?.rows))continue;
    const rows=periods.get(period) || new Map<string,PlaylistRankHistoryPoint>();
    for(const row of snapshot.rows.slice(0,1000)) {
      const id=typeof row?.id==='string'?row.id.trim().slice(0,300):'';
      const name=typeof row?.name==='string'?row.name.trim().slice(0,300):'';
      const rank=Number(row?.rank);
      if(!id || !name || !Number.isInteger(rank) || rank<=0 || rank>100000)continue;
      rows.set(id,{id,name,rank});
    }
    if(rows.size)periods.set(period,rows);
  }
  return [...periods].slice(-36).map(([period,rows])=>({period,rows:[...rows.values()]}));
}
export function mergePlaylistRankHistory(...sources:unknown[]):PlaylistRankHistorySnapshot[] {
  return normalizePlaylistRankHistory(sources.flatMap(source=>Array.isArray(source)?source:[]));
}
function readPlaylistRankHistory():PlaylistRankHistorySnapshot[] {
  if(!canUseLocalStorage())return [];
  try {
    return normalizePlaylistRankHistory(JSON.parse(window.localStorage.getItem(PLAYLIST_RANK_HISTORY_KEY) || '[]'));
  } catch { return []; }
}
function writePlaylistRankHistoryLocal(history:PlaylistRankHistorySnapshot[]) {
  if(!canUseLocalStorage())return false;
  const next=JSON.stringify(normalizePlaylistRankHistory(history));
  try {
    if(window.localStorage.getItem(PLAYLIST_RANK_HISTORY_KEY)===next)return false;
    window.localStorage.setItem(PLAYLIST_RANK_HISTORY_KEY,next);
    window.dispatchEvent(new Event(PLAYLIST_RANK_HISTORY_EVENT));
    return true;
  } catch { return false; }
}
function writePlaylistRankHistory(history:PlaylistRankHistorySnapshot[]) {
  const changed=writePlaylistRankHistoryLocal(history);
  if(changed)pushPlaylistRankingSettings({history:readPlaylistRankHistory()});
}
function decoratePlaylistRankHistory(rows:PlaylistRankRow[], snapshot:PlaylistSnapshot|null, saveHistory:boolean):PlaylistRankRow[] {
  const period=playlistRankPeriod(snapshot);
  const history=readPlaylistRankHistory();
  const previous=new Map<string,{rank:number;period:string}>();
  for(let index=history.length-1;index>=0;index--) {
    const snapshot=history[index];
    if(snapshot.period===period)continue;
    for(const row of snapshot.rows) {
      if(!previous.has(row.id))previous.set(row.id,{rank:row.rank,period:snapshot.period});
    }
  }
  const decorated=rows.map(row=>{
    const point=previous.get(row.id);
    const change=point && point.rank!==row.rank ? point.rank-row.rank : undefined;
    return {...row,change,bestRank:point?.rank,comparison:change==null?undefined:point?.period};
  });
  if(saveHistory && rows.length) {
    const current={period,rows:rows.map(row=>({id:row.id,name:row.name,rank:row.rank}))};
    writePlaylistRankHistory([...history.filter(snapshot=>snapshot.period!==period),current]);
  }
  return decorated;
}
function playlistRankUserExcluded(playlist:Pick<Playlist,'id'|'name'>, excluded?:ReadonlySet<string>) {
  return !!excluded?.has(playlistRankExcludeKey(playlist));
}

function playlistRankExcluded(name:string) {
  const raw=String(name || '');
  
  return playlistKeywordExcluded(raw);
}

function playlistRankLevel(trackCount:number, avg:number,rawPlays=trackCount*avg) {
  if(trackCount<3||rawPlays<30)return 0;
  if(trackCount>=5 && avg>=50)return 1;
  if(trackCount>20 && avg>30)return 2;
  if(trackCount>10 && avg>=20)return 3;
  if(trackCount>5 && trackCount<=10 && avg>=10)return 4;
  if((trackCount>2 && trackCount<=5 && avg>10) || (trackCount>=10 && avg>=10 && avg<20))return 5;
  return 5;
}

function playlistRankLevelColor(level:number) {
  if(level===1)return '#fee4a8';
  if(level===2)return '#cde8b5';
  if(level===3)return '#93e3fd';
  if(level===4)return 'var(--meta-white)';
  if(level===5)return 'var(--meta-gray)';
  return 'var(--meta-gray)';
}

function playlistTrackRecencyFactor(lastPlayedMs:number,nowMs=Date.now()) {
  const formula=readPlaylistRankingFormula();
  if(!Number.isFinite(lastPlayedMs))return formula.recencyFactors[4];
  const days=Math.max(0,(nowMs-lastPlayedMs)/86400000);
  const [recent,active,aging,stale]=formula.recencyDays;
  const [recentFactor,activeFactor,agingFactor,staleFactor,oldFactor]=formula.recencyFactors;
  return days<recent?recentFactor:days<active?activeFactor:days<aging?agingFactor:days<stale?staleFactor:oldFactor;
}

function playlistRecencyScore(recency:number) {
  return Math.pow(Math.max(0,Math.min(1,recency)),readPlaylistRankingFormula().recencyExponent);
}

function playlistCoverageFactor(trackCount:number) {
  const {coverageTarget,coverageExponent}=readPlaylistRankingFormula();
  return Math.pow(Math.min(Math.max(trackCount,0),coverageTarget)/coverageTarget,coverageExponent);
}

const playlistNumbers=[0,1,2].map(maximumFractionDigits=>new Intl.NumberFormat('vi-VN',{maximumFractionDigits}));

function playlistWeightedScore(name:string,content:number,usage:number) {
  const weight=playlistContentWeight(name);
  return weight*content+(1-weight)*usage;
}
function playlistRankExplanation(r:any) {
  const formula=readPlaylistRankingFormula();
  const avg=fmtPlays(Math.round(r.avg*10)/10);
  const score=playlistNumbers[1].format(r.score);
  const coverage=playlistNumbers[0].format((r.coverage*100))+'%';
  const recency=playlistNumbers[0].format((r.recency*100))+'%';
  const recencyDetail=r.useRecency ? `Recency ${recency}, tính đều theo từng bài trong playlist; bài lâu chưa nghe kéo điểm xuống.` : 'All time không tính recency.';
  const coveragePower=playlistNumbers[2].format(formula.coverageExponent);
  const recencyPower=playlistNumbers[2].format(formula.recencyExponent);
  if(!r.useRecency&&Number.isFinite(r.legacyScore)&&Number.isFinite(r.usageScore)){
    const confidence=playlistNumbers[0].format((Math.max(0,Math.min(1,r.confidence||0))*100));
    const globalConfidence=playlistNumbers[0].format((Math.max(0,Math.min(1,r.globalConfidence||0))*100));
    const usageDepth=playlistNumbers[0].format((Math.max(0,Math.min(1,r.usageDepth||0))*100));
    const contentPercent=Math.round(100*playlistContentWeight(r.playlist.name));
    const usagePercent=100-contentPercent;
    return `Điểm ${contentPercent}/${usagePercent} ${score}: ${vn(r.usageSessions||0)} ngày nghe hợp lệ; mỗi session cần ít nhất 2 bài khác nhau và tổng thời lượng hơn 5 phút. Mỗi ngày gộp bài khác nhau từ các session hợp lệ và giữa các thiết bị, không đếm lặp bài. Dữ liệu cũ chỉ có số lượng được giữ bảo thủ, không cộng đoán. Usage tăng chậm theo số bài, tính trên thang tuyệt đối; 5 bài = 1 đơn vị, Hệ số từng ngày = 1 + 0,5 × min(chuỗi − 1, 6)/6 (1,0× ở ngày 1, tối đa 1,5× từ ngày thứ 7); ngắt ngày thì bắt đầu lại. Usage = tổng (đơn vị từng ngày × hệ số ngày đó × phần còn lại sau giảm), không tăng hồi tố hệ số ngày cũ, không chặn 100. Đơn vị của từng ngày giảm đều còn 50% sau 15 ngày và về 0 sau 30 ngày, rồi cộng các đơn vị còn lại để tính Usage; nghe mới không khôi phục điểm cũ. ${usagePercent}% Usage + ${contentPercent}% chất lượng nội dung. Content thô dùng tổng lượt hiệu dụng mỗi bài chia max(1, số playlist)^0,3 (bỏ tên chứa Collect), rồi nhân 30^0,25 và chia (số bài + 10)^0,75; hệ số giữ nguyên Content của playlist 20 bài. Content = 20 × ln(1 + Content thô / 10), thang tuyệt đối không chặn 100. Content ${playlistNumbers[1].format(Number(r.legacyScore))}, Usage ${playlistNumbers[1].format(Number(r.usageScore))}.`;
  }
  return `Level ${r.level} chỉ dùng để phân loại và kiểm tra đủ điều kiện, không nhân vào điểm. ${vn(r.plays)} lượt / ${vn(r.trackCount)} bài = ${avg}. Điểm = 30^0,25 × tổng lượt đóng góp S ÷ (số bài + 10)^0,75${r.useRecency?` × recency^${recencyPower}`:''} = ${score}. ${recencyDetail}`;
}

function playlistListeningExplanation(r:any) {
  const avg=fmtPlays(Math.round(r.avg*10)/10);
  const last=Number.isFinite(r.lastPlayedMs) ? elapsedAgeLabel(r.lastPlayedMs/1000) : 'chưa có lần nghe';
  const score=playlistNumbers[1].format(r.referenceScore)+'đ';
  const recency=playlistNumbers[0].format((r.recency*100))+'%';
  return `${vn(r.plays)} lượt / ${vn(r.trackCount)} bài hợp lệ = ${avg}. Điểm tham khảo ${score}; ${r.useRecency?`recency ${recency}`:'All time không tính recency'}; lần nghe gần nhất: ${last}.`;
}

function playlistStatMetadata(r:any, includeRanking:boolean):MetaItem[] {
  const listening=playlistListeningExplanation(r);
  const rank=includeRanking ? playlistRankExplanation(r) : listening;
  return [
    includeRanking && {title:'Level ranking',text:`L${r.level}`,detail:`Level ${r.level} chỉ dùng để phân loại và kiểm tra đủ điều kiện, không nhân vào điểm. ${rank}`,tone:'gray',color:playlistRankLevelColor(r.level)},
    {title:includeRanking?'Điểm ranking':'Điểm tham khảo',text:playlistNumbers[1].format((includeRanking?r.score:r.referenceScore))+'đ',detail:rank,tone:'gold'},
    r.useRecency && {title:includeRanking?'Recency ranking':'Recency tham khảo',text:'R'+playlistNumbers[0].format((r.recency*100))+'%',detail:`Recency tính đều theo từng bài trong playlist. ${rank}`,tone:'green'},
    {title:'Số bài',text:`${vn(r.trackCount)}♪`,detail:`${vn(r.trackCount)} bài hợp lệ trong playlist sau khi khớp với thư viện`,tone:'gray'},
    {title:'Play Average',text:fmtPlays(Math.round(r.avg*10)/10),detail:listening,tone:'gold'},
    {title:'Lần nghe cuối',text:Number.isFinite(r.lastPlayedMs)&&r.lastPlayedMs>0?'▷'+elapsedAgeLabel(r.lastPlayedMs/1000):'-',detail:'Lần phát từ chính playlist',tone:'gray',color:Number.isFinite(r.lastPlayedMs)&&r.lastPlayedMs>0?lastPlayedColor(r.lastPlayedMs/1000):undefined},
  ].filter(Boolean) as MetaItem[];
}

type PlaylistStatRow={playlist:Playlist;index:number;trackCount:number;playedTrackCount:number;plays:number;contentPlays:number;rawPlays:number;hours:number;rawHours:number;avg:number;level:number;score:number;referenceScore:number;legacyScore:number;usageScore:number;usageSessions:number;usageDepthSum:number;usageDepth:number;confidence:number;globalConfidence:number;lastPlayedMs:number;recency:number;coverage:number;useRecency:boolean;memberFingerprint:string};
type PlaylistStatsResult={key:string;rows:PlaylistStatRow[];folderTreeVersion?:number};
const PLAYLIST_DERIVED_CACHE_LIMIT=8;
const playlistStatsCache=new Map<string,PlaylistStatRow[]>();
const playlistRankBaseCache=new Map<string,PlaylistRankRow[]>();
const playlistMetaCache=new Map<string,PlaylistMetaRow[]>();
const playlistPeriodCache=new Map<string,PlaylistRankRow[]>();
let playlistStatsBuilds=0,playlistStatsHits=0;
function boundedPlaylistCacheSet<T>(cache:Map<string,T>,key:string,value:T) {
  cache.delete(key);cache.set(key,value);
  while(cache.size>PLAYLIST_DERIVED_CACHE_LIMIT)cache.delete(cache.keys().next().value!);
  return value;
}
function playlistContentHash(parts:Iterable<unknown>) {
  let a=2166136261>>>0,b=2246822519>>>0,count=0;
  for(const part of parts){
    const text=String(part??'');count++;
    for(let index=0;index<text.length;index++){
      const code=text.charCodeAt(index);
      a=Math.imul(a^code,16777619)>>>0;
      b=Math.imul(b^code,3266489917)>>>0;
    }
    a=Math.imul(a^31,16777619)>>>0;b=Math.imul(b^127,3266489917)>>>0;
  }
  return `${count.toString(36)}:${a.toString(36)}:${b.toString(36)}`;
}
export function playlistSnapshotRevision(snapshot:PlaylistSnapshot) {
  function* parts():Generator<unknown>{
    yield snapshot.exportedAt;yield snapshot.source;yield snapshot.localProjectionVersion;yield snapshot.folderTreeVersion;
    yield snapshot.playlists.length;yield Object.keys(snapshot.tracks).length;
    for(const playlist of snapshot.playlists){
      yield playlist.id;yield playlist.name;yield playlist.folder;yield playlist.path;
      yield playlist.favourite;yield playlist.favorite;yield playlist.items.length;
      yield JSON.stringify(playlist.usageActivity);yield JSON.stringify(playlist.usageTrackKeysByDay);yield JSON.stringify(playlist.usageTrackDays);yield JSON.stringify(playlist.usageDays);yield playlist.usageSessions;yield playlist.usageDepthSum;yield playlist.usageLastPlayedAt;
      for(const item of playlist.items)yield item;
    }
    for(const id of Object.keys(snapshot.tracks).sort()){
      const track=snapshot.tracks[id];yield id;yield track?.persistentId;yield track?.title;yield track?.artist;
      yield track?.album;yield track?.albumArtist;yield track?.duration;yield track?.lastPlayed;
      yield track?.missing;yield track?.inLibrary;
    }
  }
  return playlistContentHash(parts());
}
export function playlistLibraryRevision(library:any[]) {
  function* parts():Generator<unknown>{
    yield library.length;
    for(const row of library){
      yield row?.id;yield row?.trackID;yield row?.track_id;yield row?.libraryTrackId;
      yield row?.apple_pid;yield row?.persistentId;yield row?.persistentID;
      yield row?.title;yield row?.artist;yield row?.album_artist;yield row?.album;
      yield row?.plays;yield row?.allPlays;yield row?.rawPlays;yield row?.bonusPlays;yield row?.effectivePlays;
      yield row?.duration_s;yield row?.allHours;yield row?.rawDurationMs;yield row?.bonusDurationMs;yield row?.effectiveDurationMs;
      yield row?.last_played;yield row?.lastPlayed;yield row?.in_library;
    }
  }
  return playlistContentHash(parts());
}
type PlaylistInputRevision = {snapshot: string; library: string};
function playlistStatsKey(snapshot:PlaylistSnapshot,library:any[],revision?: PlaylistInputRevision) {
  if(IOS_APP||MAC_APP)return `scheduled:${playlistRankingEpoch()}:${playlistContentHash(snapshot.playlists.flatMap(p=>[p.id,p.name]))}:${Object.keys(snapshot.tracks).length}:${library.length}`;
  const formula=readPlaylistRankingFormula();
  const formulaKey=playlistContentHash([formula.coverageTarget,formula.coverageExponent,formula.recencyExponent,...formula.recencyDays,...formula.recencyFactors]);
  return [revision?.snapshot ?? playlistSnapshotRevision(snapshot),revision?.library ?? playlistLibraryRevision(library),formulaKey,Math.floor(Date.now()/60000)].join('|');
}
function playlistStatsResult(snapshot:PlaylistSnapshot|null, library:any[]|undefined, useRecency=true, revision?: PlaylistInputRevision):PlaylistStatsResult {
  if(!snapshot || !library?.length){
    // Hydration can temporarily remove a dependency; keep the last display.
    if(IOS_APP||MAC_APP){
      const warm=[...playlistStatsCache.entries()].slice(-1)[0];
      if(warm?.[1]?.length)return {key:warm[0],rows:warm[1],folderTreeVersion:snapshot?.folderTreeVersion};
      try{
        const saved=JSON.parse(largeCacheStorage.getItem('stats:playlist-derived-window:v2')||'null');
        if(saved?.base&&Array.isArray(saved.rows)&&saved.rows.length)return {key:saved.base+'|'+(useRecency?'1':'0'),rows:saved.rows,folderTreeVersion:snapshot?.folderTreeVersion};
      }catch{}
    }
    return {key:'empty',rows:[]};
  }
  const base=playlistStatsKey(snapshot,library,revision);
  const key=base+(useRecency?'|1':'|0');
  let cached=playlistStatsCache.get(key);
  if(!cached&&(IOS_APP||MAC_APP))try{
    const saved=JSON.parse(largeCacheStorage.getItem('stats:playlist-derived-window:v2')||'null');
    if(saved?.base===base&&Array.isArray(saved.rows)&&saved.rows.length){
      cached=saved.rows.map((row:PlaylistStatRow)=>{
        const referenceScore=playlistRawContentScore(row.contentPlays,row.trackCount)*(useRecency?playlistRecencyScore(row.recency):1);
        return {...row,useRecency,referenceScore,legacyScore:referenceScore,score:row.level?referenceScore:0};
      });
      playlistStatsCache.set(key,cached!);
    }
  }catch{}
  if(cached){playlistStatsHits++;return {key,rows:cached,folderTreeVersion:snapshot.folderTreeVersion};}
  const alternate=playlistStatsCache.get(base+(useRecency?'|0':'|1'));
  if(alternate){
    playlistStatsHits++;
    const rows=alternate.map(row=>{
      const referenceScore=playlistRawContentScore(row.contentPlays,row.trackCount)*(useRecency?playlistRecencyScore(row.recency):1);
      return {...row,useRecency,referenceScore,legacyScore:referenceScore,score:row.level?referenceScore:0};
    });
    return {key,rows:boundedPlaylistCacheSet(playlistStatsCache,key,rows),folderTreeVersion:snapshot.folderTreeVersion};
  }
  playlistStatsBuilds++;
  const findTrack=playlistLibraryIndex(library);
  const trackEntries=Object.entries(snapshot.tracks);
  const inclusionCounts=playlistInclusionCounts(snapshot,trackEntries.map(([,track])=>track),['spl','collect'],['test'],['n_','m_']);
  const countById=new Map(trackEntries.map(([id],index)=>[id,inclusionCounts[index]]));
  // Each library song may appear in many playlists. Resolve its stats once per projection.
  const now=Date.now();
  const resolveMember=(id:string)=>{
    const track=snapshot.tracks[id];
    if(!track)return null;
    const owned=findTrack(track);
    if(!owned)return null;
    const memberKey=persistentIdKey(owned.apple_pid||owned.persistentId||track.persistentId)
      ||[track.title,track.artist||track.albumArtist,canonicalAlbum(track.albumArtist||track.artist,track.album)].map(textKey).join('\u001f');
    if(!memberKey)return null;
    const raw=Number(owned.rawPlays ?? owned.plays ?? owned.allPlays ?? 0) || 0;
    const explicitEffective=Number(owned.effectivePlays);
    const explicitEffectiveMilli=Number(owned.effectiveMilliPlays);
    const p=owned.effectivePlays!=null&&Number.isFinite(explicitEffective)?explicitEffective:owned.effectiveMilliPlays!=null&&Number.isFinite(explicitEffectiveMilli)?explicitEffectiveMilli/1000:raw;
    const duration=Number(owned.duration_s ?? track.duration ?? 0) || 0;
    const effectiveDurationMs=Number(owned.effectiveDurationMs);
    const rawDurationMs=Number(owned.rawDurationMs);
    const played=playlistLastPlayedSeconds(owned.last_played ?? owned.lastPlayed ?? track.lastPlayed)*1000;
    return {memberKey,plays:p,contentPlays:p/Math.pow(Math.max(1,countById.get(id)||0),0.3),rawPlays:raw,played,recency:playlistTrackRecencyFactor(played,now),
      seconds:owned.effectiveDurationMs!=null&&Number.isFinite(effectiveDurationMs)?effectiveDurationMs/1000:p*duration,
      rawSeconds:owned.rawDurationMs!=null&&Number.isFinite(rawDurationMs)?rawDurationMs/1000:raw*duration};
  };
  const members=new Map<string,ReturnType<typeof resolveMember>>();
  const rows:PlaylistStatRow[]=snapshot.playlists.map((playlist,index)=>{
    let trackCount=0, playedTrackCount=0, plays=0, contentPlays=0, rawPlays=0, seconds=0, rawSeconds=0, lastPlayedMs=NaN, recencyTotal=0, recencyWeight=0;
    const seen=new Set<string>(),memberKeys:string[]=[];
    for(const id of playlist.items){
      let member=members.get(id);
      if(member===undefined){
        member=resolveMember(id);
        members.set(id,member);
      }
      if(!member||seen.has(member.memberKey))continue;
      seen.add(member.memberKey);
      memberKeys.push(member.memberKey);
      trackCount++;
      if(member.rawPlays>0)playedTrackCount++;
      plays+=member.plays;
      contentPlays+=member.contentPlays;
      rawPlays+=member.rawPlays;
      seconds+=member.seconds;
      rawSeconds+=member.rawSeconds;
      recencyTotal+=member.recency;
      recencyWeight++;
    }
    const avg=trackCount ? plays/trackCount : 0;
    const level=playlistRankLevel(trackCount,avg,rawPlays);
    const recency=recencyWeight ? recencyTotal/recencyWeight : 0.65;
    const coverage=playlistCoverageFactor(trackCount);
    const referenceScore=playlistRawContentScore(contentPlays,trackCount)*(useRecency?playlistRecencyScore(recency):1);
    const score=level ? referenceScore : 0;
    const usageDays=qualifiedUsageDays(playlist.usageDays);
    const usageSessions=Object.keys(dailyUsageCounts(qualifiedUsageTrackDays(playlist.usageTrackDays),playlist.usageTrackKeysByDay)).length;
    const usageDepthSum=Object.values(usageDays).reduce((a,b)=>a+b,0);
    const usageDepth=usageSessions?Math.min(1,usageDepthSum/usageSessions):0;
    lastPlayedMs=sharedPlaylistLastPlayed(playlist)||NaN;
    return {playlist,index,trackCount,playedTrackCount,plays,contentPlays,rawPlays,hours:seconds/3600,rawHours:rawSeconds/3600,avg,level,score,referenceScore,
      legacyScore:referenceScore,usageScore:0,usageSessions,usageDepthSum,usageDepth,confidence:1,globalConfidence:0,lastPlayedMs,recency,coverage,useRecency,
      memberFingerprint:playlistContentHash(memberKeys.sort())};
  });
  if((IOS_APP||MAC_APP)&&rows.length)try{largeCacheStorage.setItem('stats:playlist-derived-window:v2',JSON.stringify({base,rows}));}catch{}
  return {key,rows:boundedPlaylistCacheSet(playlistStatsCache,key,rows),folderTreeVersion:snapshot.folderTreeVersion};
}
export function playlistDerivedCacheDiagnostics() {
  return {statsBuilds:playlistStatsBuilds,statsHits:playlistStatsHits,statsEntries:playlistStatsCache.size,
    rankEntries:playlistRankBaseCache.size,metaEntries:playlistMetaCache.size,periodEntries:playlistPeriodCache.size};
}

export function buildPlaylistMetaRows(snapshot:PlaylistSnapshot|null, library:any[]|undefined, revision?: PlaylistInputRevision):PlaylistMetaRow[] {
  const stats=playlistStatsResult(snapshot,library,true,revision);
  const cached=playlistMetaCache.get(stats.key);if(cached)return cached;
  const rows=stats.rows.filter((r:any)=>r.trackCount>0).map((r:any)=>({
    id:r.playlist.id,
    contentContribution:playlistAbsoluteContentScore(playlistRawContentScore(r.contentPlays,r.trackCount))*playlistContentWeight(r.playlist.name),
    usageContribution:(r.usageSessions>0?playlistUsagePoints(r.playlist.usageTrackDays,r.playlist.usageActivity,undefined,r.playlist.usageTrackKeysByDay).score:0)*(1-playlistContentWeight(r.playlist.name)),
    explanation:playlistListeningExplanation(r),
    metadata:playlistStatMetadata(r,false),
    avg:r.avg,
    referenceScore:r.referenceScore,
    recency:r.recency,
    trackCount:r.trackCount,
    rawPlays:r.rawPlays,
    effectivePlays:r.plays,
    rawHours:r.rawHours,
    effectiveHours:r.hours,
    lastPlayedMs:r.lastPlayedMs,
  }));
  return boundedPlaylistCacheSet(playlistMetaCache,stats.key,rows);
}

function playlistExcludesRevision(excluded?:ReadonlySet<string>) { return playlistContentHash([...(excluded||[])].sort()); }
function playlistKeywordsRevision() { return playlistContentHash(readPlaylistKeywordRules().flatMap(rule=>[rule.keyword,rule.enabled,rule.match])); }
function playlistRankRowFromStats(r:PlaylistStatRow,rank:number):PlaylistRankRow {
  return {
    id:r.playlist.id,name:r.playlist.name,rank,allTimeRank:rank,
    ...(!r.useRecency?{contentContribution:r.legacyScore*playlistContentWeight(r.playlist.name),usageContribution:r.usageScore*(1-playlistContentWeight(r.playlist.name)),usageScore:r.usageScore,usageSessions:r.usageSessions}:{}),
    v:fmtPlays(Math.round(r.avg*10)/10),avg:r.avg,score:r.score,referenceScore:r.referenceScore,
    recency:r.recency,trackCount:r.trackCount,rawPlays:r.rawPlays,effectivePlays:r.plays,
    rawHours:r.rawHours,effectiveHours:r.hours,lastPlayedMs:r.lastPlayedMs,hue:r.index*137.508%360,
    explanation:playlistRankExplanation(r),metadata:playlistStatMetadata(r,true),
  };
}
function playlistProjectionPayload(stats:PlaylistStatsResult) {
  const rows=stats.rows.filter(row=>row.trackCount>0).map(row=>({
    ...(MAC_APP&&stats.folderTreeVersion===1?{folder:row.playlist.folder}:{}),
    localId:String(row.playlist.id),name:row.playlist.name,nameKey:foldedPlaylistText(row.playlist.name),
    memberFingerprint:row.memberFingerprint,trackCount:row.trackCount,rawPlays:row.rawPlays,effectivePlays:row.plays,contentPlays:row.contentPlays,
    rawHours:row.rawHours,effectiveHours:row.hours,usageActivity:qualifiedUsageActivity(row.playlist.usageActivity),usageTrackKeysByDay:qualifiedUsageTrackKeys(row.playlist.usageTrackKeysByDay),usageTrackDays:qualifiedUsageTrackDays(row.playlist.usageTrackDays),usageDays:qualifiedUsageDays(row.playlist.usageDays),usageSessions:row.usageSessions,usageDepthSum:row.usageDepthSum,
    usageLastPlayedAt:Number(row.playlist.usageLastPlayedAt)||0,
  }));
  const revision=playlistContentHash(rows.flatMap(row=>[row.localId,row.nameKey,row.folder,row.memberFingerprint,row.trackCount,row.rawPlays,row.effectivePlays,row.contentPlays,row.rawHours,row.effectiveHours,JSON.stringify(row.usageActivity),JSON.stringify(row.usageTrackKeysByDay),JSON.stringify(row.usageTrackDays),JSON.stringify(row.usageDays),row.usageSessions,row.usageDepthSum,row.usageLastPlayedAt]));
  return {deviceId:playlistPreferenceDeviceId(),platform:(MAC_APP?'mac':'ios') as 'mac'|'ios',revision,submittedAt:Date.now(),rows};
}
function playlistUnnumberedName(name:string){return foldedPlaylistText(name.replace(/^\s*\d+(?:[.]\d+)*[.\s_-]+/,''));}
function globalPlaylistRankRows(stats:PlaylistStatsResult,excluded?:ReadonlySet<string>):PlaylistRankRow[]|null {
  const remote=canonicalPlaylistRanks?.rows;
  if(!remote?.length)return null;
  const deviceId=playlistPreferenceDeviceId();
  const byAlias=new Map<string,CanonicalPlaylistRankRow>();
  const byName=new Map<string,CanonicalPlaylistRankRow|null>();
  const byUnnumberedName=new Map<string,CanonicalPlaylistRankRow|null>();
  const localNameCounts=new Map<string,number>();
  for(const local of stats.rows){const k=playlistUnnumberedName(local.playlist.name);localNameCounts.set(k,(localNameCounts.get(k)||0)+1);}
  // Re-evaluate cached server evidence too, so offline ranks do not freeze Usage.
  const current=remote.every(row=>row.usageTrackDays!==undefined&&Array.isArray(row.usageActivity))
    ? remote.map(row=>{
      const usageScore=playlistUsagePoints(row.usageTrackDays,row.usageActivity,undefined,row.usageTrackKeysByDay).score;
      const legacyScore=playlistAbsoluteContentScore(playlistRawContentScore(row.contentPlays??row.effectivePlays,row.trackCount));
      return {...row,legacyScore,usageScore,score:playlistWeightedScore(row.name,legacyScore,usageScore)};
    }).sort((a,b)=>b.score-a.score||b.effectiveHours-a.effectiveHours||b.avg-a.avg||a.key.localeCompare(b.key,'vi'))
      .map((row,index)=>({...row,rank:index+1}))
    : remote;
  for(const row of current){
    for(const alias of row.aliases||[])if(alias.deviceId===deviceId)byAlias.set(normalizedPlaylistId(alias.localId),row);
    const current=byName.get(row.nameKey);byName.set(row.nameKey,current===undefined?row:null);
    const k=playlistUnnumberedName(row.name);byUnnumberedName.set(k,byUnnumberedName.has(k)?null:row);
  }
  return stats.rows.flatMap(local=>{
    if(playlistRankExcluded(local.playlist.name)||playlistRankUserExcluded(local.playlist,excluded))return [];
    const shortName=playlistUnnumberedName(local.playlist.name);
    const global=byAlias.get(normalizedPlaylistId(local.playlist.id))||byName.get(foldedPlaylistText(local.playlist.name))
      ||(localNameCounts.get(shortName)===1?byUnnumberedName.get(shortName):null);
    if(!global)return [];
    const legacyScore=Number.isFinite(global.legacyScore)?global.legacyScore:global.score;
    const usageScore=Number.isFinite(global.usageScore)?global.usageScore:0;
    const usageSessions=Math.max(0,Number(global.usageSessions)||0);
    const usageDepthSum=Math.max(0,Number(global.usageDepthSum)||0);
    const usageDepth=usageSessions?Math.min(1,Number(global.usageDepth)||usageDepthSum/usageSessions):0;
    const usageLastPlayedSeconds=playlistLastPlayedSeconds(global.usageLastPlayedAt);
    const confidence=Math.min(1,Number(global.confidence)||1);
    const globalConfidence=Math.min(1,Number(global.globalConfidence)||0);
    const merged:PlaylistStatRow={...local,trackCount:global.trackCount,plays:global.effectivePlays,rawPlays:global.rawPlays,
      hours:global.effectiveHours,rawHours:global.rawHours,avg:global.avg,level:global.level,coverage:global.coverage,
      score:global.score,contentPlays:global.contentPlays??global.effectivePlays,referenceScore:legacyScore,legacyScore,usageScore,
      usageSessions,usageDepthSum,usageDepth,confidence,globalConfidence,
      lastPlayedMs:Number.isFinite(usageLastPlayedSeconds)&&usageLastPlayedSeconds>0?usageLastPlayedSeconds*1000:local.lastPlayedMs,
      useRecency:false,memberFingerprint:global.memberFingerprint};
    return [playlistRankRowFromStats(merged,global.rank)];
  }).sort((a,b)=>a.rank-b.rank||foldedPlaylistText(a.name).localeCompare(foldedPlaylistText(b.name),'vi')||normalizedPlaylistId(a.id).localeCompare(normalizedPlaylistId(b.id),'en'));
}
function hybridPlaylistStats(rows:PlaylistStatRow[]) {
  const legacyScores=rows.map(row=>playlistAbsoluteContentScore(row.referenceScore));
  const usageScores=rows.map(row=>playlistUsagePoints(row.playlist.usageTrackDays,row.playlist.usageActivity,undefined,row.playlist.usageTrackKeysByDay).score);
  const globalConfidence=1;
  return rows.map((row,index)=>{
    const confidence=1,legacyScore=legacyScores[index],usageScore=row.usageSessions>0?usageScores[index]:0;
    const usageEvidence=usageScore*confidence;
    return {...row,legacyScore,usageScore,confidence,globalConfidence,
      score:playlistWeightedScore(row.playlist.name,legacyScore,usageEvidence)};
  });
}
function playlistRankBaseRows(stats:PlaylistStatsResult,excluded?:ReadonlySet<string>) {
  const globalRevision=playlistContentHash((canonicalPlaylistRanks?.rows||[]).flatMap(row=>[row.key,row.rank,row.score]));
  const key=stats.key+'|'+playlistExcludesRevision(excluded)+'|'+playlistKeywordsRevision()+'|'+globalRevision+'|'+Math.floor(Date.now()/60000);
  const cached=playlistRankBaseCache.get(key);if(cached)return cached;
  schedulePlaylistRankProjection(playlistProjectionPayload(stats));
  const global=globalPlaylistRankRows(stats,excluded);
  if(global)return boundedPlaylistCacheSet(playlistRankBaseCache,key,global);
  // Native Server builds must never silently renumber playlists from their
  // device-only Apple Music roster while the shared canonical projection is
  // still loading. Mac/iPhone rosters legitimately differ, so that fallback is
  // useful only for standalone preview/local-data modes.
  if(DATA_SOURCE==='Server'&&((IOS_APP&&!BROWSER_PREVIEW)||MAC_APP))return boundedPlaylistCacheSet(playlistRankBaseCache,key,[]);
  const rows=hybridPlaylistStats(stats.rows.filter((r:any)=>r.level && !playlistRankExcluded(r.playlist.name) && !playlistRankUserExcluded(r.playlist,excluded)))
    .sort((a:any,b:any)=>b.score-a.score || b.hours-a.hours || b.avg-a.avg
      ||foldedPlaylistText(a.playlist.name).localeCompare(foldedPlaylistText(b.playlist.name),'vi')
      ||normalizedPlaylistId(a.playlist.id).localeCompare(normalizedPlaylistId(b.playlist.id),'en'));
  const ranked=rows.map((r:any,k:number)=>playlistRankRowFromStats(r,k+1));
  return boundedPlaylistCacheSet(playlistRankBaseCache,key,ranked);
}
export function buildAllTimePlaylistRankRows(snapshot:PlaylistSnapshot|null, library:any[]|undefined, limit=20, excluded?:ReadonlySet<string>, revision?: PlaylistInputRevision):PlaylistRankRow[] {
  const stats=playlistStatsResult(snapshot,library,false,revision);
  const eligible=stats.rows.filter(r=>r.level>0 && !playlistRankExcluded(r.playlist.name) && !playlistRankUserExcluded(r.playlist,excluded));
  const scored=eligible.map(r=>{
    const contentAbs=playlistAbsoluteContentScore(r.referenceScore);
    const contentPts=60*Math.min(1,contentAbs/75);
    const hoursPts=20*Math.min(1,Math.log1p(Math.max(0,r.hours))/Math.log1p(100));
    const trackCov=r.trackCount>0?Math.min(1,(r.playedTrackCount||0)/r.trackCount):0;
    const coveragePts=10*Math.sqrt(trackCov);
    const allTimeDays=Math.max(0,r.usageSessions||0);
    const usagePts=10*Math.min(1,Math.log1p(allTimeDays)/Math.log1p(30));
    const score=contentPts+hoursPts+coveragePts+usagePts;
    const detail=`Điểm All time ${playlistNumbers[1].format(score)}/100 (không giảm sau 30 ngày, công bằng mọi tên playlist): Nội dung ${playlistNumbers[1].format(contentPts)}/60 (Content ${playlistNumbers[1].format(contentAbs)}, chia sẻ c^0,3) + Giờ nghe ${playlistNumbers[1].format(hoursPts)}/20 (${playlistNumbers[1].format(r.hours)}h) + Độ phủ ${playlistNumbers[1].format(coveragePts)}/10 (${r.playedTrackCount}/${r.trackCount} bài đã nghe) + Sử dụng tích lũy ${playlistNumbers[1].format(usagePts)}/10 (${allTimeDays} ngày nghe hợp lệ, không hết hạn sau 30 ngày).`;
    return {r,score,contentPts,hoursPts,coveragePts,usagePts,detail};
  }).sort((a,b)=>b.score-a.score || b.r.hours-a.r.hours || b.r.avg-a.r.avg
    || foldedPlaylistText(a.r.playlist.name).localeCompare(foldedPlaylistText(b.r.playlist.name),'vi')
    || normalizedPlaylistId(a.r.playlist.id).localeCompare(normalizedPlaylistId(b.r.playlist.id),'en'));
  return scored.slice(0,limit).map((item,index)=>{
    const r=item.r;
    const rank=index+1;
    const lastPlayedMs=sharedPlaylistLastPlayed(r.playlist)||NaN;
    const meta:MetaItem[]=[
      {title:'Level ranking',text:`L${r.level}`,detail:`Level ${r.level} · ${item.detail}`,tone:'gray',color:playlistRankLevelColor(r.level)},
      {title:'Điểm All time',text:`${playlistNumbers[1].format(item.score)}đ`,detail:item.detail,tone:'gold'},
      {title:'Số bài',text:`${vn(r.trackCount)}♪`,detail:`${vn(r.playedTrackCount)}/${vn(r.trackCount)} bài đã nghe trong playlist`,tone:'gray'},
      {title:'Play Average',text:fmtPlays(Math.round(r.avg*10)/10),detail:playlistListeningExplanation(r),tone:'gold'},
      {title:'Lần nghe cuối',text:Number.isFinite(lastPlayedMs)&&lastPlayedMs>0?'▷'+elapsedAgeLabel(lastPlayedMs/1000):'-',detail:'Lần phát từ chính playlist',tone:'gray',color:Number.isFinite(lastPlayedMs)&&lastPlayedMs>0?lastPlayedColor(lastPlayedMs/1000):undefined},
    ];
    return {
      id:r.playlist.id,name:r.playlist.name,rank,allTimeRank:rank,
      contentContribution:item.contentPts,usageContribution:item.usagePts,
      usageScore:item.usagePts,usageSessions:r.usageSessions,
      v:fmtPlays(Math.round(r.avg*10)/10),avg:r.avg,score:item.score,referenceScore:r.referenceScore,
      recency:r.recency,trackCount:r.trackCount,rawPlays:r.rawPlays,effectivePlays:r.plays,
      rawHours:r.rawHours,effectiveHours:r.hours,lastPlayedMs,hue:r.index*137.508%360,
      explanation:item.detail,metadata:meta,
    };
  });
}

export function buildPlaylistRankRows(snapshot:PlaylistSnapshot|null, library:any[]|undefined, limit=10, excluded?:ReadonlySet<string>, saveHistory=false, revision?: PlaylistInputRevision):PlaylistRankRow[] {
  const ranked=playlistRankBaseRows(playlistStatsResult(snapshot,library,false,revision),excluded);
  const allTimeRankById=new Map(
    buildAllTimePlaylistRankRows(snapshot,library,snapshot?.playlists.length || 1000,excluded,revision)
      .map(r=>[r.id,r.rank]),
  );
  // Persist one complete ranking, independent of each screen's display limit.
  return decoratePlaylistRankHistory(ranked,snapshot,saveHistory).slice(0,limit).map(row=>{
    const allTimeRank=allTimeRankById.get(row.id);
    const withAllTimeRank={
      ...row,
      allTimeRank,
      ...(allTimeRank!==row.allTimeRank ? {change:undefined,bestRank:undefined,comparison:undefined} : {}),
    };
    const playlist=snapshot?.playlists.find(p=>p.id===row.id);
    if(!playlist)return withAllTimeRank;
    const lastPlayedMs=sharedPlaylistLastPlayed(playlist);
    if(!lastPlayedMs)return {...withAllTimeRank,lastPlayedMs:NaN,metadata:[...withAllTimeRank.metadata.filter(item=>item.title!=='Lần nghe cuối'),{title:'Lần nghe cuối',text:'-',tone:'gray' as const}]};
    return {...withAllTimeRank,lastPlayedMs,metadata:withAllTimeRank.metadata.map(item=>item.title==='Lần nghe cuối'?{...item,text:'▷'+elapsedAgeLabel(lastPlayedMs/1000),color:lastPlayedColor(lastPlayedMs/1000)}:item)};
  });
}

export function buildPlaylistPeriodRows(snapshot:PlaylistSnapshot|null, library:any[]|undefined, periodRows:any[]|undefined, limit=10, excluded?:ReadonlySet<string>, saveHistory=false):PlaylistRankRow[] {
  if(!snapshot || !library?.length || !periodRows?.length)return [];
  const allTimeStats=playlistStatsResult(snapshot,library);
  const rankStats=playlistStatsResult(snapshot,library,false);
  const periodRevision=playlistContentHash(periodRows.flatMap(row=>[
    row?.track_id,row?.plays,row?.rawPlays,row?.bonusPlays,row?.effectivePlays,
    row?.duration_s,row?.rawDurationMs,row?.bonusDurationMs,row?.effectiveDurationMs,
  ]));
  const historyRevision=canUseLocalStorage()?playlistContentHash([window.localStorage.getItem(PLAYLIST_RANK_HISTORY_KEY)||'']):'';
  const cacheKey=[allTimeStats.key,rankStats.key,periodRevision,playlistExcludesRevision(excluded),playlistKeywordsRevision(),limit,historyRevision].join('|');
  if(!saveHistory){const cached=playlistPeriodCache.get(cacheKey);if(cached)return cached;}
  const findTrack=playlistLibraryIndex(library);
  const allTimeById=new Map(allTimeStats.rows.map((row:any)=>[row.playlist.id,row]));
  const allTimeRanks=new Map(decoratePlaylistRankHistory(playlistRankBaseRows(rankStats,excluded),snapshot,saveHistory).map(row=>[row.id,row]));
  const periodById=new Map(periodRows.map(row=>[String(row.track_id || ''),row]));
  const rows=snapshot.playlists.flatMap((playlist,index)=>{
    if(playlistRankExcluded(playlist.name) || playlistRankUserExcluded(playlist,excluded))return [];
    let plays=0,rawPlays=0,hours=0,rawHours=0,trackCount=0;
    const seen=new Set<string>();
    for(const item of playlist.items){
      const track=snapshot.tracks[item];
      if(!track)continue;
      const owned=findTrack(track);
      if(!owned)continue;
      const memberKey=persistentIdKey(owned.apple_pid||owned.persistentId||track.persistentId)
        ||[track.title,track.artist||track.albumArtist,canonicalAlbum(track.albumArtist||track.artist,track.album)].map(key).join('\u001f');
      if(!memberKey||seen.has(memberKey))continue;
      seen.add(memberKey);
      const id=String(owned?.libraryTrackId || owned?.id || '');
      const period=periodById.get(id);
      const rawCount=Number(period?.rawPlays ?? period?.plays) || 0;
      const explicitEffective=Number(period?.effectivePlays);
      const explicitEffectiveMilli=Number(period?.effectiveMilliPlays);
      const count=period?.effectivePlays!=null&&Number.isFinite(explicitEffective)?explicitEffective:period?.effectiveMilliPlays!=null&&Number.isFinite(explicitEffectiveMilli)?explicitEffectiveMilli/1000:rawCount;
      if(count<=0)continue;
      const duration=Number(period?.duration_s || owned?.duration_s || track.duration || 0) || 0;
      const effectiveDurationMs=Number(period?.effectiveDurationMs);
      const rawDurationMs=Number(period?.rawDurationMs);
      plays+=count;
      rawPlays+=rawCount;
      hours+=(period?.effectiveDurationMs!=null&&Number.isFinite(effectiveDurationMs)?effectiveDurationMs/1000:count*duration)/3600;
      rawHours+=(period?.rawDurationMs!=null&&Number.isFinite(rawDurationMs)?rawDurationMs/1000:rawCount*duration)/3600;
      trackCount++;
    }
    if(!plays)return [];
    return [{playlist,index,plays,rawPlays,hours,rawHours,trackCount}];
  }).sort((a,b)=>b.plays-a.plays || b.hours-a.hours || b.trackCount-a.trackCount || a.index-b.index).slice(0,limit);
  const result:PlaylistRankRow[]=rows.map((row,rank)=>{
    const explanation=`${vn(row.plays)} lượt · ${fmtH(row.hours)} · ${vn(row.trackCount)} bài đã nghe trong 15 ngày gần đây.`;
    const allTime=allTimeById.get(row.playlist.id);
    const allTimeRank=allTimeRanks.get(row.playlist.id);
    return {
      id:row.playlist.id,
      name:row.playlist.name,
      rank:rank+1,
      allTimeRank:allTimeRank?.rank,
      change:allTimeRank?.change,
      bestRank:allTimeRank?.bestRank,
      comparison:allTimeRank?.comparison,
      v:fmtPlays(row.plays),
      avg:row.trackCount?row.plays/row.trackCount:0,
      score:row.plays,
      referenceScore:row.plays,
      recency:1,
      trackCount:row.trackCount,
      rawPlays:row.rawPlays,
      effectivePlays:row.plays,
      rawHours:row.rawHours,
      effectiveHours:row.hours,
      lastPlayedMs:NaN,
      hue:row.index*137.508%360,
      explanation,
      metadata:allTime ? playlistStatMetadata(allTime,true) : [
        {title:'Lượt nghe 15 ngày',text:fmtPlays(row.plays),detail:explanation,tone:'gold'},
        {title:'Thời gian nghe 15 ngày',text:fmtH(row.hours),detail:explanation,tone:'gray'},
        {title:'Bài đã nghe 15 ngày',text:`${vn(row.trackCount)}♪`,detail:explanation,tone:'gray'},
      ],
    };
  });
  return saveHistory?result:boundedPlaylistCacheSet(playlistPeriodCache,cacheKey,result);
}

export const PLAYLIST_SORTS = ['Thứ tự gốc', 'Tên bài', 'Nghệ sĩ', 'Album', 'Năm mới nhất', 'Dài nhất'] as const;
export type PlaylistSort = typeof PLAYLIST_SORTS[number];
export function sortPlaylistRows<T extends {index:number;track:PlaylistTrack}>(rows:T[],sort:PlaylistSort):T[] {
  const text=(a?:string,b?:string)=>(a || '').localeCompare(b || '', 'vi', {numeric:true,sensitivity:'base'});
  return [...rows].sort((a,b)=>{
    const x=a.track,y=b.track;
    const delta=sort==='Tên bài'?text(x.title,y.title):sort==='Nghệ sĩ'?text(x.artist,y.artist):sort==='Album'?text(x.album,y.album):sort==='Năm mới nhất'?(y.year||0)-(x.year||0):sort==='Dài nhất'?(y.duration||0)-(x.duration||0):0;
    return delta || a.index-b.index;
  });
}


let playlistActivitySync:Promise<void>|undefined;
/** Activity has its own refresh path; never apply rank rows or clear score caches here. */
export function syncPlaylistActivity(){
  if(DATA_SOURCE!=='Server')return Promise.resolve();
  return playlistActivitySync ||= (async()=>{
    const local=IOS_APP||MAC_APP?await loadPlaylistActivityInNativeApp().catch(()=>null):null;
    const publish=!!local?.rows?.length&&CAN_WRITE;
    const response=await fetch(API_BASE+'/settings/playlist-ranking/projection?activity=1',{
      method:publish?'POST':'GET',headers:{Authorization:'Bearer '+API_TOKEN,...(publish?{'content-type':'application/json'}:{})},
      ...(publish?{body:JSON.stringify({action:'activity',deviceId:playlistPreferenceDeviceId(),platform:MAC_APP?'mac':'ios',rows:local!.rows})}:{}),
      signal:AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if(!response.ok)throw new Error('playlist activity '+response.status);
    applyPlaylistActivity(await response.json());
  })().catch(()=>{}).finally(()=>{playlistActivitySync=undefined;});
}
export function applyPlaylistActivity(value:any){
  if(!Array.isArray(value?.playlistActivity))return;
  const current=canonicalPlaylistRanks||{rows:[]};
  if(JSON.stringify(current.playlistActivity)===JSON.stringify(value.playlistActivity)&&JSON.stringify(current.albumActivity)===JSON.stringify(value.albumActivity))return;
  canonicalPlaylistRanks={...current,playlistActivity:value.playlistActivity,albumActivity:value.albumActivity??current.albumActivity};
  try{largeCacheStorage.setItem(PLAYLIST_CANONICAL_RANKS_KEY,JSON.stringify(canonicalPlaylistRanks));window.dispatchEvent(new Event(PLAYLIST_RANK_HISTORY_EVENT));}catch{}
}

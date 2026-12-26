import { canonicalAlbum } from './album-groups';
import exportMetadata from '@/data/export-metadata.json';
import dislikedTracks from '@/data/disliked-tracks.json';

type SongIdentity = {title?:string; album?:string; originalAlbum?:string};

export type HiddenSongRule = {id?:string; artist?:string; title?:string; album?:string};

const HIDDEN_SONGS_STORAGE_KEY='music-stats:hidden-songs:v1';
const RESTORED_SONGS_STORAGE_KEY='music-stats:restored-songs:v1';
const hiddenSongListeners=new Set<()=>void>();

const foldSongValue=(value:unknown)=>String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').trim();
const songId=(song:any)=>String(song?.tid ?? song?.track_id ?? song?.id ?? '').trim();
const exportedDislikedRows=Object.entries(exportMetadata.items || {}).filter(([,value]:[string,any])=>value?.disliked===true);
const currentDislikedRows=(dislikedTracks.items || []).map((row:any)=>[`${row.artist}\u001f${row.album}\u001f${row.title}`,row] as [string,any]);
const knownDislikedRows=[...exportedDislikedRows,...currentDislikedRows];
const exportedDislikedPersistentIds=new Set(knownDislikedRows.map(([,value]:[string,any])=>persistentIdKey(value?.persistentId)).filter(Boolean));
const exportedDislikedIdentities=new Set(knownDislikedRows.map(([key])=>key.split('\u001f').map(foldSongValue).join('\u001f')));
const exportedDislikedTitleArtists=new Map<string,number>();
for(const [key] of knownDislikedRows){
  const [artist,,title]=key.split('\u001f').map(foldSongValue),identity=`${artist}\u001f${title}`;
  exportedDislikedTitleArtists.set(identity,(exportedDislikedTitleArtists.get(identity)||0)+1);
}

const hasExportedDislike=(song:any):boolean=>{
  const pid=persistentIdKey(song?.applePid || song?.apple_pid || song?.persistentId || song?.persistentID);
  if(pid&&exportedDislikedPersistentIds.has(pid))return true;
  const artist=foldSongValue(song?.artist || song?.albumArtist || song?.album_artist);
  const title=foldSongValue(song?.title || song?.track_title);
  const album=foldSongValue(song?.originalAlbum || song?.album);
  if(artist&&title&&album&&exportedDislikedIdentities.has(`${artist}\u001f${album}\u001f${title}`))return true;
  return !!artist&&!!title&&exportedDislikedTitleArtists.get(`${artist}\u001f${title}`)===1;
};

export function getHiddenSongRules():HiddenSongRule[]{
  try {
    const raw=typeof window!=='undefined'?window.localStorage.getItem(HIDDEN_SONGS_STORAGE_KEY):null;
    const parsed=raw?JSON.parse(raw):[];
    return Array.isArray(parsed)?parsed.filter(rule=>rule&&typeof rule==='object'):[];
  } catch { return []; }
}

function getSongRules(key:string):HiddenSongRule[]{
  try {
    const raw=typeof window!=='undefined'?window.localStorage.getItem(key):null;
    const parsed=raw?JSON.parse(raw):[];
    return Array.isArray(parsed)?parsed.filter(rule=>rule&&typeof rule==='object'):[];
  } catch { return []; }
}

function saveSongRules(key:string,rules:HiddenSongRule[]):void {
  try { if(typeof window!=='undefined')window.localStorage.setItem(key,JSON.stringify(rules)); } catch {}
}

const ruleForSong=(song:any):HiddenSongRule=>{
  const id=songId(song);
  return id
    ? {id,artist:song?.artist || song?.albumArtist,title:song?.title,album:song?.album || song?.originalAlbum}
    : {artist:song?.artist || song?.albumArtist,title:song?.title,album:song?.album || song?.originalAlbum};
};

const ruleMatchesSong=(rule:HiddenSongRule,song:any):boolean=>{
  const id=songId(song), ruleId=String(rule?.id ?? '').trim();
  if(ruleId && id && ruleId===id)return true;
  const candidate=ruleForSong(song);
  return `meta:${foldSongValue(rule?.artist)}|${foldSongValue(rule?.title)}|${foldSongValue(rule?.album)}`
    === `meta:${foldSongValue(candidate.artist)}|${foldSongValue(candidate.title)}|${foldSongValue(candidate.album)}`;
};

export function isRestoredSong(song:any,rules:HiddenSongRule[]=getSongRules(RESTORED_SONGS_STORAGE_KEY)):boolean {
  return !!song && rules.some(rule=>ruleMatchesSong(rule,song));
}

export function isHiddenSong(song:any,rules:HiddenSongRule[]=getHiddenSongRules()):boolean {
  if(!song || !rules.length)return false;
  const id=songId(song);
  const metaKey=`meta:${foldSongValue(song?.artist || song?.albumArtist)}|${foldSongValue(song?.title)}|${foldSongValue(song?.album || song?.originalAlbum)}`;
  return rules.some(rule=>{
    const ruleId=String(rule?.id ?? '').trim();
    if(ruleId && id && ruleId===id)return true;
    return metaKey===`meta:${foldSongValue(rule?.artist)}|${foldSongValue(rule?.title)}|${foldSongValue(rule?.album)}`;
  });
}

export function toggleSongHidden(song:any):boolean {
  const rule=ruleForSong(song);
  if(!rule.id && !rule.title)return false;
  const rules=getHiddenSongRules();
  const existing=rules.findIndex(candidate=>ruleMatchesSong(candidate,song));
  const restored=getSongRules(RESTORED_SONGS_STORAGE_KEY);
  const restoredIndex=restored.findIndex(candidate=>ruleMatchesSong(candidate,song));
  const currentlyDisliked=existing>=0 || (restoredIndex<0 && hasDislikeFlag(song));
  const hidden=!currentlyDisliked;
  if(hidden) {
    if(restoredIndex>=0)restored.splice(restoredIndex,1);
    rules.push(rule);
    saveSongRules(RESTORED_SONGS_STORAGE_KEY,restored);
  } else {
    if(existing>=0)rules.splice(existing,1);
    if(restoredIndex<0)restored.push(rule);
    saveSongRules(RESTORED_SONGS_STORAGE_KEY,restored);
  }
  saveSongRules(HIDDEN_SONGS_STORAGE_KEY,rules);
  hiddenSongListeners.forEach(listener=>listener());
  return hidden;
}

export function subscribeSongVisibility(listener:()=>void):()=>void {
  hiddenSongListeners.add(listener);
  return ()=>hiddenSongListeners.delete(listener);
}

const hasDislikeFlag=(song:any):boolean=>{
  if (!song) return false;
  const yes = (value:any) => value === true || value === 1 || value === '1' || value === 'true';
  const flagNames = ['disliked', 'isDisliked', 'suggestLess', 'suggest_less', 'suggestedLess', 'suggested_less'];
  if (flagNames.some(key => yes(song[key]))) return true;
  if ([song.rating, song.apple_rating, song.mediaRating].some(value => Number(value) < 0)) return true;
  for (const key in song) {
    if (!Object.prototype.hasOwnProperty.call(song,key)) continue;
    const value = song[key];
    if (yes(value) && /suggest.?less|disliked|not.?interested/i.test(key)) return true;
    if (typeof value === 'string' && key !== 'library_metadata' && key !== 'libraryMetadata'
        && /suggest\s*less|not\s+interested|disliked/i.test(value)) return true;
  }
  for (const key of ['library_metadata', 'libraryMetadata']) {
    const raw = song[key];
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      if (flagNames.some(name => yes(raw[name]))) return true;
    } else if (typeof raw === 'string') {
      try {
        const metadata = JSON.parse(raw);
        if (metadata && flagNames.some(name => yes(metadata[name]))) return true;
      } catch {
        if (/suggest\s*less|not\s+interested|disliked/i.test(raw)) return true;
      }
    }
  }
  return false;
};

export function songVisibilityRules() {
  return {hidden:getHiddenSongRules(),restored:getSongRules(RESTORED_SONGS_STORAGE_KEY)};
}
export function isDislikedSong(song:any,rules?:ReturnType<typeof songVisibilityRules>):boolean {
  if (!song) return false;
  if (isHiddenSong(song,rules?.hidden)) return true;
  if (isRestoredSong(song,rules?.restored)) return false;
  return hasDislikeFlag(song) || hasExportedDislike(song);
}

export function nativeDislikeState(nativeSong:any,fallbackSong:any):boolean {
  return typeof nativeSong?.disliked === 'boolean'
    ? nativeSong.disliked
    : isDislikedSong(fallbackSong);
}

export function persistentIdKey(value:unknown):string {
  const valueString=String(value ?? '').trim();
  const prefixed=/^0x/i.test(valueString);
  const raw=valueString.replace(/^0x/i,'');
  if(!raw)return '';
  if(!prefixed&&/^\d+$/.test(raw))try{return BigInt(raw).toString(16).toUpperCase();}catch{}
  return (raw.replace(/^0+(?=[0-9a-f])/i,'') || '0').toUpperCase();
}

export function dislikedPersistentIds(songs:any[]=[]):string[] {
  const rules=songVisibilityRules();
  return [...new Set(songs.filter(song=>isDislikedSong(song,rules))
    .map(song=>persistentIdKey(song?.persistentId || song?.apple_pid || song?.persistentID))
    .filter(Boolean))];
}

export function mergePersistentIdExclusions(...groups:Array<readonly unknown[]|undefined>):string[] {
  const ids=new Map<string,string>();
  for(const group of groups)for(const value of group || []){
    const raw=String(value ?? '').trim(),key=persistentIdKey(raw);
    if(key&&!ids.has(key))ids.set(key,raw);
  }
  return [...ids.values()];
}

const releaseDateOf = (song:any) => {
  const value = song?.releaseDate ?? song?.release_date ?? song?.release_date_time;
  return typeof value === 'string' && /^\d{4}(?:-\d{2}(?:-\d{2})?)?/.test(value) ? value.slice(0, 10) : '';
};

const songArtist = (song:any) => String(song?.albumArtist || song?.album_artist || song?.artist || '');
const songAlbum = (song:any) => canonicalAlbum(songArtist(song), String(song?.album || song?.originalAlbum || ''));
const artistAlbumKey = (song:any) => `${foldSongValue(songArtist(song))}|${foldSongValue(songAlbum(song))}`;

const songYear = (song:any) => {
  const date = releaseDateOf(song);
  return Number(song?.albumYear ?? song?.year ?? date.slice(0, 4)) || Number.MAX_SAFE_INTEGER;
};

export function compareArtistSongs(a:any, b:any, albumYears?:Map<string,number>):number {
  const aYear = albumYears?.get(artistAlbumKey(a)) ?? songYear(a);
  const bYear = albumYears?.get(artistAlbumKey(b)) ?? songYear(b);
  return aYear - bYear
    || songAlbum(a).localeCompare(songAlbum(b), 'vi')
    || (Number(a?.disc) || 0) - (Number(b?.disc) || 0)
    || (Number(a?.trackNumber ?? a?.track ?? a?.track_number) || Number.MAX_SAFE_INTEGER)
      - (Number(b?.trackNumber ?? b?.track ?? b?.track_number) || Number.MAX_SAFE_INTEGER)
    || String(a?.title || '').localeCompare(String(b?.title || ''), 'vi')
    || String(a?.tid ?? a?.id ?? '').localeCompare(String(b?.tid ?? b?.id ?? ''), 'vi');
}

// A library export can carry different Year values for tracks in one album.
// Keep that album in one block and use its earliest known year as the group key.
export function sortArtistSongs<T>(songs:T[]):T[] {
  const albumYears = new Map<string,number>();
  for (const song of songs as any[]) {
    const year = songYear(song);
    if (year === Number.MAX_SAFE_INTEGER) continue;
    const key = artistAlbumKey(song), previous = albumYears.get(key);
    if (previous == null || year < previous) albumYears.set(key, year);
  }
  return [...songs].sort((a:any,b:any)=>compareArtistSongs(a,b,albumYears));
}

export function isArchivedSong(song:SongIdentity|null|undefined):boolean {
  return !!song && [song.title,song.album,song.originalAlbum].some(value=>typeof value==='string' && /archive/i.test(value));
}

export function visibleSongs<T extends SongIdentity>(songs:T[]):T[] {
  return songs.filter(song=>!isArchivedSong(song));
}

// Resolve original album names before hiding rows; canonical display names can omit Archive.
export function hideArchivedSongRows(view:any, library:any[]=[]):void {
  const tracks=new Map(library.map(track=>[track.id,track]));
  const visible=(row:any)=>!isArchivedSong(row) && !isArchivedSong(tracks.get(row?.tid || row?.track_id));
  const collections=['recent','top5','top15','top100Rows','periodRows','results','fRes','rising','risingAll','songs','allSongs'];
  const filter=(section:any)=>{
    if(!section)return;
    for(const key of collections)if(Array.isArray(section[key]))section[key]=section[key].filter(visible);
  };
  filter(view);filter(view.artist);filter(view.album);
  for(const key of ['newSongs','risingSongs']) {
    const rows=view.monthSummary?.[key];
    if(Array.isArray(rows))view.monthSummary[key]=rows.filter(visible);
  }
}

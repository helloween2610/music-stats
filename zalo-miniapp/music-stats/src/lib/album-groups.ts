import {memoRankingPair} from './ranking-memo';
// User-approved album groups. Original track metadata and play records stay intact.
export type AlbumGroup={artist:string;target:string;editions:string[]};
export type AlbumGroupSettings={version:1;groups:AlbumGroup[]};
const builtInGroups:AlbumGroup[]=[{artist:'In Flames',target:'The Jester Race',editions:['The Jester Race (Black Ash-Inheritance Version)']}];
let savedGroups:AlbumGroup[]=[];
const normalized=(value:unknown)=>String(value || '').normalize('NFC').trim().toLowerCase();
const clean=(value:unknown)=>String(value || '').normalize('NFC').trim();
const validGroup=(value:any):value is AlbumGroup=>{
  const artist=clean(value?.artist),target=clean(value?.target);
  return !!artist&&!!target&&Array.isArray(value?.editions)&&value.editions.some((edition:unknown)=>{
    const source=clean(edition);
    return !!source&&normalized(source)!==normalized(target);
  });
};
export function normalizeAlbumGroupSettings(value:unknown):AlbumGroupSettings {
  const input=(value as any)?.settings || value;
  const groups=Array.isArray((input as any)?.groups)?(input as any).groups.filter(validGroup).map((group:AlbumGroup)=>({
    artist:clean(group.artist),target:clean(group.target),editions:[...new Set(group.editions.map(clean).filter(Boolean))],
  })):[];
  return {version:1,groups};
}
export function configureAlbumGroups(value:unknown) {
  const next=normalizeAlbumGroupSettings(value).groups;
  if(JSON.stringify(next)===JSON.stringify(savedGroups))return false;
  savedGroups=next;
  albumAliases=undefined;
  return true;
}
export const albumGroupSettings=():AlbumGroupSettings=>({version:1,groups:savedGroups.map(group=>({...group,editions:[...group.editions]}))});
export const allAlbumGroups=()=>[...builtInGroups,...savedGroups.filter(group=>!builtInGroups.some(builtIn=>normalized(builtIn.artist)===normalized(group.artist)&&group.editions.some(edition=>builtIn.editions.some(source=>normalized(source)===normalized(edition)))) )];
let albumAliases:Map<string,Map<string,string>>|undefined;
export function canonicalAlbum(artist:unknown,title:unknown):string {
  if(!albumAliases){
    albumAliases=new Map();
    for(const group of allAlbumGroups()){
      const name=normalized(group.artist);
      const titles=albumAliases.get(name) || new Map<string,string>();
      for(const edition of [group.target,...group.editions]){
        const key=normalized(edition);
        if(!titles.has(key))titles.set(key,group.target);
      }
      albumAliases.set(name,titles);
    }
  }
  return albumAliases.get(normalized(artist))?.get(normalized(title)) || String(title || '').trim();
}
export const groupedAlbumKey=(artist:unknown,title:unknown)=>String(artist || '').trim()+'\u001f'+canonicalAlbum(artist,title);
export const hasGroupedAlbums=(tracks:any[])=>tracks.some(t=>!!t.album && canonicalAlbum(t.album_artist || t.artist || '',t.album || '')!==t.album);
export const excludedRankedAlbum=(title:unknown,genre:unknown='')=> {
  const safeTitle=String(title || '').trim(),safeGenre=String(genre || '');
  return /^0$/.test(safeTitle)
    || /Archive|Sopor Aeternus Collect|Valkyrja|Gone - A Collection|Walking Cloud|One Step More|Rays Of Darkness/i.test(safeTitle)
    || /NHAC|PIANO|CLASSICAL INSTRU\./i.test(safeGenre);
};

const ALBUM_TRACK_BONUS_CAP=12;

// Same level/hour rules as the album chart, using full per-track counts so merging
// neither adds rounded hours nor takes the better rank of the two old editions.
export function groupedAllTimeAlbumRanks(tracks:any[],stats:any[]):any[]|null {
  return hasGroupedAlbums(tracks) ? allTimeAlbumRanks(tracks,stats) : null;
}

// Shared by cover badges and the All time list, including libraries without merged editions.
function calculateAllTimeAlbumRanks(tracks:any[],stats:any[]):any[]|null {
  const plays=new Map(stats.map(r=>[r.track_id,Number.isFinite(Number(r.effectivePlays))?Number(r.effectivePlays):Number.isFinite(Number(r.effectiveMilliPlays))?Number(r.effectiveMilliPlays)/1000:Number(r.plays)||0]));
  const rawPlays=new Map(stats.map(r=>[r.track_id,Number(r.rawPlays??r.plays)||0]));
  const durations=new Map(stats.map(r=>[r.track_id,Number.isFinite(Number(r.effectiveDurationMs))?Number(r.effectiveDurationMs)/1000:undefined]));
  if(tracks.some(t=>!plays.has(t.id)))return null;
  const albums=new Map<string,any>();
  for(const t of tracks){
    if(t.album_artist==null || t.album==null)continue;
    const key=groupedAlbumKey(t.album_artist,t.album);
    const row=albums.get(key) || {album_artist:t.album_artist,album:canonicalAlbum(t.album_artist,t.album),tracks:0,listenedTracks:0,plays:0,rawPlays:0,duration:0,seconds:0,excluded:false};
    const duration=t.duration_s || 0;
    const count=plays.get(t.id) || 0;
    row.tracks++;row.duration+=duration;row.seconds+=durations.get(t.id)??duration*count;row.plays+=count;row.rawPlays+=rawPlays.get(t.id)||0;
    if(count>0)row.listenedTracks++;
    row.excluded ||= excludedRankedAlbum(t.album, t.genre || '');
    albums.set(key,row);
  }
  const ranked=[...albums.values()].map(r=>{
    const hours=r.seconds/3600;
    const level=r.seconds>=86400?3:r.duration>=2700&&r.seconds>=18000?2:(r.duration>900&&r.duration<2700&&r.seconds>=7200)||(r.duration>=2700&&r.seconds<18000)?1:0;
    const trackFactor=Math.sqrt(Math.min(r.tracks,ALBUM_TRACK_BONUS_CAP)/ALBUM_TRACK_BONUS_CAP);
    return {...r,hours,level,trackFactor,score:hours*trackFactor};
  })
    .filter(r=>r.seconds>0&&!r.excluded&&r.rawPlays>=15).sort((a,b)=>b.score-a.score || b.seconds-a.seconds || b.plays-a.plays || a.album_artist.localeCompare(b.album_artist) || a.album.localeCompare(b.album));
  let rank=0;
  return ranked.map((r,i)=>{if(!i || r.score!==ranked[i-1].score || r.seconds!==ranked[i-1].seconds)rank=i+1;return {...r,rank};});
}


export const allTimeAlbumRanks=memoRankingPair(calculateAllTimeAlbumRanks,()=>JSON.stringify(albumGroupSettings()));

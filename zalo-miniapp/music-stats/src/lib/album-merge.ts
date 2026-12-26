import {canonicalAlbum} from './album-groups';

export type AlbumMergeCandidate={artist:string;title:string;tracks:number;year?:number;image?:string;score:number};
const fold=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').trim();
const base=(value:unknown)=>fold(value)
  .replace(/\b(?:19|20)\d{2}\b/g,' ')
  .replace(/\b(?:re-?master(?:ed)?|remaster|deluxe|expanded|anniversary|edition|version|bonus|complete)\b/g,' ')
  .replace(/[^\p{L}\p{N}]+/gu,' ').replace(/\s+/g,' ').trim();
const identity=(row:any)=>String(row?.id || row?.track_id || row?.statsTrackId || row?.applePid || row?.apple_pid || row?.persistentId || `${row?.title || ''}\u001f${row?.album || ''}`);

export function albumMergeCandidates(rows:any[],artist:unknown,source:unknown,query=''):AlbumMergeCandidate[] {
  const wantedArtist=fold(artist),sourceTitle=String(source || '').trim(),sourceKey=fold(sourceTitle),sourceBase=base(sourceTitle),needle=fold(query);
  const albums=new Map<string,{artist:string;title:string;tracks:Set<string>;years:number[];image?:string}>();
  for(const row of rows || []){
    const rowArtist=String(row?.albumArtist || row?.album_artist || row?.artist || '').trim();
    const title=String(row?.originalAlbum || row?.album || '').trim();
    if(!title||fold(rowArtist)!==wantedArtist||fold(title)===sourceKey)continue;
    // An already grouped edition is not a second merge candidate.
    if(canonicalAlbum(rowArtist,title)===canonicalAlbum(String(artist || ''),sourceTitle))continue;
    if(needle&&!fold(title).includes(needle))continue;
    const key=fold(title),current=albums.get(key)||{artist:rowArtist,title,tracks:new Set<string>(),years:[] as number[],image:row?.image || row?.img};
    current.tracks.add(identity(row));
    const year=Number(row?.year || String(row?.releaseDate || row?.release_date || '').slice(0,4));
    if(year>0)current.years.push(year);
    current.image ||= row?.image || row?.img;
    albums.set(key,current);
  }
  return [...albums.values()].map(row=>{
    const candidateBase=base(row.title);
    const common=sourceBase&&candidateBase?(sourceBase===candidateBase?120:sourceBase.includes(candidateBase)||candidateBase.includes(sourceBase)?85:0):0;
    const shorter=Math.max(0,30-Math.abs(sourceTitle.length-row.title.length));
    return {artist:row.artist,title:row.title,tracks:row.tracks.size,year:row.years.length?Math.min(...row.years):undefined,image:row.image,score:common+shorter+Math.min(20,row.tracks.size)};
  }).sort((a,b)=>b.score-a.score||b.tracks-a.tracks||a.title.localeCompare(b.title,'vi'));
}

export function albumMergePreview(source:{artist:string;title:string;tracks:number},target:AlbumMergeCandidate) {
  return {artist:source.artist,edition:source.title,target:target.title,sourceTracks:source.tracks,targetTracks:target.tracks,groupedTracks:source.tracks+target.tracks};
}

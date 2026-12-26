import {fixedAlbumCover} from '@/lib/album-cover-artwork';
import { findBestAlbumPlaylist, sharedAlbumActivity, playlistLibraryIndex, type PlaylistSnapshot } from './playlists';
import { fmtH, fmtWhen, vn, vnToday } from './fmt';
import { canonicalAlbum, groupedAlbumKey } from './album-groups';
import { addedAgeLabel, addedTone, releaseTone, type MetaItem } from './metadata';

export type AlbumBadge = {allTimeRank?:number;allTimeChange?:number;allTimeComparison?:string};

const key=(value:unknown)=>String(value || '').normalize('NFC').trim().toLowerCase();
export function summarizeAlbumLibrary(library:any[]=[],trackImages?:Record<string,string>) {
  const albumImages=new Map<string,string>();
  const albumPids=new Map<string,string>();
  const totals=new Map<string,{plays:number;hours:number;libraryTracks:number;year?:number;added?:string;artistTone?:MetaItem['tone'];albumTone?:MetaItem['tone'];discs:Map<number,number>}>();
  for(const track of library) {
    const identity=key(groupedAlbumKey(track.album_artist || track.albumArtist || track.artist || '',track.album || ''));
    const image=trackImages?.[track.id] || track.image;
    if(image&&!albumImages.has(identity))albumImages.set(identity,image);
    const pid=String(track.apple_pid || track.persistentId || '');
    if(pid&&!albumPids.has(identity))albumPids.set(identity,pid);
    const current=totals.get(identity)||{plays:0,hours:0,libraryTracks:0,discs:new Map<number,number>()};
    const plays=Number(track.allPlays ?? track.plays)||0;
    current.plays+=plays;
    current.hours+=Number(track.allHours)||plays*(Number(track.duration_s)||0)/3600;
    if(track.in_library!==0)current.libraryTracks++;
    const year=Number(track.year)||Number(String(track.releaseDate || track.release_date || '').slice(0,4));
    if(year>0)current.year=current.year?Math.min(current.year,year):year;
    const added=String(track.date_added || '').slice(0,10);
    if(/^\d{4}-\d{2}-\d{2}$/.test(added)&&(!current.added||added<current.added))current.added=added;
    const trackCount=Number(track.trackCount),disc=Math.max(1,Number(track.disc)||1);
    if(trackCount>0)current.discs.set(disc,Math.max(current.discs.get(disc)||0,trackCount));
    current.artistTone ||= track.artistTone;
    current.albumTone ||= track.albumTone;
    totals.set(identity,current);
  }
  return {albumImages,albumPids,totals};
}
export function playlistAlbums(snapshot:PlaylistSnapshot|null,library:any[]=[],artwork?:{albums?:Record<string,string>;tracks?:Record<string,string>},badges:Record<string,AlbumBadge>={},activity=sharedAlbumActivity(),summary?:ReturnType<typeof summarizeAlbumLibrary>) {
  const playlist=snapshot?.bestAlbumPlaylist || findBestAlbumPlaylist(snapshot?.playlists || []);
  const match=playlistLibraryIndex(library);
  const normalizedBadges=new Map(Object.entries(badges).map(([identity,badge])=>[key(identity),badge]));
  const lastPlayed=new Map<string,number>();
  // Shared history alone determines display order. Native library/queue dates
  // still enrich playback UI, but cannot reorder this cross-device section.
  for(const row of activity || []) {
    const identity=key(groupedAlbumKey(row.artist,row.album));
    const time=Number(row.lastPlayedAt)*1000;
    if(Number.isFinite(time)&&time>0)lastPlayed.set(identity,Math.max(lastPlayed.get(identity)||0,time));
  }
  const {albumImages,albumPids,totals}=summary || summarizeAlbumLibrary(library,artwork?.tracks);
  const albums=new Map<string,AlbumBadge&{ak:string;title:string;artist:string;img?:string;artworkPid?:string;ini:string;lastPlayed:number;metadata?:MetaItem[];artistTone?:MetaItem['tone'];albumTone?:MetaItem['tone'];allTimeMetric?:string;allTimeListening?:string}>();
  for(const id of playlist?.items || []) {
    const track=snapshot!.tracks[id];
    if(!track||track.missing)continue;
    const local=match(track);
    const originalTitle=String(local?.album || track.album || '').trim();
    const artist=String(local?.album_artist || local?.albumArtist || track.albumArtist || local?.artist || track.artist || '').trim();
    const title=canonicalAlbum(artist,originalTitle);
    if(!title||!artist||/archive/i.test(title)||/archive/i.test(track.album || ''))continue;
    const ak=artist+'\u001f'+title, identity=key(ak);
    const img=fixedAlbumCover(artist,title) || artwork?.albums?.[ak] || artwork?.albums?.[artist+'\u001f'+originalTitle] || (local?.id?artwork?.tracks?.[local.id]:undefined) || local?.image || albumImages.get(identity);
    const existing=albums.get(identity);
    if(existing){existing.img ||= img;existing.artworkPid ||= track.persistentId;continue;}
    const total=totals.get(identity);
    const totalTracks=total?Math.max(total.libraryTracks,[...total.discs.values()].reduce((sum,value)=>sum+value,0)):0;
    const metadata:MetaItem[]=[
      totalTracks&&{text:`${total!.libraryTracks}/${totalTracks}♪`,title:'Số bài trong thư viện / tổng số track của album',tone:'gray'},
      {text:artist,title:'Nghệ sĩ',tone:total?.artistTone || 'gray'},
      total?.year&&{text:String(total.year),title:'Năm phát hành',tone:releaseTone(total.year)},
      total?.added&&{text:addedAgeLabel(total.added),title:'Thêm vào thư viện',detail:fmtWhen(total.added),tone:addedTone(total.added,vnToday())},
    ].filter(Boolean) as MetaItem[];
    albums.set(identity,{ak,title,artist,img,artworkPid:albumPids.get(identity)||local?.apple_pid||local?.persistentId||track.persistentId,ini:title.slice(0,2).toUpperCase(),lastPlayed:lastPlayed.get(identity)||0,metadata,
      artistTone:total?.artistTone,albumTone:total?.albumTone,
      allTimeMetric:total?.plays?`${vn(total.plays)} lượt`:undefined,allTimeListening:total?.hours?fmtH(total.hours):undefined,...(badges[ak] || normalizedBadges.get(identity))});
  }
  return {found:!!playlist,albums:[...albums.values()].sort((a,b)=>b.lastPlayed-a.lastPlayed || key(a.ak).localeCompare(key(b.ak),'en'))};
}

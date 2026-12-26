import {fixedAlbumCover} from '@/lib/album-cover-artwork';
import {memoRankingPair} from './ranking-memo';
import { readAppearancePreferences } from './appearance-preferences';
import { albumGroupSettings, canonicalAlbum, excludedRankedAlbum, groupedAlbumKey } from './album-groups';
import { releaseDate, type Release } from './discovery';
import { metadataIndex, collectionMetadata, trackMetadata, effectiveSongRatingTone, artistTone, albumTone, releaseTone, collectionDurationTone, elapsedAgeLabel, lastPlayedColor, addedTone } from './metadata';
import { ini, vn, fmtH, dmy, fmtWhen, toMs } from './fmt';
import { isDislikedSong } from './song-visibility';
import { effectiveDurationMilliseconds, effectivePlayCount } from './effective-metrics';

const US='\u001f';
type Any=any;
const syntheticReleaseId=(id:string)=>id.startsWith('playlist-recommend:') || id.startsWith('saved:');
export const albumId=(artist:unknown,title:unknown,releaseId?:string)=>JSON.stringify([String(artist || '').trim(),canonicalAlbum(artist,title),...(releaseId ? [releaseId] : [])]);
export function parseAlbumId(id:string|null):{artist:string;title:string;releaseId?:string}|null {
  try {
    const value=JSON.parse(id || '');
    return Array.isArray(value) && (value.length===2 || value.length===3) && value.every(x=>typeof x==='string') && value[1].trim() && (!value[2] || /^(?:itunes:[a-z]{2}:\d+|[\da-f-]{36})$/i.test(value[2]))
      ? {artist:value[0],title:canonicalAlbum(value[0],value[1]),...(value[2] ? {releaseId:value[2]} : {})} : null;
  } catch { return null; }
}
export const albumKey=(track:Any)=>groupedAlbumKey(track.album_artist || track.artist || '',track.album || '');
const positive=(n:Any)=>Number.isFinite(n) && n>0 ? n : 0;
const order=(n:Any)=>positive(n) || Number.MAX_SAFE_INTEGER;

export const unreleasedTrack=(date:string|undefined,today:string)=>!!date && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date && date>today;

// Build the complete album ranking from the period's songs; the overview preview only contains ten albums.
function calculatePeriodAlbumRanking(songs:Any[],tracks:Any[]) {
  const byId=new Map(tracks.map(t=>[t.id,t]));
  const albums=new Map<string,Any>();
  for(const song of songs){
    const track=byId.get(song.track_id);
    const count=effectivePlayCount(song);
    if(!track?.album || !(count>0))continue;
    const artist=track.album_artist || track.artist || '',key=groupedAlbumKey(artist,track.album);
    const album=albums.get(key) || {name:canonicalAlbum(artist,track.album),artist,plays:0,seconds:0,tracks:0,excluded:false};
    album.plays+=count;
    album.seconds+=song.effectiveDurationMs!=null ? effectiveDurationMilliseconds(song)/1000 : count*positive(track.duration_s);
    album.tracks++;
    album.excluded ||= excludedRankedAlbum(track.album, track.genre || '');
    albums.set(key,album);
  }
  return [...albums.values()].filter(a=>!a.excluded).sort((a,b)=>b.seconds-a.seconds || a.artist.localeCompare(b.artist) || a.name.localeCompare(b.name))
    .map((a,index)=>({...a,hours:a.seconds/3600,rank:index+1}));
}

// One immutable catalog index for album views; never retain one per route.
// Artwork, chart selection and navigation callbacks are deliberately not cached.
let albumIndexCache: {rows:Any[];stats:Any;supplemental:Any;settings:string;index:ReturnType<typeof metadataIndex>} | undefined;
function albumMetadataIndex(rows:Any[],stats:Any,supplemental:Any) {
  const settings=JSON.stringify([albumGroupSettings(),readAppearancePreferences().logic]);
  const cached=albumIndexCache;
  if(cached && cached.rows===rows && cached.stats===stats && cached.supplemental===supplemental && cached.settings===settings)return cached.index;
  const index=metadataIndex(rows,stats,supplemental);
  albumIndexCache={rows,stats,supplemental,settings,index};
  return index;
}

export function albumView(id:string|null,rows:Any[],stats:Any,supplemental:Any,ranks:Any[],artwork:Any,today:string,go:(screen:any,id:string)=>void,immutableLibrary=false) {
  const identity=parseAlbumId(id);
  if(!identity)return null;
  const key=identity.artist+US+identity.title;
  const index=immutableLibrary?albumMetadataIndex(rows,stats,supplemental):metadataIndex(rows,stats,supplemental);
  const tracks=Object.values(index.tracks).filter((t:Any)=>albumKey(t)===key) as Any[];
  if(!tracks.length)return null;
  tracks.sort((a,b)=>(positive(a.disc)||1)-(positive(b.disc)||1) || order(a.trackNumber)-order(b.trackNumber) || a.id.localeCompare(b.id));
  const group=index.albums[key];
  const known=tracks.every(t=>t.allPlays != null);
  const plays=known ? tracks.reduce((n,t)=>n+positive(t.allPlays),0) : null;
  const seconds=known ? tracks.reduce((n,t)=>n+positive(t.allPlays)*positive(t.duration_s),0) : null;
  const rank=ranks.find(r=>r.album_artist+US+r.album===key)?.rank;
  const years=[...new Set(tracks.map(t=>positive(t.year)).filter(Boolean))].sort();
  const releaseDates=[...new Set(tracks.map(t=>t.releaseDate?.slice(0,10)).filter(date=>typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date))];
  const genres=[...new Set(tracks.map(t=>t.genre).filter(Boolean))];
  const duration=tracks.reduce((n,t)=>n+positive(t.duration_s),0);
  const lastPlayed=tracks.map(t=>t.last_played ?? t.lastPlayed).filter(Boolean).sort((a,b)=>toMs(b)-toMs(a))[0];
  const releaseInfo=releaseDates.length===1
    ? {k:'Ngày phát hành',v:dmy(releaseDates[0] as string),tone:releaseTone(Number((releaseDates[0] as string).slice(0,4)))}
    : years.length
      ? {k:'Năm phát hành',v:years.join(' · '),tone:releaseTone(years[0] as number)}
      : {k:'Năm phát hành',v:'—',tone:'gray'};
  const sameSongKey=(t:Any)=>`${String(t.album_artist || t.artist || '').normalize('NFC').trim().toLowerCase()}${String(t.title || '').normalize('NFC').trim().toLowerCase().replace(/\s+\d+\.\d+(?=\s*(?:\(|$))/g,'').replace(/\s+/g,' ')}`;
  const playSources=new Map<string,Any>();
  for(const candidate of Object.values(index.tracks) as Any[]){
    if(candidate.gone || !(candidate.allPlays>0))continue;
    const k=sameSongKey(candidate), current=playSources.get(k);
    if(!current || (candidate.allPlays || 0)>(current.allPlays || 0))playSources.set(k,candidate);
  }
  const withBorrowedStats=(t:Any)=>{
    const source=playSources.get(sameSongKey(t));
    if(!source || source.id===t.id || (t.allPlays || 0)>0)return t;
    const td=positive(t.duration_s), sd=positive(source.duration_s);
    if(td && sd && Math.abs(td-sd)>8)return t;
    return {...t, allPlays:source.allPlays, statsTrackId:source.id, lastPlayed:source.lastPlayed || t.lastPlayed};
  };
  return {
    id,key,title:identity.title,artist:identity.artist,ini:ini(identity.title),releaseId:identity.releaseId,rank:rank || null,
    img:fixedAlbumCover(identity.artist,identity.title) || artwork?.albums?.[key] || tracks.map(t=>artwork?.tracks?.[t.id]).find(Boolean),
    goArtist:()=>go('artist',identity.artist),
    metadata:collectionMetadata(group,today,true),albumTone:albumTone(group?.allHours || 0),
    metrics:[{value:plays==null?'—':vn(plays),label:'Lượt nghe'},{value:seconds==null?'—':fmtH(seconds/3600),label:'Thời gian nghe'},{value:rank?'#'+rank:'—',label:'Hạng All time'}],
    info:[
      {k:'Trong thư viện',v:`${vn(group.libraryTracks)}/${vn(group.totalTracks)}♪`,tone:'gray'},
      {k:'Đã nghe',v:known?`${vn(group.listened)}/${vn(group.libraryTracks)}♪`:'—',tone:'gray'},
      {k:'Lượt nghe',v:plays==null?'—':vn(plays),tone:'gray'},
      {k:'Thời gian nghe',v:seconds==null?'—':fmtH(seconds/3600),tone:albumTone(seconds==null?0:seconds/3600)},
      {k:'Độ dài các bài',v:fmtH(duration/3600),tone:collectionDurationTone(duration)},
      {k:'Thể loại',v:genres.length?genres.join(' · '):'—'},
      releaseInfo,
      {k:'Thêm vào thư viện',v:group.added?dmy(group.added):'—',detail:group.added?fmtWhen(group.added):undefined,tone:group.added?addedTone(group.added,today):'gray'},
      {k:'Cập nhật',v:group.updated?dmy(group.updated):'—',detail:group.updated?fmtWhen(group.updated):undefined},
      {k:'Last played',v:lastPlayed?`▷${elapsedAgeLabel(lastPlayed)}`:'—',detail:lastPlayed?fmtWhen(lastPlayed):undefined,color:lastPlayed?lastPlayedColor(lastPlayed):undefined,tone:'gray'},
    ],
    discs:[...new Set(tracks.map(t=>positive(t.disc)||1))],
    songs:tracks.map(raw=>{const t=withBorrowedStats(raw);return {
      tid:raw.id,statsTrackId:t.statsTrackId,title:raw.title,duration_s:raw.duration_s,releaseDate:raw.releaseDate?.slice(0,10),artist:raw.artist || identity.artist,album:canonicalAlbum(raw.album_artist || identity.artist,raw.album),originalAlbum:raw.album,albumArtist:raw.album_artist || identity.artist,ini:ini(raw.title),img:fixedAlbumCover(raw.album_artist || identity.artist,canonicalAlbum(raw.album_artist || identity.artist,raw.album)) || artwork?.tracks?.[raw.id] || artwork?.albums?.[key],last_played:t.last_played ?? t.lastPlayed ?? raw.last_played ?? raw.lastPlayed,
      disc:positive(raw.disc)||1,trackNumber:positive(raw.trackNumber)||null,gone:raw.in_library===0,
      disliked:isDislikedSong(raw),
      autoStars:Number(raw.auto_stars || 0),titleTone:effectiveSongRatingTone(raw.auto_stars),artistTone:artistTone(index.artists[raw.album_artist || raw.artist]?.allHours || 0),albumTone:albumTone(group?.allHours || 0),metadata:trackMetadata(raw,today),
      metric:t.allPlays==null?'—':vn(t.allPlays)+' lượt',listening:t.allPlays==null?undefined:fmtH(t.allPlays*positive(raw.duration_s)/3600),timeFirst:true,
      onTap:()=>go('song',raw.id),
    }}),
  };
}

// Release metadata remains useful even before any of its tracks enter the library.
export function releaseAlbumView(release:Release,go:(screen:any,id:string)=>void) {
  const releaseId=syntheticReleaseId(release.id)?undefined:release.id;
  return {
    id:albumId(release.artist,release.title,releaseId),key:release.artist+US+release.title,
    title:release.title,artist:release.artist,ini:ini(release.title),img:release.cover,releaseId,
    goArtist:()=>go('artist',release.artist),
    metadata:[{text:releaseDate(release.date),title:'Ngày phát hành'},{text:release.type,title:'Loại phát hành'}],
    metrics:[],discs:[],songs:[],
    info:[{k:release.date.length===4?'Năm phát hành':'Ngày phát hành',v:releaseDate(release.date),tone:releaseTone(Number(release.date.slice(0,4)))},{k:'Loại phát hành',v:release.type}],
  };
}

// A song can name an album that has no tracks in the local library yet. Keep
// that identity routable so the album screen can request the complete catalog.
export function catalogAlbumView(artist:string,title:string,go:(screen:any,id:string)=>void,releaseId?:string) {
  return {
    id:albumId(artist,title,releaseId),key:artist+US+title,title,artist,ini:ini(title),releaseId,catalogOnly:true,
    goArtist:()=>go('artist',artist),metadata:[],metrics:[],discs:[],songs:[],info:[],
  };
}

// Keep catalogue ordering; only merge an unambiguous song from this exact album.
export function mergeAlbumTracks(catalog:import('./discovery').AlbumCatalogTrack[],local:Any[]) {
  const name=(value:unknown)=>String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[’‘ʼʻ＇']/g,'')
    .replace(/\s+\d+\.\d+(?=\s*(?:\(|$))/g,'')
    .replace(/\s+/g,' ');
  const numeric=(value:unknown)=>{const n=Number(value);return Number.isFinite(n)&&n>0?n:0;};
  const catalogId=(song:Any)=>{
    const direct=String(song.catalog_id || song.catalogId || song.storeId || '').trim();
    if(/^\d+$/.test(direct))return direct;
    try{
      const metadata=JSON.parse(song.library_metadata || '{}');
      const stored=String(metadata.playbackStoreId || metadata.catalogId || '').trim();
      return /^\d+$/.test(stored)?stored:'';
    }catch{return '';}
  };
  const artistMatches=(song:Any,track:Any)=>{
    const wanted=name(track.artist),artists=[song.artist,song.albumArtist,song.album_artist].map(name).filter(Boolean);
    return !wanted || artists.includes(wanted);
  };
  const durationMatches=(song:Any,track:Any)=>{
    const a=numeric(song.duration_s || song.durationSeconds || song.duration),b=numeric(track.duration_s || track.durationSeconds || track.duration);
    return !a||!b||Math.abs(a-b)<=12;
  };
  const available=local.filter(song=>!song.gone);
  const claimed=new Set<Any>();
  const unique=(rows:Any[])=>rows.length===1?rows[0]:undefined;
  return catalog.map(track=>{
    const candidates=available.filter(song=>!claimed.has(song));
    const byCatalog=/^\d+$/.test(String(track.id || ''))
      ? unique(candidates.filter(song=>catalogId(song)===String(track.id))) : undefined;
    const named=candidates.filter(song=>name(song.title)===name(track.title)&&artistMatches(song,track));
    const numberedNamed=named.filter(song=>numeric(song.disc)===numeric(track.disc)&&numeric(song.trackNumber)===numeric(track.trackNumber));
    const byName=unique(numberedNamed)||unique(named);
    // Title spelling and punctuation vary between MusicBrainz, local tags and
    // Apple Music. Inside one exact album edition, a unique disc/track slot
    // with a near-identical duration is a safer fallback than another title
    // search (Wayfaerer vs Wayfearer is one real example).
    const positioned=candidates.filter(song=>artistMatches(song,track)
      &&numeric(song.disc)===numeric(track.disc)&&numeric(song.trackNumber)===numeric(track.trackNumber)
      &&durationMatches(song,track));
    const match=byCatalog||byName||unique(positioned);
    if(match)claimed.add(match);
    return {...track,local:match&&/^\d+$/.test(String(track.id || ''))
      ? {...match,catalog_id:String(track.id)} : match};
  });
}


export const periodAlbumRanking=memoRankingPair(calculatePeriodAlbumRanking,()=>JSON.stringify(albumGroupSettings()));

// First source wins: current-device rows should precede saved metadata.
export function albumArtworkPersistentIds(tracks:Any[]):Map<string,string>{
 const result=new Map<string,string>();
 for(const track of tracks){
  const pid=track?.apple_pid || track?.persistentId;
  const artist=track?.album_artist || track?.albumArtist || track?.artist;
  if(!pid||!track.album||!artist||track.in_library===0)continue;
  const key=albumKey({...track,album_artist:artist});
  if(!result.has(key))result.set(key,pid);
 }
 return result;
}

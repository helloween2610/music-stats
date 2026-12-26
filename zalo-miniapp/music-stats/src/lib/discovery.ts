import { LASTFM_ENABLED } from "./lastfm-policy";
import {registerOfflineStore} from './offline-snapshot';
import { mergeReleases, type Release } from '../../shared/releases';
import { catalogName } from '../../shared/apple-catalog';
export type { Release } from '../../shared/releases';
import { API_BASE, API_TOKEN, BROWSER_PREVIEW, IOS_APP, MAC_APP } from '@/config';
import { ago, hhmmdm } from '@/lib/fmt';
import { LastGoodStore, cacheScope } from './last-good';
import { loadAppleAlbumTracksInNativeApp, loadAppleArtistInNativeApp, loadLocalSettingInNativeApp, searchAppleMusicInNativeApp } from './ios-bridge';
let discoveryStorage: Storage | undefined;
try { discoveryStorage = window.localStorage; } catch {}
// Independent budget: large chart caches must not evict a partially loaded release feed.
const discoveryCache = new LastGoodStore(cacheScope(API_BASE, API_TOKEN) + ':discovery', discoveryStorage, IOS_APP ? 12_000_000 : 500000);
const lastfmTrackCache = new LastGoodStore(cacheScope(API_BASE, API_TOKEN) + ':lastfm-track-hard-v1', discoveryStorage, IOS_APP ? 8_000_000 : 2000000);
registerOfflineStore('discovery', discoveryCache);
registerOfflineStore('lastfm-track', lastfmTrackCache);
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const reusable = (saved: {at:number} | undefined, ttl:number) => !!saved && (offline() || Date.now()-saved.at < ttl);
let lastfmTrackRefreshVersion=0;
const lastfmTrackListeners=new Set<()=>void>();
export const subscribeLastfmTrackRefresh=(listener:()=>void)=>{lastfmTrackListeners.add(listener);return()=>{lastfmTrackListeners.delete(listener);};};
export const lastfmTrackRefreshSnapshot=()=>lastfmTrackRefreshVersion;
export type LastfmTrackQuery={artist:string;title:string;trackId?:string};
const lastfmTrackPath=(query:LastfmTrackQuery)=>{
  const params=new URLSearchParams({artist:query.artist.trim(),title:query.title.trim()});
  return query.trackId && /^TR\d+$/.test(query.trackId) ? '/lastfm/'+query.trackId : '/lastfm?'+params;
};
const lastfmTrackKey=(query:LastfmTrackQuery)=>'discovery:lastfm-track:v1:'+lastfmTrackPath(query);
export function refreshLastfmTrackStats(queries?:LastfmTrackQuery[]) {
  const keys=queries?.map(lastfmTrackKey).filter(Boolean);
  const shouldRemove=(key:string)=>keys?.length ? keys.includes(key) : key.startsWith('discovery:lastfm-track:v1:');
  lastfmTrackCache.removeWhere(shouldRemove);
  discoveryCache.removeWhere(shouldRemove);
  lastfmTrackRefreshVersion++;
  lastfmTrackListeners.forEach(listener=>listener());
}

const EXCLUSIONS_KEY=cacheScope(API_BASE,API_TOKEN)+':release-exclusions:v1';
const FILTER_ENABLED_KEY=cacheScope(API_BASE,API_TOKEN)+':release-filter-enabled:v1';
const artistKey=(name:string)=>name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
let excludedArtists:string[]=[];
let filterEnabled=true;
try { const saved=JSON.parse(discoveryStorage?.getItem(EXCLUSIONS_KEY) || '[]'); if(Array.isArray(saved))excludedArtists=saved.filter(n=>typeof n==='string'); } catch {}
try { const saved=discoveryStorage?.getItem(FILTER_ENABLED_KEY); if(saved!==null)filterEnabled=saved!=='0'; } catch {}
export const releaseExclusions=()=>excludedArtists;
export const isReleaseExcluded=(name:string)=>excludedArtists.some(n=>artistKey(n)===artistKey(name));
export const releaseFilterEnabled=()=>filterEnabled;
const activeExclusions=()=>filterEnabled?excludedArtists:[];
const isReleaseFiltered=(name:string)=>activeExclusions().some(n=>artistKey(n)===artistKey(name));
const exclusionParams=()=>activeExclusions().length?'&exclude='+encodeURIComponent(JSON.stringify(activeExclusions())):'';
const applyReleaseFilter=(rows:Release[])=>rows.filter(r=>!isReleaseFiltered(r.artist));
export function setReleaseFilterEnabled(enabled:boolean) {
  filterEnabled=enabled;
  discoveryStorage?.setItem(FILTER_ENABLED_KEY,enabled?'1':'0');
  publish({rows:applyReleaseFilter(feed.rows),failed:[],error:undefined});
  const {busy,error,...saved}=feed;saveReleaseFeed(saved);
  void loadReleases(true);
}
export function setReleaseExcluded(name:string,excluded:boolean) {
  const next=excluded?[...excludedArtists.filter(n=>artistKey(n)!==artistKey(name)),name]:excludedArtists.filter(n=>artistKey(n)!==artistKey(name));
  discoveryStorage?.setItem(EXCLUSIONS_KEY,JSON.stringify(next));
  excludedArtists=next;
  publish({rows:applyReleaseFilter(feed.rows),failed:[],error:undefined});
  const {busy,error,...saved}=feed;saveReleaseFeed(saved);
  void loadReleases(true);
}
export type ReleaseArtistList={artists:string[];baseCount:number;total:number;watchlist:string[];excluded:string[];recentDays:90|180;updatedAt?:string};
export async function loadReleaseArtistList():Promise<ReleaseArtistList> {
  const result=await discoveryGet('/release-artists');
  if(!Array.isArray(result.artists)||!result.artists.every((n:unknown)=>typeof n==='string'))throw Error('Danh sách nghệ sĩ chưa hợp lệ.');
  const watchlist=Array.isArray(result.watchlist)?result.watchlist.filter((n:unknown)=>typeof n==='string'):[];
  const excluded=Array.isArray(result.excluded)?result.excluded.filter((n:unknown)=>typeof n==='string'):[];
  return {artists:result.artists,baseCount:Number(result.baseCount)||result.artists.length-watchlist.length,total:Number(result.total)||result.artists.length,watchlist,excluded,recentDays:Number(result.recentDays)===180?180:90,updatedAt:typeof result.updatedAt==='string'?result.updatedAt:undefined};
}
export async function loadReleaseArtists():Promise<string[]> { return (await loadReleaseArtistList()).artists; }
export type ReleaseScanSettings={watchlist:string[];excluded:string[];recentDays?:90|180;updatedAt?:string};
const settingsApiBase=()=>BROWSER_PREVIEW && import.meta.env.DEV ? '/__api' : API_BASE;
export async function loadReleaseScanSettings():Promise<ReleaseScanSettings>{
  const local=await loadLocalSettingInNativeApp('release_scan_settings').catch(()=>null);
  if(local) {
    return {watchlist:Array.isArray(local.watchlist)?local.watchlist.filter((n:unknown)=>typeof n==='string'):[],excluded:Array.isArray(local.excluded)?local.excluded.filter((n:unknown)=>typeof n==='string'):[],recentDays:Number(local.recentDays)===180?180:90,updatedAt:typeof local.updatedAt==='string'?local.updatedAt:undefined};
  }
  const response=await fetch(settingsApiBase()+'/settings/release-scan',{headers:{Authorization:'Bearer '+API_TOKEN}});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new DiscoveryError(data.error || 'Chưa tải được cấu hình quét.');
  const settings=data.settings || {};
  return {watchlist:Array.isArray(settings.watchlist)?settings.watchlist.filter((n:unknown)=>typeof n==='string'):[],excluded:Array.isArray(settings.excluded)?settings.excluded.filter((n:unknown)=>typeof n==='string'):[],recentDays:Number(settings.recentDays)===180?180:90,updatedAt:typeof settings.updatedAt==='string'?settings.updatedAt:undefined};
}
export async function saveReleaseScanSettings(settings:ReleaseScanSettings):Promise<ReleaseScanSettings>{
  const response=await fetch(settingsApiBase()+'/settings/release-scan',{method:'POST',headers:{Authorization:'Bearer '+API_TOKEN,'content-type':'application/json'},body:JSON.stringify(settings)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new DiscoveryError(data.error==='unauthorized'?'Token hiện tại chưa có quyền lưu watchlist server.':data.error || 'Chưa lưu được cấu hình quét.');
  const saved=data.settings || {},recentDays=Number(saved.recentDays)===180?180:90;
  publish({recentDays});
  void loadReleases(true);
  return {watchlist:Array.isArray(saved.watchlist)?saved.watchlist.filter((n:unknown)=>typeof n==='string'):[],excluded:Array.isArray(saved.excluded)?saved.excluded.filter((n:unknown)=>typeof n==='string'):[],recentDays,updatedAt:typeof saved.updatedAt==='string'?saved.updatedAt:undefined};
}

export type AlbumRecommendationSeed={artist:string;title:string;albumId?:string;hours:number;plays:number};
export type AlbumRecommendation={id:string;title:string;artist:string;date?:string;type:string;url:string;cover:string;score:number;matchedTags:string[];similarTo:AlbumRecommendationSeed;source:'Last.fm'|'MusicBrainz'};
export async function loadAlbumRecommendations(signal?:AbortSignal, force=false):Promise<{seeds:AlbumRecommendationSeed[];rows:AlbumRecommendation[];source:string}> {
  const key='discovery:album-recommendations:v5', saved=discoveryCache.get(key);
  if(saved && (offline() || !force && reusable(saved,6*3600*1000)))return saved.data;

  const data=await discoveryGet('/album-recommendations' + (force ? '?refresh=1' : ''),signal,saved?.data);
  const validSeed=(seed:any)=>seed && typeof seed.artist==='string' && typeof seed.title==='string' && Number.isFinite(seed.hours) && Number.isFinite(seed.plays);
  const validRow=(row:any)=>{
    try {
      const url=new URL(row.url), cover=row.cover?new URL(row.cover):null;
      const allowedUrl = row.source === 'Last.fm'
        ? ['last.fm','www.last.fm'].includes(url.hostname)
        : url.hostname === 'musicbrainz.org';
      const allowedCover = !cover || ['coverartarchive.org','lastfm.freetls.fastly.net','lastfm-img.freetls.fastly.net','userserve-ak.last.fm'].includes(cover.hostname);
      return typeof row.id==='string' && typeof row.title==='string' && typeof row.artist==='string' && typeof row.type==='string'
        && (row.source==='Last.fm' || row.source==='MusicBrainz')
        && Number.isFinite(row.score) && Array.isArray(row.matchedTags) && row.matchedTags.every((tag:unknown)=>typeof tag==='string')
        && validSeed(row.similarTo) && url.protocol==='https:' && allowedUrl
        && (!cover || cover.protocol==='https:' && allowedCover);
    } catch { return false; }
  };
  if(!Array.isArray(data.seeds) || !data.seeds.every(validSeed) || !Array.isArray(data.rows) || !data.rows.every(validRow))throw new DiscoveryError('Danh sách album gợi ý chưa hợp lệ.');
  discoveryCache.set(key,data);
  return data;
}

export type Lyrics = { status: 'found' | 'not_found' | 'instrumental'; text?: string; syncedLyrics?: string; source: string; sourceUrl?: string };
export type AppleAlbum = { status: 'found' | 'search'; url: string; reason?: 'unavailable' | 'not_found'; releaseYear?:number };
export type AppleArtistAlbum = { id:string; title:string; artist:string; cover:string; url:string; year?:number; releaseDate?:string; trackCount?:number };
export type AppleSearchArtist = { id:string; name:string; url:string; genre?:string };
export type AppleSearchSong = { id:string; title:string; artist:string; album:string; url:string; year?:number };
export type AppleSearchResult = { status:'found'; query:string; artists:AppleSearchArtist[]; songs:AppleSearchSong[] };
export type AppleArtistAlbums = { status:'found'|'search'; artist:string; albums:AppleArtistAlbum[]; reason?:string };
export type AppleAlbumTrack = { id:string; title:string; artist:string; disc:number; trackNumber:number; duration_s?:number; releaseDate?:string };
export type AppleAlbumTracks = { status:'found'|'not_found'; tracks:AppleAlbumTrack[]; sourceUrl?:string; cover?:string; reason?:string };
export type AppleDetailQuery = {kind:'song'|'artist'|'album'; artist:string; title?:string; album?:string; releaseId?:string; trackId?:string};
export function appleDetailSearch(q: AppleDetailQuery): string {
  return 'https://music.apple.com/vn/search?' + new URLSearchParams({term:[q.artist,q.kind !== 'artist' ? q.title : ''].filter(Boolean).join(' ')});
}
let detailQueue:Promise<unknown>=Promise.resolve();
const detailPending = new Map<string,Promise<AppleAlbum>>();
let catalogGeneration=0;
export function invalidateAppleLinks(){
  catalogGeneration++;
  detailPending.clear();
  discoveryCache.removeWhere(key=>key.startsWith('discovery:apple'));
}
export async function loadAppleDetail(q: AppleDetailQuery): Promise<AppleAlbum> {
  const catalogTrack=q.kind==='song' ? q.releaseId?.match(/^itunes:([a-z]{2}):(\d+)$/i) : null;
  if(catalogTrack && /^\d+$/.test(q.trackId || '')){
    const url=new URL(`https://music.apple.com/${catalogTrack[1].toLowerCase()}/album/${catalogTrack[2]}`);
    url.searchParams.set('i',q.trackId!);
    return {status:'found',url:url.href};
  }
  // A release already carries Apple's verified catalog identity; no second search needed.
  if(q.kind==='album' && q.releaseId){
    const known=findReleaseAlbum(q.artist,q.title || '');
    if(known?.id===q.releaseId){
      try {
        const url=new URL(known.url);
        const id=q.releaseId.match(/^itunes:([a-z]{2}):(\d+)$/);
        if(id && url.protocol==='https:' && url.hostname==='music.apple.com' && !url.username && !url.password && !url.port
          && new RegExp('^/'+id[1]+'/album/(?:[^/]+/)?'+id[2]+'/?$').test(url.pathname)){
          url.search='';url.hash='';return {status:'found',url:url.href};
        }
      } catch {}
    }
  }
  const params = new URLSearchParams({kind:q.kind,artist:q.artist});
  if (q.kind !== 'artist') { if(q.title)params.set('title',q.title); if(q.album)params.set('album',q.album); }
  if (q.kind === 'album' && q.releaseId) params.set('id',q.releaseId);
  if(q.kind==='song' && /^TR\d+$/.test(q.trackId || '')){params.set('library','1');params.set('trackId',q.trackId!);}
  const key = 'discovery:apple-detail:v3:' + params;
  const saved = discoveryCache.get(key);
  if (saved?.data.status==='found' && reusable(saved,30*86400*1000)) return saved.data;
  const pending = detailPending.get(key); if (pending) return pending;
  const generation=catalogGeneration;
  const request = detailQueue.then(()=>discoveryGet('/apple-music?' + params)).then(data=>{
    const url = new URL(data.url);
    if (!['found','search'].includes(data.status) || url.protocol !== 'https:' || url.hostname !== 'music.apple.com' || url.username || url.password || url.port) throw Error('Invalid Apple Music link');
    if(data.status!=='found')throw Error(data.reason==='unavailable' ? 'Chưa lấy được liên kết Apple Music. Hãy thử lại.' : 'Chưa tìm thấy đúng phiên bản này trên Apple Music.');
    if (data.reason !== 'unavailable' && generation===catalogGeneration) discoveryCache.set(key,data);
    return data as AppleAlbum;
  }).finally(()=>{if(detailPending.get(key)===request)detailPending.delete(key);});
  detailQueue=request.catch(()=>{});
  detailPending.set(key,request); return request;
}
export async function loadAppleArtist(artist:string, signal?:AbortSignal):Promise<AppleArtistAlbums> {
  const valid=(data:any):data is AppleArtistAlbums => !!data && ['found','search'].includes(data.status)
    && Array.isArray(data.albums) && data.albums.every((r:any)=>typeof r?.id==='string'&&typeof r.title==='string'&&typeof r.cover==='string');
  const key='discovery:apple-artist-direct:v2:'+artist.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  const saved=discoveryCache.get(key);
  if(saved && valid(saved.data) && reusable(saved,86400000))return saved.data;
  if(offline())throw new DiscoveryError('Đang offline · chưa lưu danh sách album của nghệ sĩ này.');
  const nativeData=await loadAppleArtistInNativeApp(artist);
  if(valid(nativeData) && nativeData.albums.length){
    const key='discovery:apple-artist-direct:v2:'+artist.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
    discoveryCache.set(key,nativeData);
    return nativeData;
  }
  let serverData:AppleArtistAlbums|undefined;
  try {
    const data=await discoveryGet('/apple-artist?'+new URLSearchParams({artist}),signal);
    if(!valid(data))throw new DiscoveryError('Danh sách album Apple Music chưa hợp lệ.');
    serverData=data;
    if(data.albums.length){discoveryCache.set(key,data);return data;}
  } catch(error) {
    if(signal?.aborted)throw error;
  }

  // The Worker can temporarily receive an empty Apple catalog response while
  // the public iTunes endpoint is still reachable from iOS. Use that endpoint
  // as a read-only fallback so the Artist screen does not stay blank.

  if(saved?.data && valid(saved.data) && saved.data.albums.length)return saved.data;
  const fold=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  let directError:unknown;
  for(const country of ['vn','us']) {
    try {
      const response=await fetch('https://itunes.apple.com/search?'+new URLSearchParams({term:artist,country,media:'music',entity:'album',limit:'200'}),{signal});
      if(!response.ok)continue;
      const payload=await response.json() as any;
      const albums:AppleArtistAlbum[]=[...new Map((Array.isArray(payload?.results)?payload.results:[])
        .filter((row:any)=>fold(row?.artistName)===fold(artist))
        .map((row:any)=>{
          const id=String(row?.collectionId || ''),title=String(row?.collectionName || '').trim(),url=String(row?.collectionViewUrl || ''),cover=typeof row?.artworkUrl100==='string'?row.artworkUrl100.replace(/100x100bb\./,'600x600bb.'):
            '';
          try {
            const parsed=new URL(url);
            if(!/^\d+$/.test(id)||!title||parsed.protocol!=='https:'||parsed.hostname!=='music.apple.com'||!cover)return null;
            const year=typeof row?.releaseDate==='string'&&/^\d{4}-/.test(row.releaseDate)?Number(row.releaseDate.slice(0,4)):undefined;
            return {id:`itunes:${country}:${id}`,title,artist:String(row.artistName||artist),cover,url:parsed.href,...(year&&year>=1000?{year}:{}),...(typeof row.releaseDate==='string'?{releaseDate:row.releaseDate.slice(0,10)}:{}),...(Number.isFinite(row?.trackCount)?{trackCount:Number(row.trackCount)}:{})};
          } catch { return null; }
        }).filter(Boolean).map((row:any)=>[row.id,row])).values()]
        .sort((a:any,b:any)=>(b.year||0)-(a.year||0)||a.title.localeCompare(b.title)) as AppleArtistAlbum[];
      if(albums.length){
        const found:AppleArtistAlbums={status:'found',artist,albums};
        discoveryCache.set(key,found);
        return found;
      }
    } catch(error) { directError=error; if(signal?.aborted)throw error; }
  }
  if(serverData)return serverData;
  if(directError instanceof Error)throw directError;
  throw new DiscoveryError('Chưa tải được danh sách album Apple Music.');
}
export async function searchAppleMusic(query:string, signal?:AbortSignal):Promise<AppleSearchResult> {
  const value=query.trim();
  if(value.length<2)return {status:'found',query:value,artists:[],songs:[]};
  const key='discovery:apple-search:v2:'+value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  const saved=discoveryCache.get(key);
  if(reusable(saved,15*60*1000) && saved?.data?.status==='found' && Array.isArray(saved.data.artists) && Array.isArray(saved.data.songs) && (saved.data.artists.length || saved.data.songs.length))return saved.data as AppleSearchResult;
  // Use the same catalog/cache as preview; device-local results are a fallback.
  let data:any;
  try { data=await discoveryGet('/apple-search?'+new URLSearchParams({q:value}),signal); } catch(error) {if(signal?.aborted)throw error;}
  if(data?.status!=='found'||!Array.isArray(data.artists)||!Array.isArray(data.songs)||(!data.artists.length&&!data.songs.length)) {
    const nativeData:any=await searchAppleMusicInNativeApp(value);
    if(nativeData?.status==='found'&&Array.isArray(nativeData.artists)&&Array.isArray(nativeData.songs)&&(nativeData.artists.length||nativeData.songs.length))data=nativeData;
  }
  if(data?.status!=='found' || !Array.isArray(data.artists) || !Array.isArray(data.songs) || (!data.artists.length && !data.songs.length)) {
    const artists=new Map<string,AppleSearchArtist>(), songs=new Map<string,AppleSearchSong>();
    const validUrl=(raw:unknown)=>{try{const url=new URL(String(raw));return url.protocol==='https:'&&url.hostname==='music.apple.com'&&!url.username&&!url.password&&!url.port?url.href:'';}catch{return '';}};
    let directError:unknown;
    for(const country of ['vn','us']){
      try{
        const response=await fetch('https://itunes.apple.com/search?'+new URLSearchParams({term:value,country,media:'music',entity:'musicArtist',limit:'25'}),{signal});
        if(response.ok){const payload=await response.json() as any;for(const row of Array.isArray(payload?.results)?payload.results:[]){const id=String(row?.artistId||''),name=String(row?.artistName||'').trim(),url=validUrl(row?.artistLinkUrl),genre=String(row?.primaryGenreName||'').trim();if(/^\d+$/.test(id)&&name&&url)artists.set(id,{id,name,url,...(genre?{genre}:{})});}}
      }catch(error){directError=error;if(signal?.aborted)throw error;}
      try{
        const response=await fetch('https://itunes.apple.com/search?'+new URLSearchParams({term:value,country,media:'music',entity:'song',limit:'50'}),{signal});
        if(response.ok){const payload=await response.json() as any;for(const row of Array.isArray(payload?.results)?payload.results:[]){const id=String(row?.trackId||''),title=String(row?.trackName||'').trim(),artist=String(row?.artistName||'').trim(),album=String(row?.collectionName||'').trim(),url=validUrl(row?.trackViewUrl);if(!/^\d+$/.test(id)||!title||!artist||!url)continue;const year=typeof row?.releaseDate==='string'&&/^\d{4}-/.test(row.releaseDate)?Number(row.releaseDate.slice(0,4)):undefined;songs.set(id,{id,title,artist,album,url,...(year&&year>=1000?{year}:{})});}}
      }catch(error){directError=error;if(signal?.aborted)throw error;}
      if(artists.size||songs.size)break;
    }
    if(!artists.size&&!songs.size&&directError instanceof Error)throw directError;
    data={status:'found',query:value,artists:[...artists.values()].slice(0,25),songs:[...songs.values()].slice(0,50)};
  }
  discoveryCache.set(key,data);
  return data as AppleSearchResult;
}
export async function loadAppleAlbumTracks(artist:string,title:string,releaseId?:string,signal?:AbortSignal,force=false):Promise<AppleAlbumTracks|null> {
  const cacheKey='discovery:apple-album-tracks:v3:'+JSON.stringify([artist,title,releaseId]);
  const saved=discoveryCache.get(cacheKey);
  const savedComplete=saved?.data?.status==='found'&&Array.isArray(saved.data.tracks)&&saved.data.tracks.length>0;
  if(saved?.data && (!releaseId||savedComplete) && (offline() || !force && reusable(saved,7*86400*1000)))return saved.data as AppleAlbumTracks;

const validCover=(value:unknown)=>typeof value==='string' && (/^https:\/\//.test(value) || MAC_APP && /^http:\/\/127\.0\.0\.1:\d+\/artwork\?pid=[A-F\d]+$/i.test(value));
  const valid=(data:any):data is AppleAlbumTracks=>!!data && ['found','not_found'].includes(data.status)
    && Array.isArray(data.tracks) && data.tracks.every((r:any)=>typeof r?.id==='string'&&typeof r.title==='string')
    && (data.cover==null || validCover(data.cover));
  const nativeRequest=loadAppleAlbumTracksInNativeApp(artist,title,releaseId || '');
  if(!releaseId){
    // On macOS the native bridge can only enumerate songs already present in
    // the local Music library. It is useful offline, but it is not the full
    // Apple catalog requested by "Tải đầy đủ". Resolve the catalog edition
    // first and use the local subset only when no online edition is available.
    if(!MAC_APP){
      const native=await nativeRequest;
      if(valid(native)&&native.status==='found'&&native.tracks.length){discoveryCache.set(cacheKey,native);return native;}
    }
    const resolvedId=await resolveAppleAlbumReleaseId(artist,title,signal);
    if(!resolvedId){
      // Let the album screen continue to its MusicBrainz/Bandcamp fallback.
      // Returning the Mac library subset here would incorrectly mark the
      // album as complete and disable the retry button.
      if(MAC_APP)return null;
      const native=await nativeRequest;
      return valid(native)&&native.status==='found'&&native.tracks.length ? native : null;
    }
    const result=await loadAppleAlbumTracks(artist,title,resolvedId,signal,force);
    if(result)discoveryCache.set(cacheKey,result);
    return result;
  }
  const path='/apple-album-tracks?'+new URLSearchParams({artist,title,id:releaseId});
  // The native bridge is useful when the Worker is unreachable, but it can be
  // slow on a cold iPhone network. Race both sources so one stalled transport
  // does not keep the album screen on its loading state.
  const catalogRequest=async():Promise<AppleAlbumTracks|null>=>{
    const match=releaseId.match(/^itunes:([a-z]{2}):(\d+)$/i);
    if(!match)return null;
    const response=await fetch('https://itunes.apple.com/lookup?'+new URLSearchParams({id:match[2],entity:'song',country:match[1].toLowerCase()}),{signal});
    if(!response.ok)throw new DiscoveryError(`Apple Music trả về ${response.status}.`);
    const payload=await response.json() as any;
    const results=Array.isArray(payload?.results)?payload.results:[];
    const collection=results.find((row:any)=>String(row?.collectionId||'')===match[2]&&row?.wrapperType==='collection');
    const tracks=results.filter((row:any)=>String(row?.collectionId||'')===match[2]&&row?.wrapperType==='track'&&row?.kind==='song'&&/^\d+$/.test(String(row?.trackId||'')))
      .map((row:any)=>({id:String(row.trackId),title:String(row.trackName||''),artist:String(row.artistName||artist),disc:Number(row.discNumber)||1,trackNumber:Number(row.trackNumber)||0,...(Number(row.trackTimeMillis)>0?{duration_s:Math.round(Number(row.trackTimeMillis)/1000)}:{}),...(typeof row.releaseDate==='string'?{releaseDate:row.releaseDate}:{})}))
      .filter((row:AppleAlbumTrack)=>row.title);
    if(!tracks.length)return {status:'not_found',tracks:[],reason:'catalog_empty'};
    const rawCover=String(collection?.artworkUrl100 || tracks.length&&results.find((row:any)=>String(row?.collectionId||'')===match[2]&&row?.artworkUrl100)?.artworkUrl100 || '');
    const cover=rawCover.replace(/100x100(?=[^/]*$)/,'600x600');
    const sourceUrl=String(collection?.collectionViewUrl || `https://music.apple.com/${match[1].toLowerCase()}/album/${match[2]}`);
    return {status:'found',tracks,sourceUrl,...(cover?{cover}:{})};
  };
  const onlineRequests=[discoveryGet(path,signal),catalogRequest()];
  // The Mac bridge returns a local-library subset, often much faster than the
  // catalog. Do not let that subset win the full-album race.
  const requests=MAC_APP ? onlineRequests : [nativeRequest,...onlineRequests];
  const firstFound=new Promise<AppleAlbumTracks>((resolve,reject)=>{
    let pending=requests.length, lastError:unknown;
    requests.forEach(request=>void request.then(data=>{
      if(valid(data) && data.status==='found' && data.tracks.length){resolve(data);return;}
      lastError=data;
      if(--pending===0)reject(lastError);
    },error=>{
      lastError=error;
      if(--pending===0)reject(lastError);
    }));
  });
  try {
    let result=await firstFound;
    if(!result.cover){
      const native=await nativeRequest;
      if(valid(native)&&native.status==='found'&&native.cover)result={...result,cover:native.cover};
    }
    discoveryCache.set(cacheKey,result);
    return result;
  } catch {
    // Both sources either missed or failed. Inspect their settled values to
    // preserve a real not_found response and surface transport errors.
  }
  const results=await Promise.allSettled(requests);
  const values=results.map(result=>result.status==='fulfilled'&&valid(result.value)?result.value:null);
  const found=values.find(data=>data?.status==='found' && data.tracks.length);
  if(found){discoveryCache.set(cacheKey,found);return found;}
  const fallback=values.find(Boolean);
  if(fallback){discoveryCache.set(cacheKey,fallback);return fallback;}
  const failure=results.find(result=>result.status==='rejected') as PromiseRejectedResult|undefined;
  throw failure?.reason instanceof Error ? failure.reason : new DiscoveryError('Danh sách bài hát Apple Music chưa hợp lệ.');
}
export async function loadAppleAlbum(release: Release): Promise<AppleAlbum> {
  const key = 'discovery:apple:v2:' + JSON.stringify([release.id, release.artist, release.title]);
  const saved = discoveryCache.get(key);
  if (saved && reusable(saved,(saved.data.status === 'found' ? 86400 : 3600) * 1000)) return saved.data;
  const data = await discoveryGet('/apple-music?' + new URLSearchParams({id: release.id, artist: release.artist, title: release.title}));
  const url = new URL(data.url);
  if (!['found','search'].includes(data.status) || url.protocol !== 'https:' || url.hostname !== 'music.apple.com' || url.username || url.password || url.port) throw Error('Invalid Apple Music link');
  if (data.reason !== 'unavailable') discoveryCache.set(key, data);
  return data;
}
export class DiscoveryError extends Error {
  constructor(message: string, public retryAt = Date.now() + 30000) { super(message); }
}
export type LastfmTrackStats = {status:'found'|'not_found';scrobbles?:number;listeners?:number;updatedAt:string};
let lastfmQueue:Promise<unknown>=Promise.resolve();
let nextLastfmRequest=0;
export function loadLastfmTrack(query:LastfmTrackQuery,signal:AbortSignal):Promise<LastfmTrackStats> {
  if (!LASTFM_ENABLED) return Promise.resolve({status:"not_found",updatedAt:new Date().toISOString()});
  const path=lastfmTrackPath(query);
  const key=lastfmTrackKey(query);
  const cached=()=>{
    const hard=lastfmTrackCache.get(key);
    if(hard?.data.status==='found')return hard.data as LastfmTrackStats;
    const hit=discoveryCache.get(key);
    return hit && Date.now()-hit.at < (hit.data.status==='found'?86400:3600)*1000 ? hit.data as LastfmTrackStats : null;
  };
  const hit=cached();if(hit)return Promise.resolve(hit);
  const request=lastfmQueue.then(async()=>{
    if(signal.aborted)throw new DOMException('Aborted','AbortError');
    const saved=cached();if(saved)return saved;
    const wait=nextLastfmRequest-Date.now();
    if(wait>0)await new Promise<void>((resolve,reject)=>{
      const abort=()=>{clearTimeout(timer);reject(new DOMException('Aborted','AbortError'));};
      const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},wait);
      signal.addEventListener('abort',abort,{once:true});
    });
    if(signal.aborted)throw new DOMException('Aborted','AbortError');
    try {
      const data=await discoveryGet(path,signal);
      if(!['found','not_found'].includes(data.status) || !Number.isFinite(Date.parse(data.updatedAt)) ||
        (data.status==='found' && ![data.scrobbles,data.listeners].every(n=>Number.isSafeInteger(n)&&n>=0))) throw Error('Invalid Last.fm counters');
      if(data.status==='found')lastfmTrackCache.set(key,data);
      else discoveryCache.set(key,data);
      return data as LastfmTrackStats;
    } catch(e) {
      if(e instanceof DiscoveryError)nextLastfmRequest=Math.max(nextLastfmRequest,e.retryAt);
      throw e;
    } finally {nextLastfmRequest=Math.max(nextLastfmRequest,Date.now()+550);}
  });
  lastfmQueue=request.catch(()=>{});
  return request;
}
export async function discoveryGet(path: string, signal?: AbortSignal, saved?: unknown) {
  if (offline()) {
    if (saved !== undefined && !signal?.aborted) return saved as any;
    throw new DiscoveryError('Đang offline · chưa có bản lưu cho nội dung này.');
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, 60000);
  try {
    // /__discovery is a Vite development middleware. A production browser build is
    // static, so it must call the deployed Worker directly (which already permits
    // cross-origin requests). Using the dev proxy in production made every
    // discovery request, including Last.fm now-playing, resolve to the Site's 404.
    const base = BROWSER_PREVIEW && import.meta.env.DEV ? '/__discovery' : API_BASE + '/discovery';
    const response = await fetch(base + path, {
      headers: { Authorization: 'Bearer ' + API_TOKEN }, signal: controller.signal,
    });
    const text = await response.text();
    let data: any;
    try { data = text ? JSON.parse(text) : null; }
    catch { throw new DiscoveryError('Server trả về dữ liệu không hợp lệ. Hãy thử lại sau.'); }
    if (!response.ok) throw new DiscoveryError(data.error || 'Chưa tải được dữ liệu.', Date.now() + Math.max(30, Number(response.headers.get('Retry-After')) || 30) * 1000);
    return data;
  } catch(error) {
    if (saved !== undefined && !signal?.aborted) return saved as any;
    throw error;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
export type NowPlayingTrack={title:string;artist:string;album?:string;image?:string;url?:string;libraryTrackId?:string;persistentId?:string;duration_s?:number;year?:number;date_added?:string;last_played?:string;my_rating?:number;plays?:number;titleTone?:string;artistTone?:string;albumTone?:string;allTimeRank?:number;allTimeChange?:number;allTimeComparison?:string};
export async function loadNowPlaying(signal?:AbortSignal):Promise<NowPlayingTrack|null> {
  if (!LASTFM_ENABLED) return null;
  const mock=BROWSER_PREVIEW && new URLSearchParams(window.location.search).get('nowPlaying')==='mock';
  const data=await discoveryGet('/now-playing'+(mock?'?mock=1':''),signal);
  if(!data || !('track' in data) || data.track===null)return null;
  const track=data.track;
  if(typeof track.title!=='string' || !track.title.trim() || typeof track.artist!=='string' || !track.artist.trim()
    || (track.album!=null && typeof track.album!=='string') || (track.libraryTrackId!=null && !/^TR\d+$/.test(track.libraryTrackId))
    || [track.duration_s,track.year,track.my_rating,track.plays].some(n=>n!=null && !Number.isFinite(n)))throw new DiscoveryError('Bài đang nghe chưa hợp lệ.');
  if(track.image){
    const image=new URL(track.image);
    if(image.protocol!=='https:' || !['lastfm.freetls.fastly.net','lastfm-img.freetls.fastly.net','userserve-ak.last.fm'].includes(image.hostname)
      || image.username || image.password || image.port)throw new DiscoveryError('Ảnh bài đang nghe chưa hợp lệ.');
  }
  return track as NowPlayingTrack;
}
export const vnDate = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
// Partial dates must not claim an album has already come out during its current month/year.
export function releasePhase(date: string, today: string): 'recent' | 'upcoming' | 'unknown' {
  const last = date.length === 4 ? date + '-12-31' : date.length === 7
    ? date + '-' + new Date(Date.UTC(Number(date.slice(0,4)),Number(date.slice(5,7)),0)).getUTCDate() : date;
  const first = date.length === 4 ? date + '-01-01' : date.length === 7 ? date + '-01' : date;
  return last <= today ? 'recent' : first > today ? 'upcoming' : 'unknown';
}
export function releaseInWindow(date: string, mode: string, today: string, recentDays=90) {
  if (releasePhase(date,today) !== mode) return false;
  const start = new Date(Date.parse(today+'T00:00:00Z')-Math.max(1,Math.min(180,recentDays))*86400000).toISOString().slice(0,10);
  const end = (Number(today.slice(0,4))+1)+today.slice(4);
  const last = date.length===4 ? date+'-12-31' : date.length===7 ? date+'-'+new Date(Date.UTC(Number(date.slice(0,4)),Number(date.slice(5,7)),0)).getUTCDate() : date;
  const first = date.length===4 ? date+'-01-01' : date.length===7 ? date+'-01' : date;
  return mode==='recent' ? last>=start : first<=end;
}
export function releaseDate(date: string) {
  const parts = date.split('-');
  return parts.length === 3 ? parts.reverse().join('/') : parts.length === 2 ? `Tháng ${Number(parts[1])}/${parts[0]}` : `Năm ${date}`;
}
export function releaseGroup(date: string, mode: string, today: string) {
  if (date.length < 10) return 'Chưa có ngày cụ thể';
  if (mode === 'recent') {
    const age = Math.round((Date.parse(today) - Date.parse(date)) / 86400000);
    return age < 7 ? '7 ngày qua' : date.slice(0,7) === today.slice(0,7) ? 'Tháng này' : `Tháng ${Number(date.slice(5,7))}/${date.slice(0,4)}`;
  }
  return date.slice(0,7) === today.slice(0,7) ? 'Tháng này' : `Tháng ${Number(date.slice(5,7))}/${date.slice(0,4)}`;
}

type FailedReleasePage={cursor:string;source:string;retryAfter:number};
export type ReleaseScanInfo={cycleStartedAt?:string;updatedAt?:string;completedAt?:string;cursor?:string|null};
type Feed = { failed:FailedReleasePage[]; rows: Release[]; checked: number; total: number; next: string | null; asOf: string; unverified: number; recentDays:90|180; scan?: ReleaseScanInfo|null; busy: boolean; error?: DiscoveryError };
const CACHE = 'discovery:releases:v6';
// Keep the release list separately so song/lyrics caches cannot evict it.
const releaseCache = new LastGoodStore(cacheScope(API_BASE, API_TOKEN) + ':release-feed', discoveryStorage, IOS_APP ? 4_000_000 : 500000);
const cached = releaseCache.get(CACHE) || discoveryCache.get(CACHE);
let hasSavedReleaseFeed = Array.isArray(cached?.data?.rows);
let feed: Feed = hasSavedReleaseFeed
  ? { ...cached!.data, rows:applyReleaseFilter(mergeReleases(cached!.data.rows)), failed:[], next:null, recentDays:Number(cached!.data.recentDays)===180?180:90, busy: false }
  : { failed:[], rows: [], checked: 0, total: 0, next: null, asOf: vnDate(), unverified: 0, recentDays:90, scan:null, busy: false };
registerOfflineStore('releases', releaseCache, () => {
  const restored = releaseCache.get(CACHE)?.data;
  if (Array.isArray(restored?.rows)) {
    hasSavedReleaseFeed = true;
    feed = {...feed, ...restored, rows:applyReleaseFilter(mergeReleases(restored.rows)), busy:false, error:undefined};
  }
});
function saveReleaseFeed(snapshot: Omit<Feed, 'busy' | 'error'>) {
  hasSavedReleaseFeed = true;
  releaseCache.set(CACHE, snapshot);
}
if (hasSavedReleaseFeed) { const {busy,error,...snapshot}=feed; saveReleaseFeed(snapshot); }
// Show the local copy immediately, then refresh only from the server snapshot.
// Provider scans are scheduled on the Worker and are never started by the app.
export async function openReleases() {
  return loadReleases();
}
let snapshotPending:Promise<void>|undefined;
function restoreServerReleases() {
  if(snapshotPending)return snapshotPending;
  snapshotPending=discoveryGet('/upcoming?snapshot=1'+exclusionParams()).then(result=>{
    if(!Array.isArray(result.rows) || !Number.isFinite(result.checked) || !Number.isFinite(result.total))throw Error('Invalid release snapshot');
    publish({rows:applyReleaseFilter(mergeReleases([...feed.rows,...result.rows])),checked:result.checked,total:result.total,
      next:null,asOf:typeof result.asOf==='string'?result.asOf:vnDate(),failed:[],unverified:Number(result.unverified)||0,recentDays:result.recentDays==null?feed.recentDays:Number(result.recentDays)===180?180:90,
      scan:result.scan&&typeof result.scan==='object'?result.scan:null});
    const {busy,error,...saved}=feed;saveReleaseFeed(saved);
  }).finally(()=>{snapshotPending=undefined;});
  return snapshotPending;
}
const listeners = new Set<() => void>();
const releaseAlbumCacheKey=(artist:string,title:string)=>'discovery:album:'+JSON.stringify([artist,title]);
const releaseIdentityKey=(artist:string,title:string)=>JSON.stringify([artist,title].map(value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')));
export type SavedReleaseSource='other'|'recommend'|'playlistRecommend'|'recent'|'upcoming';
export type SavedReleaseAlbum=Release & { savedSource?:SavedReleaseSource; savedAt?:string };
const SAVED_RELEASES_KEY=cacheScope(API_BASE,API_TOKEN)+':saved-release-albums:v1';
const SAVED_RELEASE_EXCLUDES_KEY=cacheScope(API_BASE,API_TOKEN)+':saved-release-excludes:v1';
const savedReleaseListeners=new Set<()=>void>();
const isSavedReleaseSource=(value:unknown):value is SavedReleaseSource=>['other','recommend','playlistRecommend','recent','upcoming'].includes(String(value));
function isRelease(value:unknown):value is Release {
  const row=value as Partial<Release>;
  return !!row && typeof row==='object' && ['id','title','artist','date','type','url','cover'].every(key=>typeof (row as Record<string,unknown>)[key]==='string') && typeof row.owned==='boolean';
}
function readSavedReleaseAlbums():SavedReleaseAlbum[] {
  try {
    const saved=JSON.parse(discoveryStorage?.getItem(SAVED_RELEASES_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter(isRelease).map(row=>({
      ...row,
      savedSource:isSavedReleaseSource((row as SavedReleaseAlbum).savedSource)?(row as SavedReleaseAlbum).savedSource:'other',
      savedAt:typeof (row as SavedReleaseAlbum).savedAt==='string'?(row as SavedReleaseAlbum).savedAt:undefined,
    })) : [];
  } catch { return []; }
}
let savedReleaseRows=readSavedReleaseAlbums();
let savedReleaseExcludedKeys:string[]=[];
try {
  const saved=JSON.parse(discoveryStorage?.getItem(SAVED_RELEASE_EXCLUDES_KEY) || '[]');
  if(Array.isArray(saved))savedReleaseExcludedKeys=saved.filter(key=>typeof key==='string');
} catch {}
const savedReleaseStore = new LastGoodStore(cacheScope(API_BASE,API_TOKEN)+':saved-release-backup', discoveryStorage, 2_000_000);
if (savedReleaseRows.length && !savedReleaseStore.get('albums')) savedReleaseStore.set('albums',savedReleaseRows);
if (savedReleaseExcludedKeys.length && !savedReleaseStore.get('exclusions')) savedReleaseStore.set('exclusions',savedReleaseExcludedKeys);
registerOfflineStore('saved-releases', savedReleaseStore, () => {
  const albums = savedReleaseStore.get('albums')?.data;
  if (Array.isArray(albums)) savedReleaseRows = albums.filter(isRelease);
  const excluded = savedReleaseStore.get('exclusions')?.data;
  if (Array.isArray(excluded)) savedReleaseExcludedKeys = excluded.filter(value=>typeof value==='string');
});
function writeSavedReleaseAlbums() {
  savedReleaseStore.set('albums',savedReleaseRows);
  try { discoveryStorage?.setItem(SAVED_RELEASES_KEY,JSON.stringify(savedReleaseRows)); } catch {}
  savedReleaseListeners.forEach(listener=>listener());
}
function writeSavedReleaseExcludes() {
  savedReleaseStore.set('exclusions',savedReleaseExcludedKeys);
  try { discoveryStorage?.setItem(SAVED_RELEASE_EXCLUDES_KEY,JSON.stringify(savedReleaseExcludedKeys)); } catch {}
  savedReleaseListeners.forEach(listener=>listener());
}
export function rememberReleaseAlbum(release:Release) {
  discoveryCache.set(releaseAlbumCacheKey(release.artist,release.title),release);
}
export function findReleaseAlbum(artist:string,title:string):Release|undefined {
  return feed.rows.find(r=>r.artist===artist && r.title===title)
    || savedReleaseRows.find(r=>releaseIdentityKey(r.artist,r.title)===releaseIdentityKey(artist,title))
    || discoveryCache.get(releaseAlbumCacheKey(artist,title))?.data;
}
export const savedReleaseAlbums=()=>savedReleaseRows;
export const savedReleaseExclusions=()=>savedReleaseExcludedKeys;
export const subscribeSavedReleases=(listener:()=>void)=>{savedReleaseListeners.add(listener);return()=>{savedReleaseListeners.delete(listener);};};
export const isReleaseSaved=(release:Pick<Release,'artist'|'title'>)=>savedReleaseRows.some(row=>releaseIdentityKey(row.artist,row.title)===releaseIdentityKey(release.artist,release.title));
export const isSavedReleaseExcluded=(release:Pick<Release,'artist'|'title'>)=>savedReleaseExcludedKeys.includes(releaseIdentityKey(release.artist,release.title));
export function setSavedReleaseExcluded(release:Pick<Release,'artist'|'title'>,excluded:boolean) {
  const key=releaseIdentityKey(release.artist,release.title);
  savedReleaseExcludedKeys=excluded?[key,...savedReleaseExcludedKeys.filter(item=>item!==key)]:savedReleaseExcludedKeys.filter(item=>item!==key);
  writeSavedReleaseExcludes();
}
export function setReleaseSaved(release:Release,saved:boolean,source:SavedReleaseSource='other') {
  const key=releaseIdentityKey(release.artist,release.title);
  const existing=savedReleaseRows.filter(row=>releaseIdentityKey(row.artist,row.title)!==key);
  savedReleaseRows=saved ? [{...release,savedSource:source,savedAt:new Date().toISOString()},...existing] : existing;
  if(saved)rememberReleaseAlbum(release);
  writeSavedReleaseAlbums();
}

export function releaseScanLabel(scan?:ReleaseScanInfo|null) {
  const value=scan?.completedAt || scan?.updatedAt || scan?.cycleStartedAt;
  if(!value)return '';
  const prefix=scan?.completedAt ? 'Cập nhật' : scan?.updatedAt ? 'Đang quét, cập nhật' : 'Bắt đầu quét';
  return `${prefix} ${ago(value)} (${hhmmdm(value)})`;
}
export const releaseSnapshot = () => feed;
export const subscribeReleases = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function publish(patch: Partial<Feed>) { feed = { ...feed, ...patch }; listeners.forEach(f=>f()); }
export async function loadReleases(_refresh = false) {
  if (offline() && hasSavedReleaseFeed) return;
  if (feed.busy || (feed.error?.retryAt || 0) > Date.now()) return;
  publish({busy:true,error:undefined});
  try {
    await restoreServerReleases();
  } catch (error) {
    publish({error:error instanceof DiscoveryError?error:new DiscoveryError('Chưa tải được dữ liệu đã lưu trên server. Danh sách cũ vẫn được giữ lại.')});
  } finally { publish({busy:false}); }
}
export type LyricsIdentity={title:string;artist:string;album?:string;duration?:number};
export async function loadLyrics(id: string|undefined, signal: AbortSignal, identity?:LyricsIdentity): Promise<Lyrics> {
  const params=new URLSearchParams({title:identity?.title?.trim()||'',artist:identity?.artist?.trim()||'',album:identity?.album||'',duration:String(identity?.duration||0)});
  const path=id&&/^TR\d+$/.test(id)?'/lyrics/'+encodeURIComponent(id):'/lyrics?'+params;
  if(!/^TR\d+$/.test(id||'')&&(!params.get('title')||!params.get('artist')))throw new DiscoveryError('Thiếu tên bài hoặc nghệ sĩ để tìm lyrics.');
  const key = 'discovery:lyrics:v3:' + path, saved = discoveryCache.get(key);
  if (saved && reusable(saved,(saved.data.status === 'not_found' ? 1 : 7) * 86400000)) return saved.data;
  const data = await discoveryGet(path, signal, saved?.data);
  if (!['found','not_found','instrumental'].includes(data.status) || data.status === 'found' && typeof data.text !== 'string') throw Error('Invalid lyrics');
  discoveryCache.set(key, data);
  return data;
}

export type SimilarTrack = { title: string; artist: string; url: string; match: number; libraryTrackId?: string; scrobbles?: number; listeners?: number; album?: string; image?: string; duration_s?: number; year?: number; titleTone?: string; artistTone?: string };
export async function loadSimilarTracks(id: string, signal: AbortSignal): Promise<SimilarTrack[]> {
  if (!LASTFM_ENABLED) return [];
  const key = 'discovery:similar:v3:' + id, saved = discoveryCache.get(key);
  if (saved && reusable(saved,300 * 1000)) return saved.data;
  const data = await discoveryGet('/similar/' + encodeURIComponent(id), signal, saved ? {tracks:saved.data} : undefined);
  if (!Array.isArray(data.tracks) || !data.tracks.every((r: SimilarTrack) => {
    try {
      const url = new URL(r.url);
      return typeof r.title === 'string' && typeof r.artist === 'string' && Number.isFinite(r.match)
        && (r.libraryTrackId == null || /^TR\d+$/.test(r.libraryTrackId))
        && [r.scrobbles, r.listeners, r.duration_s].every(n => n == null || Number.isSafeInteger(n) && n >= 0)
        && (r.album == null || typeof r.album === 'string')
        && (r.image == null || (() => { try { const image = new URL(r.image); return image.protocol === 'https:' && ['lastfm.freetls.fastly.net', 'lastfm-img.freetls.fastly.net', 'userserve-ak.last.fm'].includes(image.hostname) && !image.username && !image.password && !image.port; } catch { return false; } })())
        && url.protocol === 'https:' && ['last.fm', 'www.last.fm'].includes(url.hostname) && !url.username && !url.password && !url.port;
    } catch { return false; }
  })) throw Error('Invalid similar tracks');
  if (!data.partial) discoveryCache.set(key, data.tracks);
  return data.tracks;
}


export type SimilarAlbum = { title: string; artist: string; url: string; match: number; image?: string; scrobbles?: number; listeners?: number };
export async function loadSimilarAlbums(artist: string, title: string, signal?: AbortSignal): Promise<SimilarAlbum[]> {
  if (!LASTFM_ENABLED) return [];
  const params = new URLSearchParams({ artist, album: title });
  const key = 'discovery:similar-albums:v1:' + params, saved = discoveryCache.get(key);
  if (saved && reusable(saved,86400 * 1000)) return saved.data;
  const data = await discoveryGet('/similar-albums?' + params, signal, saved ? {albums:saved.data} : undefined);
  if (!Array.isArray(data.albums) || !data.albums.every((r: SimilarAlbum) => {
    try {
      const url = new URL(r.url);
      return typeof r.title === 'string' && typeof r.artist === 'string' && Number.isFinite(r.match)
        && [r.scrobbles, r.listeners].every(n => n == null || Number.isSafeInteger(n) && n >= 0)
        && (r.image == null || (() => { try { const image = new URL(r.image); return image.protocol === 'https:' && ['lastfm.freetls.fastly.net', 'lastfm-img.freetls.fastly.net', 'userserve-ak.last.fm'].includes(image.hostname) && !image.username && !image.password && !image.port; } catch { return false; } })())
        && url.protocol === 'https:' && ['last.fm', 'www.last.fm'].includes(url.hostname) && !url.username && !url.password && !url.port;
    } catch { return false; }
  })) throw new DiscoveryError('Chưa tải được album tương tự.');
  discoveryCache.set(key, data.albums);
  return data.albums;
}

export type AlbumCatalogTrack={id:string;title:string;artist:string;disc:number;trackNumber:number;duration_s?:number;releaseDate?:string};
export type AlbumCatalog={tracks:AlbumCatalogTrack[];source:string;sourceUrl:string};

const exactAppleAlbumName=(value:unknown)=>String(value || '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
export async function resolveAppleAlbumReleaseId(artist:string,title:string,signal?:AbortSignal,fetcher:typeof fetch=fetch):Promise<string|undefined> {
  for(const country of ['vn','us']){
    try{
      const response=await fetcher('https://itunes.apple.com/search?'+new URLSearchParams({term:`${artist} ${title}`,country,media:'music',entity:'album',limit:'25'}),{signal});
      if(!response.ok)continue;
      const payload=await response.json() as any;
      const rows=(Array.isArray(payload?.results)?payload.results:[]).filter((row:any)=>
        row?.collectionType==='Album' && catalogName(String(row.artistName || ''))===catalogName(artist)
        && /^\d+$/.test(String(row.collectionId || '')));
      const exact=rows.filter((row:any)=>exactAppleAlbumName(row.collectionName)===exactAppleAlbumName(title));
      const compatible=rows.filter((row:any)=>catalogName(String(row.collectionName || ''))===catalogName(title));
      const candidates=exact.length ? exact : compatible;
      const ids=[...new Set<string>(candidates.map((row:any)=>String(row.collectionId)))];
      if(ids.length===1)return `itunes:${country}:${ids[0]}`;
    }catch(error){if(signal?.aborted)throw error;}
  }
  // iTunes Search does not index every catalog edition consistently. The
  // Apple Music detail resolver can still return the exact album URL (for
  // example The Jester Race in Vietnam), so retain that catalog identity
  // instead of falling back to a title-only MusicBrainz track list. Besides
  // losing bonus tracks, that fallback can contain spelling variants such as
  // "Wayfaerer" vs Apple's "Wayfearer", which makes catalog playback fail.
  try{
    const response=await fetcher(API_BASE+'/discovery/apple-music?'+new URLSearchParams({artist,title}),{
      headers:{Authorization:'Bearer '+API_TOKEN},signal,
    });
    if(!response.ok)return undefined;
    const detail=await response.json() as any;
    const url=new URL(String(detail?.url || ''));
    const parts=url.pathname.split('/').filter(Boolean);
    const country=parts[0]?.toLowerCase() || '';
    const albumIndex=parts.indexOf('album');
    const id=albumIndex>=0 ? parts[parts.length-1] : '';
    if(detail?.status==='found'&&url.protocol==='https:'&&url.hostname==='music.apple.com'
      &&/^[a-z]{2}$/.test(country)&&/^\d+$/.test(id))return `itunes:${country}:${id}`;
  }catch(error){if(signal?.aborted)throw error;}
  return undefined;
}

export async function loadAlbumTracks(artist:string,title:string,releaseId?:string,signal?:AbortSignal):Promise<AlbumCatalog|null> {
  const params=new URLSearchParams({artist,title});
  if(releaseId)params.set('id',releaseId);
  const key='discovery:album-tracks:v5:'+params, saved=discoveryCache.get(key);
  if(saved && reusable(saved,86400000))return saved.data;
  const data=await discoveryGet('/album-tracks?'+params,signal,saved?.data);
  if(data===null)return null;
  if(!Array.isArray(data.tracks) || !data.tracks.length || !data.tracks.every((r:any)=>
    typeof r.id==='string' && typeof r.title==='string' && typeof r.artist==='string'
    && Number.isInteger(r.disc) && r.disc>0 && Number.isInteger(r.trackNumber) && r.trackNumber>0
    && (r.duration_s==null || Number.isFinite(r.duration_s) && r.duration_s>=0)))throw new DiscoveryError('Danh sách bài hát chưa hợp lệ.');
  const source=new URL(data.sourceUrl);
  const validHost=source.hostname==='musicbrainz.org' || source.hostname.endsWith('.bandcamp.com');
  if(source.protocol!=='https:' || !validHost || !['MusicBrainz','Bandcamp'].includes(data.source))throw new DiscoveryError('Nguồn album chưa hợp lệ.');
  discoveryCache.set(key,data);return data;
}

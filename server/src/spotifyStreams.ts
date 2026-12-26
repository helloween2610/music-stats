import {keyOf, SourceError, type DiscoveryStore} from './discovery';
export type StreamQuery={title:string;artist:string;album:string;durationSeconds:number;trackId?:string;appleCatalogId?:string};
export const fold=(s:unknown)=>String(s||'').normalize('NFC').toLowerCase().replace(/\s+/g,' ').trim();
export const streamIdentity=(q:Pick<StreamQuery,'artist'|'title'|'album'>)=>keyOf(JSON.stringify([fold(q.artist),fold(q.title),fold(q.album)]));
export function parseCheckLeaked(body:any,isrc:string|null){
 if(body?.result!=='success'||! /^[A-Za-z0-9]{22}$/.test(body?.spotify_track_id||'')
  ||(isrc&&body.isrc!=null&&body.isrc!==isrc)
  ||!(typeof body.streams==='number'||typeof body.streams==='string'&&/^\d+$/.test(body.streams)))throw new SourceError('CheckLeaked trả dữ liệu không hợp lệ.');
 const streams=Number(body.streams);
 if(!Number.isSafeInteger(streams)||streams<0)throw new SourceError('CheckLeaked chưa trả số streams hợp lệ.');
 return {spotifyTrackId:body.spotify_track_id as string,streams,below1000:streams===0};
}
// Compare punctuation without weakening edition checks (live/remix/remaster remain significant).
export const metadataText=(s:unknown)=>fold(s).replace(/[’‘`´']/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const albumText=(s:unknown)=>metadataText(String(s||'').replace(/\s*[-–—]\s*single$/i,''));
export function spotifyTrack(row:any){
 const d=row?.data||row;
 return {id:d?.id||String(d?.uri||'').split(':').pop(),title:d?.name||'',
  artists:(Array.isArray(d?.artists)?d.artists:d?.artists?.items||[]).map((a:any)=>a.name||a.profile?.name||''),
  album:d?.album?.name||d?.albumOfTrack?.name||'',durationSeconds:Number(d?.duration_ms??d?.duration?.totalMilliseconds)/1000,
  isrc:d?.external_ids?.isrc||null};
}
export function matchesSpotify(t:ReturnType<typeof spotifyTrack>,q:StreamQuery){
 return /^[A-Za-z0-9]{22}$/.test(t.id||'')&&metadataText(t.title)===metadataText(q.title)
  &&t.artists.some((a:string)=>metadataText(a)===metadataText(q.artist))
  &&albumText(t.album)===albumText(q.album)
  &&Number.isFinite(t.durationSeconds)&&Math.abs(t.durationSeconds-q.durationSeconds)<=3;
}
const RAPIDAPI_SPOTIFY_HOST='spotify81.p.rapidapi.com';
export function spotifyProviderRequest(path:string,key:string):{url:string;headers:Record<string,string>}{
 const direct=key.startsWith('sapi_');
 const headers:Record<string,string>={'x-rapidapi-key':key,Accept:'application/json'};
 if(!direct)headers['x-rapidapi-host']=RAPIDAPI_SPOTIFY_HOST;
 return {
  url:(direct?'https://spotify-proxy.checkleaked.cc/spotify-data':`https://${RAPIDAPI_SPOTIFY_HOST}`)+path,
  headers,
 };
}
export async function metadataMapping(q:StreamQuery,key:string,store:DiscoveryStore,fetcher:typeof fetch){
 const call=async(path:string)=>{
  for(let i=0;!await store.acquire('checkleaked',1100);i++){if(i>=3)throw new SourceError('CheckLeaked đang bận.',2);await new Promise(r=>setTimeout(r,1200));}
  const req=spotifyProviderRequest(path,key);
  const r=await fetcher(req.url,{headers:req.headers,signal:AbortSignal.timeout(25000)});
  if(!r.ok)throw new SourceError('Chưa tìm được metadata Spotify.',r.status===429?3600:30);
  return r.json() as Promise<any>;
 };
 const body=await call('/search?'+new URLSearchParams({q:`${q.title} ${q.artist}`,type:'tracks',limit:'50'}));
 const rows=Array.isArray(body.tracks)?body.tracks:body.tracks?.items;
 if(!Array.isArray(rows))throw new SourceError('Spotify trả kết quả tìm kiếm không hợp lệ.',30);
 const candidates=[...new Map(rows.map(spotifyTrack).filter(t=>matchesSpotify(t,q)).map(t=>[t.id,t])).values()];
 if(!candidates.length||candidates.length>5)return {missing:true,reason:candidates.length?'ambiguous_spotify_edition':'metadata_not_verified',candidates:rows.map(spotifyTrack).slice(0,12)};
 const verified=[];
 for(const candidate of candidates){
  const t=spotifyTrack(await call('/tracks/'+candidate.id));
  if(matchesSpotify(t,q))verified.push(t);
 }
 if(!verified.length)return {missing:true,reason:'spotify_detail_not_verified'};
 // Multiple catalog IDs are equivalent only when the verified recording ISRC agrees.
 if(verified.length>1&&(!verified.every(t=>t.isrc)||new Set(verified.map(t=>t.isrc)).size!==1))return {missing:true,reason:'ambiguous_spotify_edition',candidates:verified};
 verified.sort((a,b)=>a.id.localeCompare(b.id));
 const t=verified[0];
 return {spotifyTrackId:t.id,isrc:t.isrc,recordingId:null,matchMethod:'spotify_metadata',verifiedMetadata:t};
}

export async function spotifyStreams(q:StreamQuery,key:string,store:DiscoveryStore,fetcher:typeof fetch=fetch){
 const identity=await streamIdentity(q);
 const cacheKey='spotify-streams:v2:'+identity;
 const cached=await store.get(cacheKey);
 if(cached)return cached;
 if(!key)throw new SourceError('Chưa cấu hình CheckLeaked.',60);
 let mapping=await store.get('spotify-mapping:v2:'+identity);
 if(!mapping){
  mapping=await metadataMapping(q,key,store,fetcher);
  if(mapping.missing)return {status:'not_found',source:'Spotify / CheckLeaked',...mapping};
 }
 await new Promise(resolve=>setTimeout(resolve,1200));
 if(!await store.acquire('checkleaked',1100))throw new SourceError('CheckLeaked đang bận.',2);
 const params=new URLSearchParams(mapping.spotifyTrackId?{id:mapping.spotifyTrackId}:{isrc:mapping.isrc});
 const countReq=spotifyProviderRequest('/partner/track/count?'+params,key);
 const response=await fetcher(countReq.url,{headers:countReq.headers,signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw new SourceError(response.status===429?'CheckLeaked đã giới hạn lượt truy cập.':'Chưa lấy được streams từ CheckLeaked.',response.status===429?3600:60);
 const counts=parseCheckLeaked(await response.json(),mapping.isrc);
 if(mapping.spotifyTrackId&&counts.spotifyTrackId!==mapping.spotifyTrackId)throw new SourceError('Spotify trả số streams của ID khác.',60);
 const result={status:'found',source:'Spotify / CheckLeaked',...q,...mapping,...counts,updatedAt:new Date().toISOString(),stale:/STALE|FALLBACK/i.test(response.headers.get('x-cache')||'')};
 // Persist verified identity separately; refreshing counters must never alter personal plays.
 await store.put('spotify-mapping:v2:'+identity,{...mapping,spotifyTrackId:counts.spotifyTrackId},365*86400);
 await store.put(cacheKey,result,86400);
 return result;
}

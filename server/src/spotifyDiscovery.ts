import {keyOf,SourceError,type DiscoveryStore} from './discovery';
import {metadataText,metadataMapping,spotifyTrack,parseCheckLeaked,spotifyProviderRequest,type StreamQuery} from './spotifyStreams';
export function selectDiscoveryTracks(rows:any[],excludedArtist='',limit=5){
 const seen=new Set<string>();
 return rows.map(row=>{const d=row?.track||row?.data||row,t=spotifyTrack(d);return {...t,year:String(d.album?.release_date||'').slice(0,4),streams:null as number|null,image:d.album?.images?.[0]?.url||d.albumOfTrack?.coverArt?.sources?.[0]?.url||'',url:`https://open.spotify.com/track/${t.id}`};})
 .filter(t=>/^[A-Za-z0-9]{22}$/.test(t.id||'')&&t.title&&t.artists.length&&(!excludedArtist||!t.artists.some((a:string)=>metadataText(a)===metadataText(excludedArtist))))
 .filter(t=>{const k=metadataText(t.artists.join(' '))+'|'+metadataText(t.title);if(seen.has(k))return false;seen.add(k);return true;}).slice(0,limit);
}
export async function spotifyDiscovery(kind:'similar'|'top',artist:string,q:StreamQuery|undefined,key:string,store:DiscoveryStore,fetcher:typeof fetch=fetch){
 const cacheKey=(kind==='similar'?'spotify-discovery:v4:':'spotify-discovery:v3:')+await keyOf(JSON.stringify([kind,artist,q]));const saved=await store.get(cacheKey);if(saved)return saved;
 if(!key)throw new SourceError('Chưa cấu hình CheckLeaked.');
 const call=async(path:string)=>{for(let i=0;!await store.acquire('checkleaked',1100);i++){if(i>=4)throw new SourceError('Nguồn đang bận. Hãy thử lại.',5);await new Promise(r=>setTimeout(r,1200));}
 const req=spotifyProviderRequest(path,key);
 const r=await fetcher(req.url,{headers:req.headers,signal:AbortSignal.timeout(30000)});
 if(!r.ok)throw new SourceError(r.status===422?'Bài này chưa có dữ liệu gợi ý.':'Chưa tải được gợi ý. Hãy thử lại.',30);return r.json() as Promise<any>;};
 let body:any; let seedGenres:string[]=[];
 if(kind==='similar'){
  if(!q)throw new SourceError('Thiếu thông tin bài hát.');
  const mapping=await metadataMapping(q,key,store,fetcher);if(!mapping.spotifyTrackId)throw new SourceError('Chưa xác định được đúng bản thu Spotify.');
  const seedDetail=await call('/tracks?'+new URLSearchParams({ids:mapping.spotifyTrackId,include:'insights'}));
  seedGenres=discoveryGenres(seedDetail.tracks?.find((track:any)=>track.id===mapping.spotifyTrackId));
  if(!seedGenres.length)throw new SourceError('Chưa đủ dữ liệu để xác nhận bài hát tương tự.');
  body=await call('/recommendations?'+new URLSearchParams({seed_tracks:mapping.spotifyTrackId,limit:'50',include:'insights'}));
  if(body.seed_substitution)throw new SourceError('Nguồn chưa có gợi ý từ đúng bài hát này.');
 }else{
  const search=await call('/search?'+new URLSearchParams({q:artist,type:'artists',limit:'20'}));
  const candidates=(Array.isArray(search.artists)?search.artists:search.artists?.items||[]).map((r:any)=>r.data||r).filter((r:any)=>metadataText(r.name||r.profile?.name)===metadataText(artist));
  const ids=[...new Set<string>(candidates.map((r:any)=>r.id||String(r.uri||'').split(':').pop()))].filter(id=>/^[A-Za-z0-9]{22}$/.test(id));
  if(ids.length!==1)throw new SourceError('Chưa xác định được duy nhất nghệ sĩ trên Spotify.');
  body=await call('/artist_top_tracks?'+new URLSearchParams({id:ids[0]}));
 }
 const rows=Array.isArray(body.tracks)?body.tracks:body.tracks?.items||body.data?.artistUnion?.discography?.topTracks?.items;
 if(!Array.isArray(rows))throw new SourceError('Nguồn trả danh sách chưa hợp lệ.');
 const relevant=kind==='similar'?rows.filter((row:any)=>sharesDiscoveryGenre(seedGenres,discoveryGenres(row.track||row.data||row))):rows;
 let selected=selectDiscoveryTracks(relevant,kind==='similar'?artist:'',kind==='similar'?50:5);
 if(kind==='similar'&&!selected.length)throw new SourceError('Nguồn chưa trả bài đủ liên quan. Hãy thử lại sau.');
 if(selected.length){
  const details=await call('/tracks?'+new URLSearchParams({ids:selected.map(t=>t.id).join(',')}));
  if(Array.isArray(details.tracks)){const verified=selectDiscoveryTracks(details.tracks,kind==='similar'?artist:'',50);const byId=new Map(verified.map(t=>[t.id,t]));selected=selected.map(t=>byId.get(t.id)||t);}
 }
 if(kind==='top')for(const track of selected){
  try{
   const countKey='spotify-discovery-count:'+track.id;
   const cached=await store.get(countKey);
   if(cached&&Number.isSafeInteger(cached.streams)&&cached.streams>=0){track.streams=cached.streams;continue;}
   const count=parseCheckLeaked(await call('/partner/track/count?'+new URLSearchParams({id:track.id})),track.isrc);
   if(count.spotifyTrackId!==track.id)continue;
   track.streams=count.streams;await store.put(countKey,{streams:count.streams},36500*86400);
  }catch{/* Keep the track visible when its counter is unavailable. */}
 }
 const result={rows:selected,source:kind==='similar'?'CheckLeaked · ReccoBeats':'Spotify · CheckLeaked'};
 await store.put(cacheKey,result,7*86400);return result;
}

// Apply current library membership after cache retrieval, before taking five results.
export function excludeLibraryTracks<T extends {title:string;artists:string[]}>(rows:T[],library:{title:string;artist:string}[]){
 const known=new Set(library.map(t=>metadataText(t.artist)+'|'+metadataText(t.title)));
 return rows.filter(t=>!t.artists.some(a=>known.has(metadataText(a)+'|'+metadataText(t.title)))&&!known.has(metadataText(t.artists.join(', '))+'|'+metadataText(t.title))).slice(0,5);
}

// Missing genre evidence must never become unrelated filler.
export function discoveryGenres(track:any):string[]{
 const genres=track?.insights?.genres;
 return Array.isArray(genres)?genres.map((g:any)=>metadataText(typeof g==='string'?g:g?.name||g?.genre||'')).filter(Boolean):[];
}
export function sharesDiscoveryGenre(seed:string[],candidate:string[]):boolean{
 const specific=seed.filter(g=>!['music','pop','rock'].includes(g));
 return specific.some(g=>candidate.some(c=>c===g || (/\bmetal\b/.test(g)&&/\bmetal\b/.test(c))));
}

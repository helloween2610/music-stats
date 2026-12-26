import {useEffect,useState} from 'react';
import {API_BASE,API_TOKEN} from '@/config';
import {AppleMusicArtwork} from './apple-music-artwork';
import {Thumb} from './ui';
type Track={id:string;title:string;artists:string[];album:string;image:string;durationSeconds:number;year?:string;streams?:number|null};
export function SpotifyDiscoverySection({trackId,artist,notify}:{trackId?:string;artist?:string;notify:(message:string)=>void}){
 const [open,setOpen]=useState(false),[rows,setRows]=useState<Track[]|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 const displayRows=trackId?rows:rows?.slice().sort((a,b)=>(b.streams??-1)-(a.streams??-1));
 const label=trackId?'Bài hát tương tự':'Top tracks';
 useEffect(()=>{
  if(!open||rows)return;const controller=new AbortController();setError('');
  const path=trackId?'/discovery/spotify-similar?'+new URLSearchParams({trackId}):'/discovery/spotify-top?'+new URLSearchParams({artist:artist||''});
  void fetch(API_BASE+path,{headers:{Authorization:'Bearer '+API_TOKEN},signal:controller.signal}).then(async r=>{const data=await r.json();if(!r.ok)throw new Error(data.error||'Chưa tải được dữ liệu.');if(!controller.signal.aborted)setRows(data.rows||[]);}).catch(e=>{if(!controller.signal.aborted)setError(e.message||'Chưa tải được dữ liệu.');});
  return()=>controller.abort();
 },[open,trackId,artist,attempt,rows]);
 return <section className="lyrics-section spotify-discovery-section" aria-label={label}>
  <button type="button" className="lyrics-toggle" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><span className={artist ? "sec" : undefined}>{label}</span><span aria-hidden="true">{open?'−':'+'}</span></button>
  {open&&<div className={"card song-list"+(!trackId?" artist-song-list":"")}>{error?<div className="pad t2" role="status">{error} <button onClick={()=>setAttempt(v=>v+1)}>Thử lại</button></div>:!rows?<p className="pad t3" role="status">Đang tìm bài hát…</p>:!rows.length?<p className="pad t2">Chưa có bài hát phù hợp.</p>:displayRows!.map(t=><AppleMusicArtwork key={t.id} className={"row song-row"+(trackId?" new-song-row":"")} query={{kind:'song',artist:t.artists.join(', '),title:t.title,album:t.album}} notify={notify}>
   <Thumb ini={t.title.slice(0,2)} img={t.image} size={46}/><div className="song-copy"><div className="spotify-discovery-title"><span className={'song-title'+(trackId?' tone-outside-library':'')}>{t.title}</span>{t.durationSeconds>0&&<span className="spotify-discovery-duration num">{Math.floor(Math.round(t.durationSeconds)/60)}:{String(Math.round(t.durationSeconds)%60).padStart(2,'0')}</span>}</div><div className="song-album t2">{trackId?t.artists.join(', '):t.album}{t.year&&<span className="spotify-discovery-year">{t.year}</span>}</div></div>
   {!trackId&&<div className="spotify-discovery-streams num" aria-label={'Spotify streams: '+(t.streams??'Chưa có')}>{t.streams==null?'—':t.streams===0?'<1.000':t.streams.toLocaleString('vi-VN')}</div>}
  </AppleMusicArtwork>)}</div>}
 </section>;
}

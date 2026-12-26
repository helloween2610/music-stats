import {IOS_APP} from '@/config';
import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {nativePlayerSnapshot,subscribeNativePlayer} from '@/lib/native-player';
import {memoryCounters} from '@/lib/memory-diagnostics';
import {playlistMotionAsset,playlistMotionIsPlaying} from '@/lib/playlist-motion';

// Motion covers are disabled completely on iPhone to eliminate video decode overhead.
// On Mac: Home animates only the currently playing playlist; All Loved / Top Playlists /
// Detail opt into playWhenVisible so all visible prepared covers animate while foregrounded.
export function PlaylistMotionCover(props:{playlist:{id?:string;name:string};playWhenVisible?:boolean}) {
  if(IOS_APP)return null;
  return <MacPlaylistMotionCover {...props}/>;
}

function MacPlaylistMotionCover({playlist,playWhenVisible=false}:{playlist:{id?:string;name:string};playWhenVisible?:boolean}) {
  const selectPlayback=useCallback(()=>{
    const state=nativePlayerSnapshot().state;
    const playing=!!state?.nowPlaying.playing;
    const match=playlistMotionIsPlaying(playlist,state);
    return (playing?2:0)|(match?1:0);
  },[playlist.id,playlist.name]);
  const playbackFlags=useSyncExternalStore(subscribeNativePlayer,selectPlayback,selectPlayback);
  const playing=(playbackFlags&2)!==0;
  const contextMatch=(playbackFlags&1)!==0;
  const host=useRef<HTMLSpanElement>(null),video=useRef<HTMLVideoElement>(null);
  const [visible,setVisible]=useState(false),[foreground,setForeground]=useState(!document.hidden);
  const [reduced,setReduced]=useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [failed,setFailed]=useState(false),[ready,setReady]=useState(false);
  const src=playlistMotionAsset(playlist);
  const diagnostic=useMemo(()=>memoryCounters('playlist-motion'),[]);
  Object.assign(diagnostic,{eligible:Number(!!src),playing:Number(playing),contextMatch:Number(contextMatch),visible:Number(visible),foreground:Number(foreground),reduced:Number(reduced),failed:Number(failed),ready:Number(ready)});
  useEffect(()=>{
    const observer=new IntersectionObserver(entries=>setVisible(entries[0]?.isIntersecting??false),{threshold:.05});
    if(host.current)observer.observe(host.current);
    const refresh=()=>setForeground(!document.hidden);
    const query=window.matchMedia('(prefers-reduced-motion: reduce)'),change=()=>setReduced(query.matches);
    document.addEventListener('visibilitychange',refresh);query.addEventListener('change',change);
    return()=>{observer.disconnect();document.removeEventListener('visibilitychange',refresh);query.removeEventListener('change',change);};
  },[]);
  const active=!!src&&!failed&&foreground&&visible&&(playWhenVisible||contextMatch);
  useEffect(()=>{
    const element=video.current;setReady(false);
    if(!active||!element)return;
    element.muted=true;
    void element.play().catch(error=>{diagnostic.rejected=error?.name==='NotAllowedError'?1:error?.name==='AbortError'?2:3;setFailed(true);});
    return()=>{element.pause();};
  },[active,src]);
  return <span ref={host} className="playlist-motion-cover" aria-hidden="true">
    {active&&<video ref={video} src={src} muted loop playsInline preload="none" disablePictureInPicture
      className={ready?'is-ready':''} onTimeUpdate={e=>{diagnostic.time=e.currentTarget.currentTime;diagnostic.mediaReady=e.currentTarget.readyState;}} onPlaying={()=>setReady(true)} onError={e=>{diagnostic.mediaError=e.currentTarget.error?.code||0;setFailed(true);}}/>}
  </span>;
}

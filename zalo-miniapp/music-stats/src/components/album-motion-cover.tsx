import {IOS_APP} from '@/config';
import {useEffect,useRef,useState} from 'react';
const albumMotion:Record<string,string>={
  'aephanemer\u001fa dream of wilderness':'/album-covers/wilderness-album-motion-v1.mp4',
  'aephanemer\u001futopie':'/album-covers/utopie-album-motion-v1.mp4',
  'atavistia\u001fold gods awaken':'/album-covers/old-gods-album-motion-v2.mp4',
  'mono\u001fhymn to the immortal wind – anniversary edition':'/album-covers/mono-hymn-album-motion-v2.mp4',
  'aephanemer\u001fprokopton':'/album-covers/prokopton-album-motion-v1.mp4',
  'in flames\u001fthe jester race':'/album-covers/jester-album-motion-v2.mp4',
  'wintersun\u001ftime':'/album-covers/time-album-motion-v1.mp4',
};
export function AlbumMotionCover({artist,title}:{artist?:string;title:string}) {
  if(IOS_APP)return null;
  const src=albumMotion[(artist||'').trim().toLowerCase()+'\u001f'+title.trim().toLowerCase()];
  return src?<VisibleAlbumVideo key={src} src={src}/>:null;
}
function VisibleAlbumVideo({src}:{src:string}) {
  const host=useRef<HTMLSpanElement>(null),video=useRef<HTMLVideoElement>(null);
  const [visible,setVisible]=useState(false),[foreground,setForeground]=useState(!document.hidden);
  const [ready,setReady]=useState(false),[failed,setFailed]=useState(false);
  useEffect(()=>{
    const observer=new IntersectionObserver(entries=>setVisible(entries[0]?.isIntersecting??false),{threshold:.05});
    if(host.current)observer.observe(host.current);
    const refresh=()=>setForeground(!document.hidden);
    document.addEventListener('visibilitychange',refresh);
    return()=>{observer.disconnect();document.removeEventListener('visibilitychange',refresh);};
  },[]);
  const active=visible&&foreground&&!failed;
  useEffect(()=>{
    setReady(false);const element=video.current;if(!active||!element)return;
    element.muted=true;void element.play().catch(()=>setFailed(true));
    return()=>element.pause();
  },[active]);
  return <span ref={host} className="playlist-motion-cover album-motion-cover" aria-hidden="true">
    {active&&<video ref={video} src={src} muted loop playsInline preload="none" disablePictureInPicture className={ready?'is-ready':''} onPlaying={()=>setReady(true)} onError={()=>setFailed(true)}/>}
  </span>;
}

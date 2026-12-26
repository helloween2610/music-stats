import {useEffect,useRef,useState,type ImgHTMLAttributes} from 'react';
import {IOS_APP,MAC_DESKTOP} from '@/config';
import {ambientBitmap} from '@/lib/ambient-bitmap';

const PREBAKE_AMBIENT = IOS_APP || MAC_DESKTOP;

export function AmbientArtwork({onArtworkLoad,...props}:ImgHTMLAttributes<HTMLImageElement>&{onArtworkLoad?:(image:HTMLImageElement)=>void}) {
  const source=String(props.src||'');
  const callback=useRef(onArtworkLoad);callback.current=onArtworkLoad;
  const [ready,setReady]=useState({source:'',bitmap:''});
  useEffect(()=>{
    if(!PREBAKE_AMBIENT||!source)return;
    let active=true;
    const controller=new AbortController();
    const palette=new Image();
    void ambientBitmap(source,controller.signal).then(result=>{
      if(!active)return;
      setReady({source,bitmap:result.src});
      palette.onload=()=>{if(active)callback.current?.(palette);};
      palette.src=result.paletteSource;
    }).catch(()=>{});
    return()=>{active=false;controller.abort();palette.onload=null;palette.src='';};
  },[source]);
  if(!PREBAKE_AMBIENT)return <img {...props} onLoad={event=>onArtworkLoad?.(event.currentTarget)}/>;
  // Never fall back to the original full-screen GPU filter on decode/CORS failure.
  if(ready.source!==source)return null;
  return <img {...props} src={ready.bitmap} data-ambient-bitmap="true"/>;
}

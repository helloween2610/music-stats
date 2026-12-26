import {useEffect,useRef,useState,type ComponentProps} from 'react';
import {IOS_APP,MAC_APP} from '@/config';
import {loadNativePlayerArtwork} from '@/lib/ios-bridge';
import {Thumb} from './ui';

// Resolve native artwork only for a visible card with a missing/failed primary.
export function NativeArtworkThumb({nativeId,blurredExtension=false,...props}:ComponentProps<typeof Thumb>&{nativeId?:string;blurredExtension?:boolean}) {
  const host=useRef<HTMLDivElement>(null);
  const [failed,setFailed]=useState<string>();
  const [native,setNative]=useState<{id:string;src:string}>();
  const primary=props.img&&props.img!==failed?props.img:undefined;
  useEffect(()=>{
    if(primary||!nativeId||!(IOS_APP||MAC_APP))return;
    let active=true;
    const load=()=>void loadNativePlayerArtwork(nativeId,false,Math.max(96,(props.size||40)*2)).then(src=>{
      if(active)setNative({id:nativeId,src});
    }).catch(()=>{});
    const target=host.current;
    if(!target)return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();load();}
    },{rootMargin:'160px'});
    observer.observe(target);
    return()=>{active=false;observer.disconnect();};
  },[primary,nativeId,props.size]);
  const image=primary||(native?.id===nativeId?native?.src:undefined);
  return <>{blurredExtension&&image&&<span className="album-artwork-extension" aria-hidden="true" style={{backgroundImage:`url(${JSON.stringify(image)})`}}/>}<Thumb {...props} elementRef={host} img={image} onImageError={()=>{
    if(primary)setFailed(primary);
    props.onImageError?.();
  }}/></>;
}

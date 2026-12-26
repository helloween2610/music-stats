import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';

/** A detail-cover preview; the native modal keeps focus and blocks the page beneath. */
export function useArtworkPreview() {
  const [image,setImage]=useState<{src:string;label:string;motion?:string}|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const video=useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    if(!image)return;
    const previous=document.activeElement as HTMLElement|null;
    dialog.current?.showModal();
    return()=>{previous?.focus({preventScroll:true});};
  },[image]);
  useEffect(()=>{
    const refresh=()=>{if(document.hidden)video.current?.pause();else void video.current?.play().catch(()=>{});};
    document.addEventListener('visibilitychange',refresh);
    return()=>document.removeEventListener('visibilitychange',refresh);
  },[]);
  const show=(element:HTMLElement|null,motion?:string)=>{
    const img=element?.querySelector<HTMLImageElement>('img');
    const src=img?.currentSrc || img?.src;
    if(!src)return false;
    setImage({src,label:img?.alt || element?.getAttribute('aria-label') || 'Ảnh bìa',motion:motion || element?.querySelector('video')?.getAttribute('src') || undefined});
    return true;
  };
  const modal=image?createPortal(<dialog ref={dialog} className="artwork-preview-dialog" aria-label="Xem ảnh bìa" onCancel={e=>{e.preventDefault();setImage(null);}} onClick={e=>{if(e.target===e.currentTarget)setImage(null);}}>
    <button type="button" className="artwork-preview-close" autoFocus aria-label="Đóng ảnh" onClick={()=>setImage(null)}>×</button>
    {image.motion?<div className="artwork-preview-motion" role="img" aria-label={image.label}>
      <video ref={video} src={image.motion} autoPlay muted loop playsInline disablePictureInPicture onError={()=>setImage({...image,motion:undefined})}/>
    </div>:<img src={image.src} alt={image.label} draggable={false}/>}
  </dialog>,document.body):null;
  return {show,modal};
}

import { useEffect, useState } from 'react';

function shuffled<T>(values:T[]) {
  const result=[...values];
  for(let index=result.length-1;index>0;index--){
    const other=Math.floor(Math.random()*(index+1));
    [result[index],result[other]]=[result[other],result[index]];
  }
  return result;
}

export function PlaylistMenuCover({name,items,artwork,cover='',className=''}:{name:string;items:string[];artwork:Record<string,string>;cover?:string;className?:string}) {
  const [covers,setCovers]=useState<string[]>([]);
  const itemKey=items.join('\u001e');
  const artworkKey=items.map(id=>String(artwork[id] || '')).join('\u001e');
  useEffect(()=>{
    if(cover){setCovers([]);return;}
    let active=true;
    const identities=new Set<string>();
    const candidates=items.flatMap(id=>{
      const src=String(artwork[id] || '').trim();
      if(!src)return [];
      let key=src;
      try { const url=new URL(src,window.location.href);key=url.origin+url.pathname; } catch {}
      if(identities.has(key))return [];
      identities.add(key);
      return [src];
    });
    if(!candidates.length){setCovers([]);return()=>{active=false;};}
    const ordered=shuffled(candidates),valid:string[]=[];
    let cursor=0;
    const loadBatch=async()=>{
      const batch=ordered.slice(cursor,cursor+8);
      cursor+=batch.length;
      const results=await Promise.all(batch.map(src=>new Promise<string|null>(resolve=>{
        const image=new Image();
        image.onload=()=>resolve(src);
        image.onerror=()=>resolve(null);
        image.src=src;
      })));
      valid.push(...results.filter((src):src is string=>!!src));
      if(!active)return;
      if(valid.length>=4||cursor>=ordered.length){
        const unique=shuffled(valid);
        setCovers(unique.length?Array.from({length:4},(_,index)=>unique[index%unique.length]):[]);
      } else void loadBatch();
    };
    void loadBatch();
    return()=>{active=false;};
  },[cover,itemKey,artworkKey]);

  return <span className={`playlist-menu-cover${!cover&&covers.length===4?' is-collage':''}${cover?' has-fixed-cover':''}${className?` ${className}`:''}`} aria-hidden="true">
    {cover?<img src={cover} alt="" loading="eager"/>:covers.length?covers.map((src,index)=><img key={`${src}:${index}`} src={src} alt="" loading="eager" onError={event=>{event.currentTarget.style.visibility='hidden';}}/>):<span>{name.trim().slice(0,2).toUpperCase()}</span>}
  </span>;
}

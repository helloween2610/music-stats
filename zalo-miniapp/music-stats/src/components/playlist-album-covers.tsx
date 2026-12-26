import { albumId } from '@/lib/albums';
import { playlistAlbums } from '@/lib/playlist-albums';
import { ShortcutTarget, albumShortcut } from './shortcuts';
import { Thumb } from './ui';
import { ArtworkRank } from './artwork-rank';
import { useRef, useEffect, useState, type CSSProperties } from 'react';
import { loadNativePlayerArtwork } from '@/lib/ios-bridge';
import { MAC_DESKTOP, MAC_APP, IOS_APP } from '@/config';

export const SHELF_COVER_POSES=[
  {x:1,y:2,angle:-.55,lean:3.4,scale:.998},
  {x:0,y:2,angle:.35,lean:4.2,scale:1},
  {x:-1,y:2,angle:.7,lean:3.7,scale:.996},
] as const;
export const SHELF_ROW_VARIANTS=[
  {lightAngle:104,lightAlpha:.14,knotA:23,knotB:73,shadowShift:0,shadowY:55,shadowAlpha:.18,shadowFade:74},
  {lightAngle:107,lightAlpha:.12,knotA:31,knotB:66,shadowShift:.35,shadowY:59,shadowAlpha:.15,shadowFade:78},
  {lightAngle:103,lightAlpha:.15,knotA:18,knotB:79,shadowShift:-.3,shadowY:52,shadowAlpha:.17,shadowFade:76},
  {lightAngle:106,lightAlpha:.13,knotA:27,knotB:58,shadowShift:.15,shadowY:57,shadowAlpha:.16,shadowFade:75},
] as const;
export function shelfRowStyle(index:number) {
  const row=SHELF_ROW_VARIANTS[index%SHELF_ROW_VARIANTS.length];
  return {'--shelf-light-angle':`${row.lightAngle}deg`,'--shelf-light-alpha':row.lightAlpha,'--shelf-knot-a-x':`${row.knotA}%`,'--shelf-knot-b-x':`${row.knotB}%`,'--shelf-shadow-shift':`${row.shadowShift}%`,'--shelf-shadow-y':`${row.shadowY}%`,'--shelf-shadow-alpha':row.shadowAlpha,'--shelf-shadow-alpha-soft':row.shadowAlpha*.78,'--shelf-shadow-alpha-end':row.shadowAlpha*.94,'--shelf-shadow-fade':`${row.shadowFade}%`} as CSSProperties;
}
export function shelfCoverSafety(coverWidth:number,column:number,sideInset=3,untransformedGap=1,rowMargin=14,perspective=600) {
  const pose=SHELF_COVER_POSES[column%SHELF_COVER_POSES.length],z=pose.angle*Math.PI/180,x=pose.lean*Math.PI/180;
  const points=[-coverWidth/2,coverWidth/2].flatMap(px=>[-coverWidth,0].map(py=>{
    const sx=px*pose.scale,sy=py*pose.scale,ry=sy*Math.cos(x),depth=sy*Math.sin(x);
    const rzX=sx*Math.cos(z)-ry*Math.sin(z),rzY=sx*Math.sin(z)+ry*Math.cos(z),projection=perspective/(perspective-depth);
    return {x:(rzX+pose.x)*projection,y:(rzY+pose.y)*projection};
  }));
  const xs=points.map(point=>point.x),ys=points.map(point=>point.y),left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
  const lipOverlap=bottom-untransformedGap;
  const sideClearance=sideInset-Math.max(0,right-coverWidth/2,-coverWidth/2-left);
  const shelfClearance=coverWidth+rowMargin+3+top;
  return {lipOverlap,sideClearance,projectedHeight:bottom-top,shelfClearance,bounds:{left,top,right,bottom}};
}

function Cover({album,shelfColumn}:{album:ReturnType<typeof playlistAlbums>['albums'][number];shelfColumn?:number}) {
  const box=useRef<HTMLDivElement>(null);
  const [nativeCover,setNativeCover]=useState<{pid:string;src:string}|null>(null);
  const [failedImage,setFailedImage]=useState<string|null>(null);
  const primaryCover=album.img&&album.img!==failedImage?album.img:undefined;
  useEffect(()=>{
    if(primaryCover||!album.artworkPid||!(MAC_APP||IOS_APP))return;
    let active=true;
    const pid=album.artworkPid;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      void loadNativePlayerArtwork(pid,false,360).then(src=>{if(active)setNativeCover({pid,src});}).catch(()=>{});
    },{rootMargin:'160px'});
    if(box.current)observer.observe(box.current);
    return()=>{active=false;observer.disconnect();};
  },[primaryCover,album.artworkPid]);
  const cover=primaryCover || (nativeCover?.pid===album.artworkPid?nativeCover?.src:undefined);
  useEffect(()=>{
    if(cover)return;
    const thumb=box.current?.querySelector<HTMLElement>('.thumb');
    if(!thumb)return;
    let width=0,height=0;
    const resize=new ResizeObserver(([entry])=>{
      const bounds=entry.contentRect;
      if(bounds.width===width && bounds.height===height)return;
      width=bounds.width;
      height=bounds.height;
      let size=12;
      thumb.style.fontSize=size+'px';
      while(size>6 && (thumb.scrollHeight>thumb.clientHeight || thumb.scrollWidth>thumb.clientWidth)){
        thumb.style.fontSize=--size+'px';
      }
    });
    const visible=new IntersectionObserver(([entry])=>{
      if(entry.isIntersecting)resize.observe(thumb);
      else resize.unobserve(thumb);
    },{rootMargin:'160px'});
    visible.observe(thumb);
    return()=>{visible.disconnect();resize.disconnect();};
  },[album.title,cover]);
  const pose=shelfColumn==null?undefined:SHELF_COVER_POSES[shelfColumn%SHELF_COVER_POSES.length];
  const style=pose?{'--shelf-cover-x':`${pose.x}px`,'--shelf-cover-y':`${pose.y}px`,'--shelf-cover-angle':`${pose.angle}deg`,'--shelf-cover-lean':`${pose.lean}deg`,'--shelf-cover-scale':pose.scale} as CSSProperties:undefined;
  return <div className="album-cover" ref={box} style={style}>
    <Thumb ini={album.ini} label={album.title} img={cover} size={160} onImageError={()=>{if(primaryCover)setFailedImage(primaryCover);}}/>
    <ArtworkRank rank={album.allTimeRank} change={album.allTimeChange} comparison={album.allTimeComparison}/>
  </div>;
}

export function PlaylistAlbumCovers({albums,open,continuous=false,shelf=false}:{albums:ReturnType<typeof playlistAlbums>['albums'];open:(id:string)=>void;continuous?:boolean;shelf?:boolean}) {
  const pageSize=MAC_DESKTOP?18:9;
  const shelfColumns=MAC_DESKTOP?5:3;
  const pages=continuous?[albums]:Array.from({length:Math.ceil(albums.length/pageSize)},(_,index)=>albums.slice(index*pageSize,index*pageSize+pageSize));
  const cover=(album:ReturnType<typeof playlistAlbums>['albums'][number],shelfColumn?:number)=>{
    const onTap=()=>open(albumId(album.artist,album.title));
    return <ShortcutTarget key={album.ak} entity={albumShortcut({...album,onTap})}>
      <button type="button" className="playlist-album-cover" onClick={onTap} aria-label={`Mở album: ${album.title} · ${album.artist}`} aria-description={`${album.title} · ${album.artist}`}>
        <Cover album={album} shelfColumn={shelfColumn}/>
      </button>
    </ShortcutTarget>;
  };
  return <div className={`playlist-album-pages${continuous?' is-continuous':''}${shelf?' is-shelf':''}`} role="region" aria-label="Best album" tabIndex={continuous?-1:0}>
    {shelf
      ? <div className="playlist-album-page is-shelf-page" role="group" aria-label={`${albums.length} album`}>
          {Array.from({length:Math.ceil(albums.length/shelfColumns)},(_,index)=>albums.slice(index*shelfColumns,index*shelfColumns+shelfColumns)).map((row,index)=><div className="playlist-album-shelf-row" data-cover-count={row.length} data-shelf-columns={shelfColumns} data-shelf-variant={index%SHELF_ROW_VARIANTS.length} style={shelfRowStyle(index)} role="group" aria-label={`Kệ ${index+1}`} key={index}>{row.map((album,column)=>cover(album,column))}</div>)}
        </div>
      : pages.map((page,index)=><div key={index} className="playlist-album-page" role="group" aria-label={continuous?`${albums.length} album`:`Trang ${index+1} / ${pages.length}`}>{page.map(cover)}</div>)}
  </div>;
}

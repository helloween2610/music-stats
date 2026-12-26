import {IOS_APP} from '@/config';
import {playlistMotionAsset} from '@/lib/playlist-motion';
import {useArtworkPreview} from './artwork-preview';
import { MAC_DESKTOP } from '@/config';
import {cloneElement,useEffect,useRef,useState,type ReactElement} from 'react';
import {longPress} from '@/lib/long-press';
import {dislikedPersistentIds} from '@/lib/song-visibility';
import type {Playlist} from '@/lib/playlists';
import type {Ctx} from '@/vm';
import {PlaylistShortcutSheet} from './shortcuts';

export function PlaylistMenuTarget({playlist,c,library=[],artwork={},tapMenu=false,children}:{playlist:Playlist;c:Ctx;library?:any[];artwork?:Record<string,string>;tapMenu?:boolean;children:ReactElement}) {
  const [open,setOpen]=useState(false);
  const preview=useArtworkPreview();
  const target=useRef<HTMLElement|null>(null);
  const hold=useRef(()=>{});hold.current=()=>{if(tapMenu&&preview.show(target.current,IOS_APP?'':playlistMotionAsset(playlist)))return;setOpen(true);};
  const gesture=useRef<ReturnType<typeof longPress>>();
  if(!gesture.current)gesture.current=longPress(()=>hold.current());
  useEffect(()=>{
    const cancel=()=>gesture.current?.cancel();
    window.addEventListener('scroll',cancel,true);
    return()=>{cancel();window.removeEventListener('scroll',cancel,true);};
  },[]);
  return <>{cloneElement(children,{
    'aria-haspopup':'dialog',
    className:[children.props.className,'playlist-menu-target'].filter(Boolean).join(' '),
    onDragStart:(e:React.DragEvent)=>e.preventDefault(),
    onPointerDown:(e:React.PointerEvent)=>{target.current=e.currentTarget as HTMLElement;if((tapMenu||!MAC_DESKTOP)&&e.isPrimary&&e.button===0)gesture.current?.start(e.clientX,e.clientY);else gesture.current?.cancel();},
    onPointerMove:(e:React.PointerEvent)=>gesture.current?.move(e.clientX,e.clientY),
    onPointerUp:()=>gesture.current?.end(),onPointerCancel:()=>gesture.current?.cancel(),onPointerLeave:()=>gesture.current?.cancel(),
    onClick:tapMenu?()=>setOpen(true):children.props.onClick,
    onClickCapture:(e:React.MouseEvent)=>{if(gesture.current?.consumeClick()){e.preventDefault();e.stopPropagation();}},
    onContextMenu:(e:React.MouseEvent)=>{e.preventDefault();e.stopPropagation();gesture.current?.blockClick();if(!MAC_DESKTOP&&tapMenu&&preview.show(e.currentTarget as HTMLElement,IOS_APP?'':playlistMotionAsset(playlist)))return;setOpen(true);},
    onKeyDown:(e:React.KeyboardEvent)=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){e.preventDefault();setOpen(true);}},
  })}{preview.modal}{open&&<PlaylistShortcutSheet library={library} canBack={false} playlist={playlist} c={c} artwork={artwork} excludedIds={dislikedPersistentIds(library)} back={()=>setOpen(false)} close={()=>setOpen(false)}/>}</>;
}

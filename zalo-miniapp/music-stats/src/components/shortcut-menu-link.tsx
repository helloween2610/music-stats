import { useEffect, useRef, type ReactNode } from 'react';
import { longPress } from '@/lib/long-press';

export function ShortcutMenuLink({children,disabled,onOpen,onMenu,className}:{children:ReactNode;disabled?:boolean;onOpen:()=>void;onMenu:()=>void;className?:string}) {
  const latest=useRef(onMenu);latest.current=onMenu;
  const gesture=useRef<ReturnType<typeof longPress>>();
  if(!gesture.current)gesture.current=longPress(()=>latest.current());
  useEffect(()=>()=>gesture.current?.cancel(),[]);
  return <button type="button" className={className} disabled={disabled} data-menu-link aria-haspopup="dialog"
    onPointerDown={e=>{if(e.isPrimary&&e.button===0)gesture.current!.start(e.clientX,e.clientY);}}
    onPointerMove={e=>gesture.current!.move(e.clientX,e.clientY)}
    onPointerUp={()=>gesture.current!.end()}
    onPointerCancel={()=>gesture.current!.cancel()}
    onPointerLeave={()=>gesture.current!.cancel()}
    onBlur={()=>gesture.current!.cancel()}
    onClick={e=>{e.preventDefault();e.stopPropagation();if(!gesture.current!.consumeClick())onOpen();}}
    onContextMenu={e=>{e.preventDefault();e.stopPropagation();gesture.current!.blockClick();onMenu();}}
    onKeyDown={e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();onMenu();}}}>
    {children}
  </button>;
}

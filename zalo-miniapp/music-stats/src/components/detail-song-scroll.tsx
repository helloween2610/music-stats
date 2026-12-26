import {useLayoutEffect, useRef, type ReactNode} from 'react';

/** Bound only the Mac library song pane; mobile and catalog layouts stay in flow. */
export function DetailSongScroll({children}:{children:ReactNode}) {
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const node=ref.current;
    if(!node?.closest('.mac-ipad-content'))return;
    const page=node.closest<HTMLElement>('.sc');
    const sync=()=>{
      const top=node.getBoundingClientRect().top+(page?.scrollTop || 0);
      const bottom=page ? Math.min(window.innerHeight,page.getBoundingClientRect().bottom) : window.innerHeight;
      const height=`${Math.max(80,bottom-top-16)}px`;
      if(node.style.maxHeight!==height)node.style.maxHeight=height;
    };
    sync();
    const observer=new ResizeObserver(sync);
    if(node.parentElement)observer.observe(node.parentElement);
    const layout=node.closest('.interface-detail-layout');
    if(layout)observer.observe(layout);
    window.addEventListener('resize',sync);
    return()=>{observer.disconnect();window.removeEventListener('resize',sync);};
  },[]);
  return <div ref={ref} className="detail-song-scroll">{children}</div>;
}

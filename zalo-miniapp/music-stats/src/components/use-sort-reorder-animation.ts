import { useCallback, useLayoutEffect, useRef } from 'react';

export function useSortReorderAnimation<T>(sortValue:T) {
  const containerRef=useRef<HTMLDivElement>(null);
  const positions=useRef<Map<string,DOMRect[]>|null>(null);
  const previousSort=useRef(sortValue);

  const capture=useCallback(()=>{
    const captured=new Map<string,DOMRect[]>();
    containerRef.current?.querySelectorAll<HTMLElement>('[data-shortcut-key]').forEach(row=>{
      row.getAnimations?.().forEach(animation=>animation.cancel());
      row.style.transform='';
      const key=row.dataset.shortcutKey||'';
      captured.set(key,[...(captured.get(key)||[]),row.getBoundingClientRect()]);
    });
    positions.current=captured;
  },[]);

  useLayoutEffect(()=>{
    if(previousSort.current===sortValue)return;
    previousSort.current=sortValue;
    const before=positions.current;
    positions.current=null;
    if(!before)return;
    const vh=typeof window!=='undefined'?window.innerHeight:900;
    const stickyEl=containerRef.current?.closest('.screen-foreground')?.querySelector<HTMLElement>('.ranking-controls-sticky');
    const clipTop=stickyEl?Math.max(0,stickyEl.getBoundingClientRect().bottom):0;
    const isIOS=typeof document!=='undefined'&&document.body.classList.contains('ios-app');
    const seen=new Map<string,number>();
    containerRef.current?.querySelectorAll<HTMLElement>('[data-shortcut-key]').forEach(row=>{
      const key=row.dataset.shortcutKey||'';
      const index=seen.get(key)||0;
      seen.set(key,index+1);
      const previous=before.get(key)?.[index];
      if(!previous)return;
      const current=row.getBoundingClientRect();
      const offsetX=previous.left-current.left,offsetY=previous.top-current.top;
      if((Math.abs(offsetX)<1&&Math.abs(offsetY)<1)||typeof row.animate!=='function')return;
      // Skip rows behind the sticky header, outside the viewport, or jumping across more
      // than one viewport so offscreen/occluded rows never flash through the iOS header.
      if((previous.bottom<=clipTop&&current.bottom<=clipTop)||(previous.top>vh&&current.top>vh)||Math.abs(offsetY)>vh)return;
      if(isIOS&&(previous.top<clipTop||current.top<clipTop))return;
      row.getAnimations?.().forEach(animation=>animation.cancel());
      const animation=row.animate(
        [{transform:`translate(${offsetX}px,${offsetY}px)`},{transform:'translate(0,0)'}],
        {duration:280,easing:'cubic-bezier(.2,.7,.2,1)'},
      );
      // WebKit can retain the last compositor transform after a multi-column
      // FLIP animation. Explicitly clear it so Top Song and playlist rows land
      // on their grid coordinates instead of remaining visually offset.
      animation.addEventListener('finish',()=>{row.style.transform='';},{once:true});
      animation.addEventListener('cancel',()=>{row.style.transform='';},{once:true});
    });
  },[sortValue]);

  return {containerRef,capture};
}

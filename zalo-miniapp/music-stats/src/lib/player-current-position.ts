// Auto-alignment only: history remains in the scroll flow and manual scrolling is untouched.
export function reserveCurrentScrollSpace(container:HTMLElement,current:HTMLElement|null) {
  const tail=container.querySelector<HTMLElement>('.native-player-scroll-tail');
  if(!current||!tail||container.clientHeight<=0)return;
  const hero=current.querySelector<HTMLElement>('.native-player-hero')||current;
  const currentTop=hero.getBoundingClientRect().top-container.getBoundingClientRect().top+container.scrollTop;
  const contentEnd=container.scrollHeight-tail.getBoundingClientRect().height;
  // A short/empty upcoming queue must not clamp the current track below mid-screen.
  tail.style.height=`${Math.max(0,currentTop+container.clientHeight/2-contentEnd)}px`;
}
export function keepCurrentAboveMidpoint(container:HTMLElement,current:HTMLElement|null) {
  if(!current||container.clientHeight<=0)return;
  const hero=current.querySelector<HTMLElement>('.native-player-hero')||current;
  const limit=container.getBoundingClientRect().top+container.clientHeight/2;
  const excess=hero.getBoundingClientRect().top-limit;
  if(excess>0)container.scrollTop+=excess;
}

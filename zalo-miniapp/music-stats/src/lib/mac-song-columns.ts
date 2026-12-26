const selector='.song-list,.playlist-song-list,.artist-song-list,.web-song-grid,.web-song-list,.screen-recent > .card,.rising-song-month';

const setStyle=(element:HTMLElement,name:string,value:string)=>{
  if(element.style.getPropertyValue(name)===value)return;
  if(value)element.style.setProperty(name,value);
  else element.style.removeProperty(name);
};

export function balanceSongList(list:HTMLElement) {
  const children=Array.from(list.children) as HTMLElement[];
  const excluded=!!list.closest('.screen-trend,.web-dashboard,.playlist-detail-tracks,.album-track-list-column,.artist-library-layout .artist-detail-songs');
  const items=excluded?[]:children.filter(child=>child.matches('.row.song-row')||!!child.querySelector('.row.song-row'));
  const eligible=new Set(items);
  for(const child of children){
    if(eligible.has(child))continue;
    setStyle(child,'--song-grid-column','');
    setStyle(child,'--song-grid-row','');
  }
  if(!items.length){
    if(list.dataset.balancedSongColumns)delete list.dataset.balancedSongColumns;
    setStyle(list,'--song-grid-rows','');
    return;
  }
  if(list.dataset.balancedSongColumns!=='true')list.dataset.balancedSongColumns='true';
  const capped=items.length>45;
  const columns=capped?Math.ceil(items.length/15):3;
  const rows=capped?15:Math.ceil(items.length/columns);
  items.forEach((item,index)=>{
    setStyle(item,'--song-grid-column',String(Math.floor(index/rows)+1));
    setStyle(item,'--song-grid-row',String(index%rows+1));
  });
  setStyle(list,'--song-grid-rows',String(rows));
}

export function observeSongColumns(root:HTMLElement) {
  const dirty=new Set<HTMLElement>();
  let frame=0;
  const collect=(node:Element)=>{
    if(node.matches(selector))dirty.add(node as HTMLElement);
    node.querySelectorAll<HTMLElement>(selector).forEach(list=>dirty.add(list));
  };
  const flush=()=>{
    frame=0;
    for(const list of dirty)if(root.contains(list))balanceSongList(list);
    dirty.clear();
  };
  collect(root);
  flush();
  const observer=new MutationObserver(records=>{
    for(const record of records){
      // Only ancestors of the changed subtree and newly inserted lists can
      // need balancing. Artwork/text changes cannot dirty unrelated lists.
      let parent=record.target instanceof Element?record.target:record.target.parentElement;
      while(parent&&parent!==root){
        if(parent.matches(selector))dirty.add(parent as HTMLElement);
        parent=parent.parentElement;
      }
      record.addedNodes.forEach(node=>{if(node instanceof Element)collect(node);});
    }
    if(dirty.size&&!frame)frame=requestAnimationFrame(flush);
  });
  observer.observe(root,{childList:true,subtree:true});
  return()=>{observer.disconnect();cancelAnimationFrame(frame);dirty.clear();};
}

export const APP_SCROLL_OWNER_SELECTOR='.sc:not(.screen-player),.shortcut-sheet,.notification-popup-scroll,.detail-song-scroll,[data-balanced-song-columns="true"]';

// Shared display-only lookup for titles rendered outside the screen provider
// (for example the sidebar's playback menu). No persistence or per-title fetch.
let current:ReadonlyMap<string,number>=new Map();
const listeners=new Set<()=>void>();
export const readPlaylistTitleAverages=()=>current;
export const subscribePlaylistTitleAverages=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};
export function publishPlaylistTitleAverages(next:ReadonlyMap<string,number>){
  if(next===current||next.size===current.size&&[...next].every(([id,avg])=>current.get(id)===avg))return;
  current=next;listeners.forEach(listener=>listener());
}

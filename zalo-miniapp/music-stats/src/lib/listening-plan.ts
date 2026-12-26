export type ListeningPlanItem={kind:'song'|'album'|'playlist';id?:string;title:string;artist?:string;album?:string;applePid?:string;image?:string;storeId?:string;catalogUrl?:string;outsideLibrary?:boolean;durationSeconds?:number;addedAt?:string};
const storageKey='stats.listening-plan.v1',eventName='stats:listening-plan';
let cache:ListeningPlanItem[]|undefined;
export const listeningPlanKey=(item:ListeningPlanItem)=>JSON.stringify([item.kind,item.kind==='playlist'?item.id:item.kind==='song'&&item.applePid?item.applePid.toUpperCase():[item.artist||'',item.title,...(item.kind==='song'?[item.album||'']:[])]]);
export function listeningPlanSnapshot():ListeningPlanItem[]{
  if(!cache){try{const rows=JSON.parse(localStorage.getItem(storageKey)||'[]');cache=Array.isArray(rows)?rows.filter(row=>row&&['song','album','playlist'].includes(row.kind)&&typeof row.title==='string'):[];}catch{cache=[];}}
  return cache!;
}
export function subscribeListeningPlan(listener:()=>void){
  const external=(event:StorageEvent)=>{if(event.key===storageKey){cache=undefined;listener();}};
  window.addEventListener(eventName,listener);window.addEventListener('storage',external);
  return()=>{window.removeEventListener(eventName,listener);window.removeEventListener('storage',external);};
}
export function toggleListeningPlan(item:ListeningPlanItem){
  const rows=listeningPlanSnapshot(),key=listeningPlanKey(item),exists=rows.some(row=>listeningPlanKey(row)===key);
  const next=exists?rows.filter(row=>listeningPlanKey(row)!==key):[{...item,addedAt:new Date().toISOString()},...rows];
  localStorage.setItem(storageKey,JSON.stringify(next));cache=next;window.dispatchEvent(new Event(eventName));return !exists;
}

export function removeListeningPlanKeys(keys:ReadonlySet<string>) {
  const rows=listeningPlanSnapshot(),next=rows.filter(row=>!keys.has(listeningPlanKey(row)));
  if(next.length===rows.length)return;
  localStorage.setItem(storageKey,JSON.stringify(next));cache=next;window.dispatchEvent(new Event(eventName));
}

/** Add-only bulk action: already saved songs must never be toggled off. */
export function addListeningPlanItems(items:ListeningPlanItem[]) {
  const current=listeningPlanSnapshot(),keys=new Set(current.map(listeningPlanKey));
  const added=items.filter(item=>{const key=listeningPlanKey(item);if(keys.has(key))return false;keys.add(key);return true;}).map(item=>({...item,addedAt:new Date().toISOString()}));
  if(!added.length)return 0;
  cache=[...added,...current];localStorage.setItem(storageKey,JSON.stringify(cache));window.dispatchEvent(new Event(eventName));return added.length;
}

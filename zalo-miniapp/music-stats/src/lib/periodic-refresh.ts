import {rankingAutomaticEpoch} from './ranking-refresh';
/** Persist successful reads, not attempts: an offline/failed window stays due. */
export function windowRefreshGate(key:string,storage?:Pick<Storage,'getItem'|'setItem'>,now:()=>number=Date.now,epoch:()=>number=rankingAutomaticEpoch) {
  if(!storage)try{storage=window.localStorage;}catch{}
  let completed=0;
  try{completed=Number(storage?.getItem(key))||0;}catch{}
  return {
    due:()=>completed<epoch(),
    complete:()=>{completed=now();try{storage?.setItem(key,String(completed));}catch{}},
  };
}

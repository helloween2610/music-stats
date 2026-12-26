import { useSyncExternalStore } from 'react';

type Listener=()=>void;
const listeners=new Set<Listener>();
let wired=false;
let online=typeof navigator==='undefined'||navigator.onLine!==false;

const refresh=()=>{
  const next=typeof navigator==='undefined'||navigator.onLine!==false;
  if(next===online)return;
  online=next;
  for(const listener of listeners)listener();
};

const wire=()=>{
  if(wired||typeof window==='undefined')return;
  wired=true;
  window.addEventListener('online',refresh);
  window.addEventListener('offline',refresh);
};

export function subscribeNetworkOnline(listener:Listener){
  wire();
  listeners.add(listener);
  return()=>listeners.delete(listener);
}

export const networkOnlineSnapshot=()=>online;
export const networkOnlineServerSnapshot=()=>true;

/** One shared browser listener feeds every row; no per-row bridge or window scan. */
export function useNetworkOnline(){
  return useSyncExternalStore(subscribeNetworkOnline,networkOnlineSnapshot,networkOnlineServerSnapshot);
}

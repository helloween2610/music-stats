import {useEffect,useSyncExternalStore} from 'react';
import {loadNASWaveformInventory} from './ios-bridge';
export type FileTrack={title?:string;artist?:string;album?:string;originalAlbum?:string};
export const fileTrackKey=(track:FileTrack)=>[track.title,track.artist,track.originalAlbum||track.album].map(value=>(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/đ/g,'d').replace(/[^\p{L}\p{N}]+/gu,' ').trim()).join('\u001f');
let available=new Set<string>();
let loadedAt=0;
let pending:Promise<void>|undefined;
const listeners=new Set<()=>void>();
export function refreshSongFileAvailability(force=false){
  if(pending)return pending;
  if(!force&&loadedAt&&Date.now()-loadedAt<300000)return Promise.resolve();
  pending=loadNASWaveformInventory(true).then(({links})=>{
    available=new Set(links.map(fileTrackKey));
    loadedAt=Date.now();listeners.forEach(listener=>listener());
  }).catch(()=>{loadedAt=Date.now();}).finally(()=>{pending=undefined;});
  return pending;
}
export const hasSongFile=(track:FileTrack)=>!!track.title&&!!track.artist&&available.has(fileTrackKey(track));
const refreshVisible=()=>{if(!document.hidden)void refreshSongFileAvailability();};
const subscribe=(listener:()=>void)=>{
  if(!listeners.size)document.addEventListener('visibilitychange',refreshVisible);
  listeners.add(listener);
  return ()=>{listeners.delete(listener);if(!listeners.size)document.removeEventListener('visibilitychange',refreshVisible);};
};
export function useSongFileAvailable(track:FileTrack){
  const found=useSyncExternalStore(subscribe,()=>hasSongFile(track),()=>false);
  useEffect(()=>{void refreshSongFileAvailability();},[]);
  return found;
}

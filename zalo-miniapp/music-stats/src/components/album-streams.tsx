import {useEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {API_BASE,API_TOKEN} from '@/config';
export type StreamTrack={title:string;artist:string;album:string;durationSeconds:number;trackId?:string;appleCatalogId?:string};
type Snapshot=StreamTrack&{status:string;streams?:number;below1000?:boolean;updatedAt?:string};
const fold=(s:string)=>s.normalize('NFC').toLowerCase().replace(/\s+/g,' ').trim();
export const streamRowKey=(q:Pick<StreamTrack,'title'|'artist'|'album'>)=>JSON.stringify([fold(q.artist),fold(q.title.replace(/\s+\d+\.\d+(?=\s*(?:\(|$))/g,'')),fold(q.album)]);
async function request(path:string,signal:AbortSignal){
 const r=await fetch(API_BASE+path,{headers:{Authorization:'Bearer '+API_TOKEN},signal});
 if(!r.ok)throw Object.assign(new Error(r.status===503?'Nguồn streams chưa sẵn sàng hoặc đã giới hạn truy cập.':'Chưa tải được streams.'),{retryAfter:Number(r.headers.get('Retry-After'))||0});
 return r.json();
}
export function useAlbumStreams(artist:string,album:string,notify:(s:string)=>void,scope=''){
 const [values,setValues]=useState<Record<string,Snapshot>>({}),[attempted,setAttempted]=useState<Set<string>>(new Set()),[progress,setProgress]=useState('');
 const [visible,setVisible]=useState(false);
 const active=useRef<AbortController|null>(null),generation=useRef(0);
 useEffect(()=>{
  const gen=++generation.current;active.current?.abort();active.current=null;setValues({});setAttempted(new Set());setProgress('');setVisible(false);
  const controller=new AbortController();
  void request(artist&&album?'/discovery/spotify-streams/album?'+new URLSearchParams({artist,album}):'/discovery/spotify-streams/saved',controller.signal).then(data=>{
   publishSaved(data.rows||[]);
   if(gen===generation.current&&!controller.signal.aborted)setValues(previous=>({...Object.fromEntries((data.rows||[]).map((r:Snapshot)=>[streamRowKey(r),r])),...previous}));
  }).catch(()=>{});
  return()=>{controller.abort();active.current?.abort();generation.current++;};
 },[artist,album,scope]);
 const pull=async(tracks:StreamTrack[])=>{
  setVisible(true);
  if(active.current)return;
  const controller=new AbortController();active.current=controller;const gen=generation.current;
  const unique=[...new Map(tracks.map(q=>[streamRowKey(q),q])).values()];let found=0,missing=0,failed=0;
  try{
   for(let i=0;i<unique.length;i++){
    if(controller.signal.aborted||gen!==generation.current)return;
    const q=unique[i],k=streamRowKey(q);setProgress(`${i+1}/${unique.length}`);
    if(values[k]?.status==='found'){found++;continue;}
    if(!q.title||!q.artist||!q.album||!q.durationSeconds){missing++;setAttempted(p=>new Set([...p,k]));continue;}
    const params=new URLSearchParams({title:q.title,artist:q.artist,album:q.album,durationSeconds:String(q.durationSeconds),pull:'1'});
    if(q.trackId&&/^TR\d+$/.test(q.trackId))params.set('trackId',q.trackId);
    if(q.appleCatalogId)params.set('appleCatalogId',q.appleCatalogId);
    let result:Snapshot;
    try{result=await request('/discovery/spotify-streams?'+params,controller.signal);}
    catch(e){
     if(controller.signal.aborted||(e as {retryAfter?:number})?.retryAfter!>=3600)throw e;
     failed++;setAttempted(p=>new Set([...p,k]));
     await new Promise(resolve=>setTimeout(resolve,2200));continue;
    }
    if(controller.signal.aborted||gen!==generation.current)return;
    setAttempted(p=>new Set([...p,k]));
    if(result.status==='found'){publishSaved([{...q,...result}]);found++;setValues(p=>({...p,[k]:result}));}else missing++;
    if(i<unique.length-1)await new Promise<void>(resolve=>{const timer=setTimeout(resolve,2200);controller.signal.addEventListener('abort',()=>{clearTimeout(timer);resolve();},{once:true});});
   }
   if(!controller.signal.aborted)notify(`Đã lưu streams ${found}/${unique.length} bài${missing?`; ${missing} bài chưa xác định được bản thu`:''}${failed?`; ${failed} bài lỗi kết nối, có thể nhấn lại để thử`:''}.`);
  }catch(e){if(!controller.signal.aborted)notify(e instanceof Error?e.message:'Chưa tải được streams.');}
  finally{if(active.current===controller){active.current=null;if(gen===generation.current)setProgress('');}}
 };
 const toggle=(tracks:StreamTrack[])=>{if(visible)setVisible(false);else void pull(tracks);};
 const metric=(q:StreamTrack)=>{
  if(!visible)return null;
  const k=streamRowKey(q),v=values[k];
  if(!v&&!attempted.has(k))return null;
  return <div className="album-stream-metric num" aria-label={v?`Spotify streams: ${v.below1000?'dưới 1.000':v.streams?.toLocaleString('vi-VN')}`:'Chưa tìm được streams của đúng bản thu'}>
   <strong>{v?(v.below1000?'<1.000':v.streams?.toLocaleString('vi-VN')):'—'}</strong>
  </div>;
 };
 return {pull,toggle,visible,setVisible,metric,progress,values,count:(q:StreamTrack)=>values[streamRowKey(q)]?.streams??-1};
}

// One shared, read-only saved-snapshot request for all visible queue rows.
let savedSnapshots:Record<string,Snapshot>={};
const savedListeners=new Set<()=>void>();
let savedRequest:Promise<void>|null=null;
let savedReadAt=0;
function publishSaved(rows:Snapshot[]){
 const found=rows.filter(row=>row.status==='found');
 if(!found.length)return;
 savedSnapshots={...savedSnapshots,...Object.fromEntries(found.map(row=>[streamRowKey(row),row]))};
 savedListeners.forEach(listener=>listener());
}
function readSaved(){
 if(savedRequest||Date.now()-savedReadAt<60000)return;
 savedReadAt=Date.now();
 savedRequest=request('/discovery/spotify-streams/saved',new AbortController().signal)
  .then(data=>publishSaved(data.rows||[])).catch(()=>{}).finally(()=>{savedRequest=null;});
}
const subscribeSaved=(listener:()=>void)=>{savedListeners.add(listener);return()=>{savedListeners.delete(listener);};};
export function SavedQueueStreams({track,fallback}:{track:StreamTrack;fallback:ReactNode}){
 const values=useSyncExternalStore(subscribeSaved,()=>savedSnapshots);
 useEffect(()=>{readSaved();window.addEventListener('focus',readSaved);return()=>window.removeEventListener('focus',readSaved);},[]);
 const value=values[streamRowKey(track)];
 if(!value || (track.durationSeconds>0 && value.durationSeconds>0 && Math.abs(track.durationSeconds-value.durationSeconds)>3) || (!value.below1000 && !Number.isFinite(value.streams)))return <>{fallback}</>;
 const label=value.below1000?'<1.000':value.streams!.toLocaleString('vi-VN');
 return <span className="album-stream-metric num" aria-label={`Spotify streams: ${label}`}><strong>{label}</strong></span>;
}

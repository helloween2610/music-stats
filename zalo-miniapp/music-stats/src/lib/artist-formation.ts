import {LastGoodStore} from './last-good';
import {registerOfflineStore} from './offline-snapshot';
import {formationEvidence,normal,resolveArtistFormation,type FormationArtist,type ArtistFormation} from './artist-formation-resolver';
export type {FormationArtist,ArtistFormation} from './artist-formation-resolver';
let storage:Storage|undefined;
try{storage=window.localStorage;}catch{}
const cache=new LastGoodStore('stats:artist-formation:v1',storage,500_000);
const listeners=new Set<()=>void>();
const notify=()=>listeners.forEach(fn=>fn());
registerOfflineStore('artist-formation',cache,notify);
export const subscribeFormation=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};};
const key=(a:FormationArtist)=>JSON.stringify([normal(a.name),[...new Set(a.albums.map(normal))].sort()]);
export const readFormation=(a:FormationArtist):ArtistFormation|null=>{const evidence=formationEvidence(a);return evidence?cache.get(key(evidence))?.data?.formation||null:null;};
const pending=new Map<string,Promise<void>>();
const retryAfter=new Map<string,number>();
let queue:Promise<unknown>=Promise.resolve(),lastRequest=0;
const json=(url:string):Promise<any>=>{
  const task=queue.then(async()=>{
    const wait=1100-(Date.now()-lastRequest);if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
    if(typeof navigator!=='undefined'&&!navigator.onLine)throw Error('offline');
    lastRequest=Date.now();
    const response=await fetch(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error(`MusicBrainz ${response.status}`);
    return response.json();
  });queue=task.catch(()=>{});return task;
};
export function loadFormation(a:FormationArtist):Promise<void>{
  const evidence=formationEvidence(a);
  if(!evidence)return Promise.resolve();
  a=evidence;
  if((typeof navigator!=='undefined'&&!navigator.onLine))return Promise.resolve();
  const k=key(a),saved=cache.get(k);
  if(saved&&Date.now()-saved.at<30*86400_000)return Promise.resolve();
  if(pending.has(k))return pending.get(k)!;
  if(Date.now()<(retryAfter.get(k)||0))return Promise.resolve();
  const task=resolveArtistFormation(a,json).then(formation=>{cache.set(k,{formation});notify();}).catch(()=>{retryAfter.set(k,Date.now()+300_000);/* Preserve last good offline evidence. */}).finally(()=>pending.delete(k));
  pending.set(k,task);return task;
}

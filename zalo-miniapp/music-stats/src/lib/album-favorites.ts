import {API_BASE,API_TOKEN} from '@/config';
import {getFresh,postJson} from './api';
import {cacheScope} from './last-good';
import {canonicalAlbum} from './album-groups';
import {albumFavoriteKey,mergeAlbumFavorites,type AlbumFavorite} from '../../../../shared/album-favorites';
const key=cacheScope(API_BASE,API_TOKEN)+':album-favorites-v1',pendingKey=key+':pending',event='stats:album-favorites';
const read=(k:string)=>{try{return JSON.parse(localStorage.getItem(k)||'[]');}catch{return [];}};
let cache:AlbumFavorite[]|undefined,flight:Promise<void>|undefined,lastSyncedAt=0;
const SYNC_COOLDOWN_MS=5000;
export const albumFavoritesSnapshot=()=>cache??(cache=mergeAlbumFavorites(read(key)));
function apply(rows:unknown){const next=mergeAlbumFavorites(albumFavoritesSnapshot(),rows);if(JSON.stringify(next)===JSON.stringify(cache))return;localStorage.setItem(key,JSON.stringify(next));cache=next;window.dispatchEvent(new Event(event));}
export function subscribeAlbumFavorites(listener:()=>void){
 const external=(e:StorageEvent)=>{if(e.key===key){cache=undefined;listener();}};
 window.addEventListener(event,listener);window.addEventListener('storage',external);
 return()=>{window.removeEventListener(event,listener);window.removeEventListener('storage',external);};
}
const identity=(artist:string,title:string)=>albumFavoriteKey(artist,canonicalAlbum(artist,title));
export const isAlbumFavorite=(artist:string,title:string)=>albumFavoritesSnapshot().some(r=>r.value&&identity(r.artist,r.title)===identity(artist,title));
export function toggleAlbumFavorite(artist:string,title:string,image?:string){
 const id=identity(artist,title),previous=albumFavoritesSnapshot().find(r=>identity(r.artist,r.title)===id);
 const row:AlbumFavorite={artist,title:canonicalAlbum(artist,title),image,value:!previous?.value,updatedAt:Math.max(Date.now(),(previous?.updatedAt||0)+1),commandId:crypto.randomUUID()};
 localStorage.setItem(pendingKey,JSON.stringify(mergeAlbumFavorites(read(pendingKey),[row])));apply([row]);void syncAlbumFavorites(true);return row.value;
}
export function syncAlbumFavorites(force=false){
 if(typeof navigator!=='undefined'&&navigator.onLine===false)return Promise.resolve();
 if(flight)return flight;
 const hasPending=mergeAlbumFavorites(read(pendingKey)).length>0;
 if(!force&&!hasPending&&Date.now()-lastSyncedAt<SYNC_COOLDOWN_MS)return Promise.resolve();
 flight=(async()=>{
  while(true){
   const row=mergeAlbumFavorites(read(pendingKey))[0];if(!row)break;
   const response=await postJson('/settings/album-favorites',row,{timeoutMs:10000});
   if(response.status!==200||!response.data?.row)throw new Error('Favorite sync pending');
   apply([response.data.row]);
   // Clear only this acknowledged command; retain an edit made while sending.
   localStorage.setItem(pendingKey,JSON.stringify(mergeAlbumFavorites(read(pendingKey)).filter(r=>r.commandId!==row.commandId)));
  }
  const response=await getFresh('/settings/album-favorites');apply(response?.rows||[]);
  lastSyncedAt=Date.now();
 })().catch(()=>{}).finally(()=>{flight=undefined;});return flight;
}
if(typeof window!=='undefined'){
 window.addEventListener('focus',()=>{void syncAlbumFavorites();});
 window.addEventListener('online',()=>{void syncAlbumFavorites(true);});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void syncAlbumFavorites();});
}

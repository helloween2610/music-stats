import {peekPlaylistSnapshot} from './playlists';
import {API_BASE,API_TOKEN} from '@/config';
import {getFresh,postJson} from './api';
import {cacheScope} from './last-good';
import {canonicalAlbum} from './album-groups';
import {randomCollectionKey,mergeRandomPreferences,type RandomPlaybackPreference,type RandomCollection} from '../../../../shared/random-playback';
const key=cacheScope(API_BASE,API_TOKEN)+':random-playback-v1',pendingKey=key+':pending',event='stats:random-playback';
const read=(k:string)=>{try{return JSON.parse(localStorage.getItem(k)||'[]');}catch{return [];}};
let cache:RandomPlaybackPreference[]|undefined,flight:Promise<void>|undefined,lastSyncedAt=0;
const SYNC_COOLDOWN_MS=5000;
export const randomPlaybackSnapshot=()=>cache??(cache=mergeRandomPreferences(read(key)));
function apply(rows:unknown){const next=mergeRandomPreferences(randomPlaybackSnapshot(),rows);if(JSON.stringify(next)===JSON.stringify(cache))return;localStorage.setItem(key,JSON.stringify(next));cache=next;window.dispatchEvent(new Event(event));}
export function subscribeRandomPlayback(listener:()=>void){
 const external=(e:StorageEvent)=>{if(e.key===key){cache=undefined;listener();}};
 window.addEventListener(event,listener);window.addEventListener('storage',external);
 return()=>{window.removeEventListener(event,listener);window.removeEventListener('storage',external);};
}
export const randomPlaybackIdentity=(item:RandomCollection)=>({...item,...(item.kind==='album'?{title:canonicalAlbum(item.artist||'',item.title)}:{})});
const isCollectPlaylistDefault=(item:RandomCollection)=>item.kind==='playlist'&&/collect/i.test(String(item.title||''));
export const isRandomShuffle=(item:RandomCollection)=>{
 const saved=randomPlaybackSnapshot().find(r=>randomCollectionKey(r)===randomCollectionKey(randomPlaybackIdentity(item)));
 if(saved)return saved.shuffle;
 if(item.kind!=='playlist'||isCollectPlaylistDefault(item))return false;
 const playlist=peekPlaylistSnapshot()?.playlists.find(p=>item.id?p.id===item.id:p.name===item.title);
 return !!playlist&&[playlist.folder,playlist.path].some(value=>(value||'').split('/').some(part=>part.trim().toUpperCase()==='00_COLLECTION'));
};
export const isOldestFirst=(item:RandomCollection)=>{
 const saved=randomPlaybackSnapshot().find(r=>randomCollectionKey(r)===randomCollectionKey(randomPlaybackIdentity(item)));
 return saved?.oldestFirst===true;
};
export const isOneSongPerArtist=(item:RandomCollection)=>{
 const saved=randomPlaybackSnapshot().find(r=>randomCollectionKey(r)===randomCollectionKey(randomPlaybackIdentity(item)));
 if(saved)return saved.oneSongPerArtist===true;
 return isCollectPlaylistDefault(item);
};
export function toggleRandomShuffle(item:RandomCollection){
 const normalized=randomPlaybackIdentity(item),id=randomCollectionKey(normalized),previous=randomPlaybackSnapshot().find(r=>randomCollectionKey(r)===id);
 const row:RandomPlaybackPreference={...normalized,shuffle:!isRandomShuffle(item),oldestFirst:false,oneSongPerArtist:false,updatedAt:Math.max(Date.now(),(previous?.updatedAt||0)+1),commandId:crypto.randomUUID()};
 localStorage.setItem(pendingKey,JSON.stringify(mergeRandomPreferences(read(pendingKey),[row])));apply([row]);void syncRandomPlayback(true);return row.shuffle;
}
export function toggleOldestFirst(item:RandomCollection){
 const normalized=randomPlaybackIdentity(item),id=randomCollectionKey(normalized),previous=randomPlaybackSnapshot().find(r=>randomCollectionKey(r)===id);
 const row:RandomPlaybackPreference={...normalized,shuffle:false,oldestFirst:!isOldestFirst(item),oneSongPerArtist:false,updatedAt:Math.max(Date.now(),(previous?.updatedAt||0)+1),commandId:crypto.randomUUID()};
 localStorage.setItem(pendingKey,JSON.stringify(mergeRandomPreferences(read(pendingKey),[row])));apply([row]);void syncRandomPlayback(true);return row.oldestFirst===true;
}
export function toggleOneSongPerArtist(item:RandomCollection){
 const normalized=randomPlaybackIdentity(item),id=randomCollectionKey(normalized),previous=randomPlaybackSnapshot().find(r=>randomCollectionKey(r)===id);
 const row:RandomPlaybackPreference={...normalized,shuffle:false,oldestFirst:false,oneSongPerArtist:!isOneSongPerArtist(item),updatedAt:Math.max(Date.now(),(previous?.updatedAt||0)+1),commandId:crypto.randomUUID()};
 localStorage.setItem(pendingKey,JSON.stringify(mergeRandomPreferences(read(pendingKey),[row])));apply([row]);void syncRandomPlayback(true);return row.oneSongPerArtist===true;
}
export function syncRandomPlayback(force=false){
 if(typeof navigator!=='undefined'&&navigator.onLine===false)return Promise.resolve();
 if(flight)return flight;
 const hasPending=mergeRandomPreferences(read(pendingKey)).length>0;
 if(!force&&!hasPending&&Date.now()-lastSyncedAt<SYNC_COOLDOWN_MS)return Promise.resolve();
 flight=(async()=>{
  while(true){
   const row=mergeRandomPreferences(read(pendingKey))[0];if(!row)break;
   const response=await postJson('/settings/random-playback',row,{timeoutMs:10000});
   if(response.status!==200||!response.data?.row)throw new Error('Favorite sync pending');
   apply([response.data.row]);
   // Clear only this acknowledged command; retain an edit made while sending.
   localStorage.setItem(pendingKey,JSON.stringify(mergeRandomPreferences(read(pendingKey)).filter(r=>r.commandId!==row.commandId)));
  }
  const response=await getFresh('/settings/random-playback');apply(response?.rows||[]);
  lastSyncedAt=Date.now();
 })().catch(()=>{}).finally(()=>{flight=undefined;});return flight;
}
if(typeof window!=='undefined'){
 window.addEventListener('focus',()=>{void syncRandomPlayback();});
 window.addEventListener('online',()=>{void syncRandomPlayback(true);});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void syncRandomPlayback();});
}

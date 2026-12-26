import {cacheScope} from './last-good';
import {API_BASE,API_TOKEN} from '@/config';

export type SavedPlaylistCover={key:string;updatedAt:string;blob:Blob};
type StoredCover={key:string;updatedAt:string;bytes:ArrayBuffer;mime:string};
const databaseName=cacheScope(API_BASE,API_TOKEN)+':playlist-cover-blobs:v1';
const MAX_BYTES=32*1024*1024;
let opening:Promise<IDBDatabase|null>|undefined;
function database(){
  return opening??=(new Promise<IDBDatabase|null>(resolve=>{
    if(typeof indexedDB==='undefined'){resolve(null);return;}
    let settled=false;
    const finish=(db:IDBDatabase|null)=>{if(settled){db?.close();return;}settled=true;clearTimeout(timer);resolve(db);};
    const timer=setTimeout(()=>finish(null),2000);
    try{
      const request=indexedDB.open(databaseName,1);
      request.onupgradeneeded=()=>{request.result.createObjectStore('covers',{keyPath:'key'});};
      request.onsuccess=()=>finish(request.result);
      request.onerror=()=>finish(null);
      request.onblocked=()=>finish(null);
    }catch{finish(null);}
  }));
}
export async function readSavedPlaylistCovers():Promise<SavedPlaylistCover[]>{
  const db=await database();if(!db)return [];
  return new Promise(resolve=>{
    try{
      const request=db.transaction('covers','readonly').objectStore('covers').getAll();
      request.onsuccess=()=>resolve((request.result as StoredCover[]).filter(row=>typeof row.key==='string'&&typeof row.updatedAt==='string'&&row.bytes instanceof ArrayBuffer).map(row=>({key:row.key,updatedAt:row.updatedAt,blob:new Blob([row.bytes],{type:row.mime})})));
      request.onerror=()=>resolve([]);
    }catch{resolve([]);}
  });
}
export async function savePlaylistCover(row:SavedPlaylistCover):Promise<void>{
  if(row.blob.size>MAX_BYTES)return;
  const db=await database();if(!db)return;
  let stored:StoredCover;
  try{stored={key:row.key,updatedAt:row.updatedAt,bytes:await row.blob.arrayBuffer(),mime:row.blob.type};}catch{return;}
  await new Promise<void>(resolve=>{
    try{
      const tx=db.transaction('covers','readwrite'),store=tx.objectStore('covers');
      tx.oncomplete=()=>resolve();tx.onerror=()=>resolve();tx.onabort=()=>resolve();
      store.put(stored);
      const request=store.getAll();
      request.onsuccess=()=>{
        const rows=(request.result as StoredCover[]).sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt));
        let bytes=rows.reduce((total,item)=>total+(item.bytes?.byteLength||0),0);
        for(const item of rows){if(bytes<=MAX_BYTES)break;if(item.key===row.key)continue;store.delete(item.key);bytes-=item.bytes.byteLength;}
      };
    }catch{resolve();}
  });
}
export async function removeSavedPlaylistCover(key:string):Promise<void>{
  const db=await database();if(!db)return;
  await new Promise<void>(resolve=>{
    try{const tx=db.transaction('covers','readwrite');tx.oncomplete=()=>resolve();tx.onerror=()=>resolve();tx.onabort=()=>resolve();tx.objectStore('covers').delete(key);}catch{resolve();}
  });
}

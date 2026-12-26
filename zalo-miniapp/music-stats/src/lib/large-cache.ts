// Disposable response/display caches only. Never route preferences or outboxes.
export function isLargeCacheKey(key:string) {
  return ['stats:native-player-semantics:v1','stats:playlist-derived-window:v1','music-stats:playlist-canonical-ranks:v1','stats:artist-formation:v1'].includes(key)
    || /^music-stats:last-good:v1:[a-f0-9]+(?::(?:song-eligibility-3-v2|artwork|library-metadata|playlist-snapshot:v1|playlist-device-roster:v2|discovery|lastfm-track-hard-v1|release-feed|notification-feed:v1))?$/.test(key);
}
type Row={key:string;value:string;at:number};
export const CACHE_BUDGET=64*1024*1024;
export function boundedCacheRows(rows:Row[],budget=CACHE_BUDGET) {
  let bytes=0;
  return [...rows].sort((a,b)=>b.at-a.at).filter(row=>{const size=2*(row.key.length+row.value.length);if(bytes+size>budget)return false;bytes+=size;return true;});
}
const values=new Map<string,Row>();
const dirty=new Map<string,Row|null>();
let db:IDBDatabase|undefined;
let initialized:Promise<void>|undefined;
let blocked=false;
let consecutiveForegroundFailures=0;
let timer:ReturnType<typeof setTimeout>|undefined;
let writing:Promise<void>|undefined;
export const largeCacheHealth={ready:0,bytes:0,keys:0,writes:0,failures:0,blocked:0};
function measure(){largeCacheHealth.keys=values.size;largeCacheHealth.bytes=[...values.values()].reduce((n,r)=>n+2*(r.key.length+r.value.length),0);}
function local(){try{return window.localStorage;}catch{return undefined;}}
function isHidden(){try{return typeof document!=='undefined'&&document.hidden;}catch{return false;}}
function openLargeCacheDb():Promise<IDBDatabase>{
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('stats-disposable-cache-v1',1);
    const timeout=setTimeout(()=>reject(new Error('Cache open timeout')),5000);
    request.onupgradeneeded=()=>request.result.createObjectStore('entries',{keyPath:'key'});
    request.onsuccess=()=>{
      clearTimeout(timeout);
      const opened=request.result;
      opened.onclose=()=>{if(db===opened)db=undefined;};
      opened.onversionchange=()=>{opened.close();if(db===opened)db=undefined;};
      resolve(opened);
    };
    request.onerror=()=>{clearTimeout(timeout);reject(request.error);};
    request.onblocked=()=>{clearTimeout(timeout);reject(new Error('Cache blocked'));};
  });
}
export const largeCacheStorage={
  getItem(key:string){return values.get(key)?.value??local()?.getItem(key)??null;},
  setItem(key:string,value:string){
    if(!isLargeCacheKey(key))throw new Error('Not a disposable cache key');
    if(values.get(key)?.value===value)return;
    const row={key,value,at:Date.now()};values.set(key,row);dirty.set(key,row);
    const keep=new Set(boundedCacheRows([...values.values()]).map(r=>r.key));
    for(const k of values.keys())if(!keep.has(k)){values.delete(k);dirty.set(k,null);}
    measure();if(!blocked&&!timer)timer=setTimeout(()=>{timer=undefined;void flushLargeCache();},750);
  },
  removeItem(key:string){if(!isLargeCacheKey(key))throw new Error('Not a disposable cache key');values.delete(key);dirty.set(key,null);measure();void flushLargeCache();},
};
export async function flushLargeCache():Promise<void>{
  if(writing)return writing;
  if(blocked||!dirty.size)return;
  if(!db){
    if(isHidden())return;
    try{db=await openLargeCacheDb();}
    catch{
      largeCacheHealth.failures++;
      consecutiveForegroundFailures++;
      if(consecutiveForegroundFailures>=3){blocked=true;largeCacheHealth.blocked=1;}
      return;
    }
  }
  const batch=new Map(dirty);dirty.clear();
  writing=new Promise<void>(resolve=>{
    let settled=false;
    const fail=(err?:unknown)=>{
      if(settled)return;
      settled=true;
      largeCacheHealth.failures++;
      for(const [k,v] of batch)if(!dirty.has(k))dirty.set(k,v);
      const name=(err as {name?:string}|undefined)?.name;
      if(name==='InvalidStateError'||name==='AbortError'){
        try{db?.close();}catch{}
        db=undefined;
      }
      // iOS routinely aborts in-flight IndexedDB transactions on screen lock / backgrounding.
      // Only permanently block after repeated foreground failures or quota exhaustion.
      if(name==='QuotaExceededError'){
        blocked=true;largeCacheHealth.blocked=1;
      }else if(!isHidden()){
        consecutiveForegroundFailures++;
        if(consecutiveForegroundFailures>=3){blocked=true;largeCacheHealth.blocked=1;}
      }
      resolve();
    };
    try{
      const tx=db!.transaction('entries','readwrite'),store=tx.objectStore('entries');
      for(const [k,row] of batch)row?store.put(row):store.delete(k);
      tx.oncomplete=()=>{
        if(settled)return;
        settled=true;
        consecutiveForegroundFailures=0;
        blocked=false;largeCacheHealth.blocked=0;
        largeCacheHealth.writes++;
        // Commit first: a failed/interrupted migration leaves the source intact.
        for(const [k,row] of batch) { try { if(row&&local()?.getItem(k)===row.value)local()?.removeItem(k); } catch {} }
        resolve();
      };
      tx.onabort=()=>fail(tx.error);tx.onerror=()=>{};
    }catch(err){fail(err);}
  }).finally(()=>{writing=undefined;if(dirty.size&&!blocked&&!isHidden()&&!timer)timer=setTimeout(()=>{timer=undefined;void flushLargeCache();},750);});
  return writing;
}
export function initializeLargeCache():Promise<void>{
  return initialized??=(async()=>{
    try{
      db=await openLargeCacheDb();
      const rows=await new Promise<Row[]>((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(new Error('Cache read timeout')),5000);
        const tx=db!.transaction('entries','readonly'),req=tx.objectStore('entries').getAll();
        req.onsuccess=()=>{clearTimeout(timeout);resolve(req.result);};
        req.onerror=()=>{clearTimeout(timeout);reject(req.error);};
      });
      for(const row of rows)if(isLargeCacheKey(row.key)&&typeof row.value==='string')values.set(row.key,row);
      const source=local();
      if(source)for(let i=0;i<source.length;i++){
        const key=source.key(i);if(!key||!isLargeCacheKey(key))continue;
        const value=source.getItem(key);if(value===null)continue;
        // Once migrated, IndexedDB is authoritative; no large-cache writer uses localStorage.
        const row=values.get(key)??{key,value,at:Date.now()};values.set(key,row);dirty.set(key,row);
      }
      const keep=new Set(boundedCacheRows([...values.values()]).map(r=>r.key));
      for(const k of values.keys())if(!keep.has(k)){values.delete(k);dirty.set(k,null);}
      measure();
      await Promise.race([flushLargeCache(),new Promise<void>(resolve=>setTimeout(resolve,3000))]);
      largeCacheHealth.ready=1;
    }catch{blocked=true;largeCacheHealth.blocked=1;largeCacheHealth.failures++;}
  })();
}
if(typeof window!=='undefined' && typeof window.addEventListener==='function' && typeof document!=='undefined'){
  window.addEventListener('pagehide',()=>void flushLargeCache());
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      void flushLargeCache();
    }else{
      if(blocked&&consecutiveForegroundFailures<3){blocked=false;largeCacheHealth.blocked=0;}
      if(dirty.size&&!blocked&&!timer)timer=setTimeout(()=>{timer=undefined;void flushLargeCache();},750);
    }
  });
}

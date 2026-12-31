import {isLargeCacheKey,largeCacheStorage} from './large-cache';
import {memoryCounters} from './memory-diagnostics';
// Bounded persistent cache. Failed storage writes still retain data for this session.
export type Saved = { data: any; at: number; generation?: string };
type StorageLike = Pick<Storage, "getItem" | "setItem">;
export function sameResponseReferences(previous:Record<string,unknown>|undefined,current:Record<string,unknown>) {
  if(!previous)return false;
  const keys=Object.keys(current);
  return keys.length===Object.keys(previous).length && keys.every(key=>Object.prototype.hasOwnProperty.call(previous,key) && previous[key]===current[key]);
}
// Compare ordinary API JSON without allocating two complete serialized copies.
// Non-JSON/custom objects retain the old serialization semantics.
export function sameCachedData(previous:any,current:any):boolean {
  const compare=(a:any,b:any):boolean=>{
    if(a===b)return true;
    if(a===null||b===null||typeof a!==typeof b)return false;
    if(typeof a!=="object") {
      if(typeof a==="number")return Number.isNaN(a)&&Number.isNaN(b);
      return false;
    }
    if(Array.isArray(a)||Array.isArray(b)){
      if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length)return false;
      for(let i=0;i<a.length;i++)if(!compare(a[i],b[i]))return false;
      return true;
    }
    if(Object.getPrototypeOf(a)!==Object.prototype||Object.getPrototypeOf(b)!==Object.prototype||'toJSON' in a||'toJSON' in b)
      return JSON.stringify(a)===JSON.stringify(b);
    const ak=Object.keys(a),bk=Object.keys(b);
    if(ak.length!==bk.length)return false;
    for(let i=0;i<ak.length;i++)if(ak[i]!==bk[i]||!compare(a[ak[i]],b[bk[i]]))return false;
    return true;
  };
  try{return compare(previous,current);}catch{return false;}
}
export class LastGoodStore {
  private entries: Record<string, Saved> = {};
  private diagnostics:Record<string,number>;
  private writeBurstStarted = 0;
  private retryWriteAt=0;
  private failedWriteChars=0;
  private writeFailures=0;
  private quotaBlocked=false;
  private pendingWrite?: ReturnType<typeof setTimeout>;
  flush = () => {
    if (this.pendingWrite === undefined) return;
    clearTimeout(this.pendingWrite);
    this.pendingWrite = undefined;
    this.persist();
  };
  flushForRefresh() {
    this.quotaBlocked=false;this.retryWriteAt=0;
    this.persist();
    // Evict the oldest cached responses only when a manual refresh cannot fit.
    // The underlying listening history remains in the native database.
    while(this.quotaBlocked && this.entrySizes.size>1) {
      const oldest=Object.keys(this.entries).sort((a,b)=>this.entries[a].at-this.entries[b].at)[0];
      this.forget(oldest);
      this.quotaBlocked=false;this.retryWriteAt=0;
      this.persist();
    }
    return !this.quotaBlocked && this.retryWriteAt===0;
  }
  private persist(defer = false) {
    if (!this.storage) return;
    if (defer) {
      const now = Date.now();
      if (this.pendingWrite === undefined) this.writeBurstStarted = now;
      clearTimeout(this.pendingWrite);
      this.pendingWrite = setTimeout(this.flush, Math.max(0, Math.min(600, this.writeBurstStarted + 3000 - now)));
      return;
    }
    clearTimeout(this.pendingWrite);
    this.pendingWrite = undefined;
    // A full store does not gain space with time. Keep the newest data in RAM,
    // but do not allocate another whole-store string until it shrinks 20%.
    // A fresh WebView starts a new attempt; transient errors retain timed retry.
    if((this.quotaBlocked || Date.now()<this.retryWriteAt) && this.totalChars>=this.failedWriteChars*.8){
      this.diagnostics.retrySkips=(this.diagnostics.retrySkips||0)+1;
      return;
    }
    try {
      const parts: string[] = [];
      for (const path of Object.keys(this.entries)) {
        const serialized = this.serializedEntries.get(path) ?? (JSON.stringify(path) + ":" + JSON.stringify(this.entries[path]));
        parts.push(serialized);
      }
      const text = "{" + parts.join(",") + "}";
      this.diagnostics.writeAttempts=(this.diagnostics.writeAttempts||0)+1;
      this.diagnostics.writeChars=(this.diagnostics.writeChars||0)+text.length;
      this.storage.setItem(this.key,text);
      this.retryWriteAt=0;this.writeFailures=0;this.failedWriteChars=0;this.quotaBlocked=false;
      this.diagnostics.quotaBlocked=0;
      this.diagnostics.retryAfterMs=0;
    } catch(error) {
      this.diagnostics.writeFailures=(this.diagnostics.writeFailures||0)+1;
      this.quotaBlocked=(error as {name?:string})?.name==='QuotaExceededError';
      this.diagnostics.quotaBlocked=this.quotaBlocked?1:0;
      if(this.quotaBlocked)this.diagnostics.quotaFailures=(this.diagnostics.quotaFailures||0)+1;
      this.failedWriteChars=this.totalChars;
      const delay=Math.min(300_000,30_000*2**Math.min(4,this.writeFailures++));
      this.retryWriteAt=Date.now()+delay;this.diagnostics.retryAfterMs=this.quotaBlocked?0:delay;
    }
  }
  private entrySizes = new Map<string, number>();
  private serializedEntries = new Map<string, string>();
  private totalChars = 2;
  private listeners = new Set<() => void>();
  constructor(private key: string, private storage?: StorageLike, private maxChars = 4000000, private maxEntries = 80) {
    if(typeof window!=='undefined' && isLargeCacheKey(key)) {
      try { if(storage===window.localStorage)this.storage=largeCacheStorage; } catch {}
    }
    storage=this.storage;
    this.diagnostics=memoryCounters("saved:"+(key.split(":").slice(4).join(":")||"legacy"));
    let loaded = false;
    try {
      const parsed = JSON.parse(storage?.getItem(key) || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [path, value] of Object.entries(parsed)) {
          const s = value as Saved;
          if (s && Number.isFinite(s.at) && s.at > 0 && s.data != null) { this.remember(path, s); loaded = true; }
        }
      }
    } catch { /* Corrupt or unavailable storage must not block the app. */ }
    if (loaded && this.trim()) {
      this.persist();
    }
  }
  get(path: string): Saved | undefined { return this.entries[path]; }
  exportEntries(): Record<string, Saved> { return { ...this.entries }; }
  importEntries(value: unknown) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    let changed = false;
    for (const [path, candidate] of Object.entries(value)) {
      const saved = candidate as Saved;
      if (!saved || !Number.isFinite(saved.at) || saved.at <= 0 || saved.data == null) continue;
      const current = this.entries[path];
      if (current && current.at >= saved.at) continue;
      const size = this.sizeOf(path, saved);
      if (size + 2 > this.maxChars) continue;
      this.forget(path);
      this.remember(path, saved, size);
      changed = true;
    }
    if (!changed) return;
    this.trim();
    this.persist();
    this.emit();
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  removeWhere(predicate:(path:string)=>boolean){
    let changed=false;
    for(const path of Object.keys(this.entries))if(predicate(path)){this.forget(path);changed=true;}
    if (!changed) return;
    this.persist();
    this.emit();
  }
  set(path: string, data: any, at = Date.now(), generation?: string, deferWrite = false) {
    if (!Number.isFinite(at) || at <= 0) at = Date.now();
    const current=this.entries[path];
    if(current && current.generation===generation && sameCachedData(current.data,data)){this.diagnostics.equalSkips=(this.diagnostics.equalSkips||0)+1;return current.data;}
    const value = { data, at, ...(generation ? {generation} : {}) };
    const serialized = this.serializeEntry(path, value);
    const size = serialized.length;
    if (size + 2 > this.maxChars) return data;
    this.forget(path);
    this.remember(path, value, size, serialized);
    this.trim();
    this.persist(deferWrite);
    this.emit();
    return data;
  }
  private serializeEntry(path: string, value: Saved) {
    return JSON.stringify(path) + ":" + JSON.stringify(value);
  }
  private sizeOf(path:string, value:Saved) {
    return this.serializeEntry(path, value).length;
  }
  private remember(path:string, value:Saved, size?:number, serialized?:string) {
    const entryText = serialized ?? this.serializeEntry(path, value);
    const entrySize = size ?? entryText.length;
    this.entries[path]=value;
    this.serializedEntries.set(path, entryText);
    this.entrySizes.set(path,entrySize);
    this.totalChars+=entrySize+(this.entrySizes.size>1?1:0);
    this.diagnostics.entries=this.entrySizes.size;this.diagnostics.serializedChars=this.totalChars;
  }
  private forget(path:string) {
    const size=this.entrySizes.get(path);
    if(size===undefined)return;
    this.totalChars-=size+(this.entrySizes.size>1?1:0);
    this.entrySizes.delete(path);
    this.serializedEntries.delete(path);
    delete this.entries[path];
    this.diagnostics.entries=this.entrySizes.size;this.diagnostics.serializedChars=this.totalChars;
  }
  private trim() {
    const oldest = Object.keys(this.entries).sort((a, b) => {
      const av = a.startsWith("view:"), bv = b.startsWith("view:");
      if (av !== bv) return av ? 1 : -1;
      return this.entries[a].at - this.entries[b].at;
    });
    let changed = false;
    while ((this.totalChars > this.maxChars || this.entrySizes.size > this.maxEntries) && oldest.length) {
      this.forget(oldest.shift()!);
      changed = true;
    }
    return changed;
  }
  private emit() { this.listeners.forEach(listener => listener()); }
}

// Separate API/account caches without writing bearer tokens to storage keys.
export function cacheScope(base: string, token: string) {
  let a = 2166136261, b = 5381;
  for (const char of base + "\n" + token) {
    a = Math.imul(a ^ char.charCodeAt(0), 16777619);
    b = Math.imul(b, 33) ^ char.charCodeAt(0);
  }
  return `music-stats:last-good:v1:${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}

// Validate the endpoint envelope before replacing its last successful response.
export function validResponse(path: string, d: any): boolean {
  const obj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
  if (!obj(d) || d.error) return false;
  const route = path.split("?")[0];
  if (route === "/summary") return typeof d.asOf === "string" && /^\d{4}-\d{2}-\d{2}/.test(d.asOf)
    && [d.week, d.month, d.year, d.total].every(obj)
    && [d.week.plays, d.month.plays, d.year.plays, d.total.plays].every(Number.isFinite);
  if (route === "/daily") return (!path.includes("hours=today") || Array.isArray(d.byHour)) && Array.isArray(d.days) && d.days.length > 0 && d.days.every((x: any) => obj(x) && typeof x.date === "string");
  if (route === "/artwork") return [d.artists, d.tracks, d.albums].every(obj);
  if (route === "/library/generation") return typeof d.generation === "string";
  if (route === "/library/metadata") return typeof d.generation === "string" && Array.isArray(d.rows) && d.generation === new URLSearchParams(path.split("?")[1]).get("generation");
  if (route === "/library") return obj(d.library) && obj(d.unmatched) && Array.isArray(d.sync);
  if (route === "/library/title-rules") return Array.isArray(d.rules);
  if (route === "/settings/album-groups") return d.settings?.version === 1 && Array.isArray(d.settings.groups);
  if (route === "/settings/artist-ranking") return Array.isArray(d.settings?.excluded);
  if (route === "/settings/bonus") return obj(d.settings);
  if (route === "/bonus/events") return Array.isArray(d.rows) || Array.isArray(d.events);
  if (route === "/bonus/track") return Number.isFinite(d.effectiveMilliPlays) || obj(d.totals) || obj(d.track);
  if (route === "/library/search") return [d.songs, d.artists, d.albums].every(Array.isArray);
  if (route === "/board") return Array.isArray(d.periods);
  if (route === "/overview") return obj(d.totals) && Array.isArray(d.months);
  if (route === "/new-additions") return Array.isArray(d.artists) && Array.isArray(d.songs);
  if (route === "/history/longevity-index") return obj(d.byTrackId);
  if (route === "/history/eras-input") return Array.isArray(d.months) && Array.isArray(d.weeks);
  if (route === "/history/day") return Array.isArray(d.rows);
  if (route === "/history/track-hours") return Array.isArray(d.rows);
  if (route === "/bonus/dashboard") return obj(d.summary) && Array.isArray(d.byRule);
  if (route === "/insights/affinity-alltime") return Array.isArray(d.items);
  if (route === "/insights/affinity-history") return Array.isArray(d.history);
  if (route === "/insights/lifecycle") return Array.isArray(d.items) || obj(d.timeline);
  if (route === "/insights/sessions") return Array.isArray(d.rows);
  if (route === "/insights/calendar") return Array.isArray(d.days);
  if (route === "/insights/personal-records") return Array.isArray(d.records) || obj(d.summary);
  if (route === "/insights/simulator-input") return Array.isArray(d.tracks);
  if (route === "/insights/world-map") return Array.isArray(d.artists);
  if (route === "/memories/on-this-day") return Array.isArray(d.rows);
  if (route === "/memories/on-this-month") return Array.isArray(d.months);
  if (route === "/memories/story") return typeof d.headline === "string" || obj(d.summary) || Array.isArray(d.chapters);
  if (route.startsWith("/song/")) return obj(d.track) && typeof d.track.title === "string" && Array.isArray(d.months);
  if (route.startsWith("/artist/")) return typeof d.artist === "string" && obj(d.library) && Array.isArray(d.months) && Array.isArray(d.weeks);
  return Array.isArray(d.rows);
}

// A larger saved artist board can answer a smaller page, but never another sort
// or historical cutoff. Preserve the server's order and payload date.
export function savedArtistBoard(store: LastGoodStore, path: string): Saved | undefined {
  const [route, query] = path.split('?');
  if (route !== '/artists/alltime') return;
  const wanted = new URLSearchParams(query);
  const limit = Number(wanted.get('limit'));
  if (!Number.isInteger(limit) || limit < 1) return;
  wanted.delete('limit'); wanted.sort();
  let best: Saved | undefined;
  for (const [key, saved] of Object.entries(store.exportEntries())) {
    const [candidateRoute, candidateQuery] = key.split('?');
    if (candidateRoute !== route || !Array.isArray(saved.data?.rows)) continue;
    const params = new URLSearchParams(candidateQuery);
    const available = Number(params.get('limit'));
    params.delete('limit'); params.sort();
    if (available < limit || !Number.isInteger(available) || params.toString() !== wanted.toString()) continue;
    if (!best || saved.at > best.at) best = {...saved, data: {...saved.data, rows: saved.data.rows.slice(0, limit)}};
  }
  return best;
}

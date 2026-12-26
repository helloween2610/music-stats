export type RandomCollection={kind:'album'|'playlist';title:string;artist?:string;id?:string};
export type RandomPlaybackPreference=RandomCollection&{shuffle:boolean;oldestFirst?:boolean;oneSongPerArtist?:boolean;updatedAt:number;commandId:string};
const fold=(s:string)=>s.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
export const randomCollectionKey=(r:RandomCollection)=>JSON.stringify([r.kind,r.kind==='album'?fold(r.artist||''):'',fold(r.title)]);
export function cleanRandomPreference(v:unknown):RandomPlaybackPreference|null {
 if(!v||typeof v!=='object')return null;const r=v as RandomPlaybackPreference;
 if(!['album','playlist'].includes(r.kind)||typeof r.title!=='string'||!r.title.trim()||r.title.length>500||r.kind==='album'&&(typeof r.artist!=='string'||!r.artist.trim())||typeof r.shuffle!=='boolean'||!Number.isSafeInteger(r.updatedAt)||r.updatedAt<=0||typeof r.commandId!=='string'||!r.commandId||r.commandId.length>100)return null;
 return {kind:r.kind,title:r.title.trim(),...(r.kind==='album'?{artist:r.artist!.trim()}:{id:typeof r.id==='string'?r.id:undefined}),shuffle:r.shuffle,oldestFirst:r.oldestFirst===true,oneSongPerArtist:r.oneSongPerArtist===true,updatedAt:r.updatedAt,commandId:r.commandId};
}
export function mergeRandomPreferences(...sources:unknown[]):RandomPlaybackPreference[]{
 const map=new Map<string,RandomPlaybackPreference>();
 for(const source of sources)if(Array.isArray(source))for(const v of source){const r=cleanRandomPreference(v);if(!r)continue;const k=randomCollectionKey(r),old=map.get(k);if(!old||r.updatedAt>old.updatedAt||r.updatedAt===old.updatedAt&&r.commandId>old.commandId)map.set(k,r);}
 return [...map.values()].sort((a,b)=>b.updatedAt-a.updatedAt||a.commandId.localeCompare(b.commandId));
}
export function chooseRandomCollection<T extends RandomCollection>(rows:readonly T[],random=Math.random):T|undefined {
 if(!rows.length)return undefined;const value=random();return rows[Math.min(rows.length-1,Math.max(0,Math.floor(value*rows.length)))];
}

export const isSleepPlaylistDescription=(description:unknown):boolean=>typeof description==='string'&&/sleep/i.test(description);

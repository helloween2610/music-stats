export type AlbumFavorite={artist:string;title:string;image?:string;value:boolean;updatedAt:number;commandId:string};
const fold=(s:string)=>s.normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase();
export const albumFavoriteKey=(artist:string,title:string)=>JSON.stringify([fold(artist),fold(title)]);
export function cleanAlbumFavorite(v:unknown):AlbumFavorite|null {
 if(!v||typeof v!=='object')return null;const r=v as AlbumFavorite;
 if(typeof r.artist!=='string'||!r.artist.trim()||typeof r.title!=='string'||!r.title.trim()||typeof r.value!=='boolean'||!Number.isSafeInteger(r.updatedAt)||r.updatedAt<=0||typeof r.commandId!=='string'||!r.commandId||r.commandId.length>100)return null;
 if(r.artist.length>500||r.title.length>500)return null;
 return {artist:r.artist.trim(),title:r.title.trim(),value:r.value,updatedAt:r.updatedAt,commandId:r.commandId,...(typeof r.image==='string'&&r.image.length<4000?{image:r.image}:{})};
}
export function mergeAlbumFavorites(...sources:unknown[]):AlbumFavorite[]{
 const map=new Map<string,AlbumFavorite>();
 for(const source of sources)if(Array.isArray(source))for(const value of source){
  const r=cleanAlbumFavorite(value);if(!r)continue;const key=albumFavoriteKey(r.artist,r.title),old=map.get(key);
  if(!old||r.updatedAt>old.updatedAt||r.updatedAt===old.updatedAt&&r.commandId>old.commandId)map.set(key,r);
 }
 return [...map.values()].sort((a,b)=>b.updatedAt-a.updatedAt||a.commandId.localeCompare(b.commandId));
}

import {albumFavoriteKey,cleanAlbumFavorite,type AlbumFavorite} from '../../shared/album-favorites';
const prefix='album_favorite_v1:';
export async function getAlbumFavorites(db:D1Database){
 const result=await db.prepare('SELECT value FROM settings WHERE substr(key,1,?1)=?2').bind(prefix.length,prefix).all<{value:string}>();
 return result.results.flatMap(row=>{try{const r=cleanAlbumFavorite(JSON.parse(row.value));return r?[r]:[];}catch{return [];}});
}
export async function saveAlbumFavorite(db:D1Database,input:unknown):Promise<AlbumFavorite|null>{
 const row=cleanAlbumFavorite(input);if(!row)return null;
 const key=prefix+albumFavoriteKey(row.artist,row.title);
 await db.prepare(`INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value
 WHERE json_extract(excluded.value,'$.updatedAt')>json_extract(settings.value,'$.updatedAt')
 OR (json_extract(excluded.value,'$.updatedAt')=json_extract(settings.value,'$.updatedAt') AND json_extract(excluded.value,'$.commandId')>json_extract(settings.value,'$.commandId'))`).bind(key,JSON.stringify(row)).run();
 const saved=await db.prepare('SELECT value FROM settings WHERE key=?1').bind(key).first<{value:string}>();
 return saved?cleanAlbumFavorite(JSON.parse(saved.value)):null;
}

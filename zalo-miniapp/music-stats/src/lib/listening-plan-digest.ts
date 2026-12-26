import type {ListeningPlanItem} from './listening-plan';
import {listeningPlanKey} from './listening-plan';
export function listeningPlanDigest(plans:ListeningPlanItem[],albums:Array<{title:string;artist:string;savedSource?:string}>,now:Date) {
 const vn=new Date(now.getTime()+7*3600000),day=vn.toISOString().slice(0,10);
 // Match the existing notification eventTime convention (12:00 Vietnam).
 if(vn.getUTCHours()<12)return null;
 const items=new Map(plans.map(item=>[listeningPlanKey(item),item]));
 for(const album of albums.filter(row=>!row.savedSource||row.savedSource==='other')){
  const item:ListeningPlanItem={kind:'album',title:album.title,artist:album.artist};items.set(listeningPlanKey(item),item);
 }
 const rows=[...items.values()];if(!rows.length)return null;
 const counts={songs:rows.filter(row=>row.kind==='song').length,albums:rows.filter(row=>row.kind==='album').length,playlists:rows.filter(row=>row.kind==='playlist').length};
 const summary=[counts.songs&&`${counts.songs} bài hát`,counts.albums&&`${counts.albums} album`,counts.playlists&&`${counts.playlists} playlist`].filter(Boolean).join(' · ');
 return {day,counts,total:rows.length,body:`${summary} đang chờ bạn nghe. ${rows.slice(0,4).map(row=>row.title).join(' · ')}${rows.length>4?'…':''}`,items:rows};
}

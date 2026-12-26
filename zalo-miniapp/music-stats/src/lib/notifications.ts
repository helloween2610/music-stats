import {notificationCreatedTime} from './notification-time';
import {registerOfflineStore} from './offline-snapshot';
import { getFresh, artworkStore, postJson } from './api';
import { API_BASE, API_TOKEN } from '@/config';
import { LastGoodStore, cacheScope, validResponse } from './last-good';

export type NotificationSettings={songRanks:boolean;starUp:boolean;artistRanks:boolean;artistRhythm:boolean;forgottenArtists:boolean;releases:boolean;dailyDigest:boolean};
export type NotificationArtwork={artists:Record<string,string>;tracks:Record<string,string>;albums:Record<string,string>};
export type NotificationItem={
  id:string;type:string;entity_kind:string|null;entity_id:string|null;title:string;body:string;
  priority:'high'|'normal'|'digest';route:string|null;payload:Record<string,any>;event_at:string;created_at:string;read_at:string|null;
};
export type NotificationFeed={rows:NotificationItem[];unread:number;settings:NotificationSettings;artwork:NotificationArtwork;busy:boolean;error:string;next:string|null};

const defaults:NotificationSettings={songRanks:true,starUp:true,artistRanks:true,artistRhythm:true,forgottenArtists:true,releases:true,dailyDigest:true};
const emptyArtwork=():NotificationArtwork=>({artists:{},tracks:{},albums:{}});
let storage:Storage|undefined;
try{storage=window.localStorage;}catch{}
const notificationStore=new LastGoodStore(cacheScope(API_BASE,API_TOKEN)+':notification-feed:v1',storage,800000);
const NOTIFICATION_CACHE_KEY='latest';
type SavedNotificationFeed=Pick<NotificationFeed,'rows'|'unread'|'settings'|'next'>;
function usableSavedFeed(value:unknown):value is SavedNotificationFeed{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const saved=value as SavedNotificationFeed;
  return Array.isArray(saved.rows)&&saved.rows.every(row=>row&&typeof row.id==='string'&&typeof row.title==='string')
    && Number.isFinite(saved.unread)&&!!saved.settings&&typeof saved.settings==='object'
    && (saved.next===null||typeof saved.next==='string');
}
const LOCAL_PLAN_KEY=cacheScope(API_BASE,API_TOKEN)+':listening-plan-notifications:v1';
let localPlanRows:NotificationItem[]=[];
try { const saved=JSON.parse(storage?.getItem(LOCAL_PLAN_KEY)||'[]');if(Array.isArray(saved))localPlanRows=saved.filter(row=>row?.type==='listening_plan_digest'&&typeof row.id==='string'); } catch {}
const isLocalPlan=(row:NotificationItem)=>row.type==='listening_plan_digest';
const localUnread=()=>localPlanRows.filter(row=>!row.read_at).length;
function mergeLocalPlans(rows:NotificationItem[]){return [...localPlanRows,...rows.filter(row=>!isLocalPlan(row))].sort((a,b)=>b.created_at.localeCompare(a.created_at));}
function saveLocalPlans(){storage?.setItem(LOCAL_PLAN_KEY,JSON.stringify(localPlanRows));}
const savedFeed=notificationStore.get(NOTIFICATION_CACHE_KEY)?.data;
let feed:NotificationFeed=usableSavedFeed(savedFeed)
  ? {...savedFeed,settings:{...defaults,...savedFeed.settings},artwork:emptyArtwork(),busy:false,error:''}
  : {rows:[],unread:0,settings:defaults,artwork:emptyArtwork(),busy:false,error:'',next:null};
feed={...feed,rows:mergeLocalPlans(feed.rows),unread:feed.unread-feed.rows.filter(row=>isLocalPlan(row)&&!row.read_at).length+localUnread()};
registerOfflineStore('notifications', notificationStore, () => {
  const restored = notificationStore.get(NOTIFICATION_CACHE_KEY)?.data;
  if (usableSavedFeed(restored)) feed = {...feed, ...restored, settings:{...defaults,...restored.settings}, busy:false, error:''};
});
let loading:Promise<void>|null=null,artworkLoading:Promise<void>|null=null,refreshedThisSession=false;
const listeners=new Set<()=>void>();
const publish=(next:Partial<NotificationFeed>)=>{
  const oldLocalUnread=feed.rows.filter(row=>isLocalPlan(row)&&!row.read_at).length;
  const nextRows=next.rows||feed.rows;
  const remoteUnread=next.unread==null?feed.unread-oldLocalUnread:next.unread-nextRows.filter(row=>isLocalPlan(row)&&!row.read_at).length;
  feed={...feed,...next,rows:mergeLocalPlans(nextRows),unread:Math.max(0,remoteUnread)+localUnread()};
  notificationStore.set(NOTIFICATION_CACHE_KEY,{rows:feed.rows,unread:feed.unread,settings:feed.settings,next:feed.next});
  listeners.forEach(fn=>fn());
};
export const notificationSnapshot=()=>feed;
export const subscribeNotifications=(fn:()=>void)=>{listeners.add(fn);return()=>listeners.delete(fn);};
function loadNotificationArtwork(){
  if(artworkLoading)return artworkLoading;
  const saved=artworkStore.get('/artwork');
  if(saved&&validResponse('/artwork',saved.data)){
    publish({artwork:{artists:saved.data.artists||{},tracks:saved.data.tracks||{},albums:saved.data.albums||{}}});
    return Promise.resolve();
  }
  artworkLoading=getFresh('/artwork').then(data=>{
    if(validResponse('/artwork',data))artworkStore.set('/artwork',data);
    publish({artwork:{artists:data?.artists||{},tracks:data?.tracks||{},albums:data?.albums||{}}});
  }).catch(()=>{}).finally(()=>{artworkLoading=null;});
  return artworkLoading;
}
export function loadNotifications(force=false){
  if(loading)return loading;
  if(!force&&refreshedThisSession)return Promise.resolve();
  refreshedThisSession=true;
  publish({busy:true,error:''});
  void loadNotificationArtwork();
  loading=getFresh('/notifications?limit=100').then(data=>{
    publish({rows:Array.isArray(data?.rows)?data.rows:[],unread:Number(data?.unread)||0,next:data?.next||null,
      settings:{...defaults,...(data?.settings||feed.settings)},busy:false,error:''});
  }).catch(()=>{refreshedThisSession=false;publish({busy:false,error:'Chưa tải được thông báo.'});}).finally(()=>{loading=null;});
  return loading;
}

export async function loadMoreNotifications(){
  if(!feed.next||feed.busy)return;
  publish({busy:true,error:''});
  try{
    const data=await getFresh('/notifications?limit=100&before='+encodeURIComponent(feed.next));
    const rows=Array.isArray(data?.rows)?data.rows:[],seen=new Set(feed.rows.map(row=>row.id));
    publish({rows:[...feed.rows.filter(row=>!isLocalPlan(row)),...rows.filter((row:NotificationItem)=>!seen.has(row.id))],unread:Number(data?.unread)||0,next:data?.next||null,busy:false});
  }catch{publish({busy:false,error:'Chưa tải được thông báo cũ hơn.'});}
}

export async function markNotificationsRead(ids:'all'|string[]){
  const selected=ids==='all'?new Set(feed.rows.map(row=>row.id)):new Set(ids);
  const now=new Date().toISOString(),rows=feed.rows.map(row=>selected.has(row.id)?{...row,read_at:row.read_at||now}:row);
  localPlanRows=localPlanRows.map(row=>selected.has(row.id)?{...row,read_at:row.read_at||now}:row);saveLocalPlans();
  publish({rows,unread:rows.filter(row=>!row.read_at).length});
  const remoteIds=ids==='all'?'all':ids.filter(id=>!localPlanRows.some(row=>row.id===id));
  if(remoteIds!=='all'&&!remoteIds.length)return true;
  const result=await postJson('/notifications/read',remoteIds==='all'?{all:true}:{ids:remoteIds});
  if(result.status!==200)await loadNotifications(true);
  return result.status===200;
}

export async function updateNotificationSettings(patch:Partial<NotificationSettings>){
  const old=feed.settings,next={...old,...patch};publish({settings:next});
  const result=await postJson('/notifications/settings',next);
  if(result.status===200&&result.data?.settings)publish({settings:{...defaults,...result.data.settings}});
  else publish({settings:old});
  return result.status===200;
}

export function publishListeningPlanDigest(digest:{day:string;body:string;total:number;counts:Record<string,number>;items:any[]}) {
 if(!feed.settings.dailyDigest)return;
 const id='local-listening-plan:'+digest.day;
 if(localPlanRows.some(row=>row.id===id))return;
 const stamp=notificationCreatedTime(new Date().toISOString());
 const row:NotificationItem={id,type:'listening_plan_digest',entity_kind:null,entity_id:null,title:`Muốn nghe · ${digest.total} mục`,body:digest.body,priority:'digest',route:'/saved-releases',payload:digest,event_at:stamp,created_at:stamp,read_at:null};
 const previous=localPlanRows;localPlanRows=[row,...localPlanRows].slice(0,180);
 try{saveLocalPlans();}catch{localPlanRows=previous;return;}
 publish({});
}

// Keep reminder evidence in the raw feed for Play; hide only its notification presentation.
let displaySource:NotificationFeed|undefined,displayFeed:NotificationFeed;
export function notificationDisplaySnapshot():NotificationFeed {
  if(displaySource!==feed){
    displaySource=feed;
    const hidden=feed.rows.filter(row=>row.type==='artist_overdue'||row.type==='artist_forgotten');
    displayFeed={...feed,rows:feed.rows.filter(row=>!hidden.includes(row)).map(row=>({...row,event_at:notificationCreatedTime(row.created_at,row.event_at)})),unread:Math.max(0,feed.unread-hidden.filter(row=>!row.read_at).length)};
  }
  return displayFeed;
}

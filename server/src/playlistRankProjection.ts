import {playlistAbsoluteContentScore,playlistContentWeight,playlistRawContentScore} from '../../shared/playlist-content-score';
import { qualifiedUsageTrackKeys, mergeUsageTrackKeys, dailyUsageCounts, qualifiedUsageDays, mergeUsageDays, qualifiedUsageTrackDays, mergeUsageTrackDays, playlistUsagePoints, qualifiedUsageActivity } from './playlistUsageDays';
import type { Env } from './index';
import { memo } from './cache';
import {
  DEFAULT_PLAYLIST_RANKING_FORMULA,
  getPlaylistRankingSettings,
  savePlaylistPreferenceCommand,
  type PlaylistPreference,
  type PlaylistRankingFormula,
  type PlaylistRankingSettings,
} from './playlistRankingSettings';

type Platform='ios'|'mac';
export type PlaylistRankProjectionRow={
  folder?:string;
  localId:string;
  name:string;
  nameKey:string;
  memberFingerprint:string;
  trackCount:number;
  rawPlays:number;
  effectivePlays:number;
  contentPlays?:number;
  rawHours:number;
  effectiveHours:number;
  usageDays?:Record<string,number>;
  usageTrackDays?:Record<string,number>;usageTrackKeysByDay?:Record<string,string[]>;
  usageActivity?:number[];
  usageSessions:number;
  usageDepthSum:number;
  usageLastPlayedAt:number;
};
type DeviceProjection={deviceId:string;platform:Platform;revision:string;submittedAt:number;rows:PlaylistRankProjectionRow[]};
export type CanonicalPlaylistRankRow=PlaylistRankProjectionRow&{
  key:string;
  rank:number;
  avg:number;
  level:number;
  coverage:number;
  score:number;
  legacyScore:number;
  usageScore:number;
  usageDepth:number;
  confidence:number;
  globalConfidence:number;
  aliases:{deviceId:string;platform:Platform;localId:string}[];
};

const fold=(value:unknown)=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const text=(value:unknown,max:number)=>String(value||'').normalize('NFC').trim().replace(/\s+/g,' ').slice(0,max);
const finite=(value:unknown,min=0,max=1e12)=>{const n=Number(value);return Number.isFinite(n)?Math.min(max,Math.max(min,n)):0;};
const integer=(value:unknown,min=0,max=100000)=>Math.round(finite(value,min,max));

function cleanRows(value:unknown,max=1000):PlaylistRankProjectionRow[]{
  if(!Array.isArray(value))return [];
  const rows:PlaylistRankProjectionRow[]=[];
  for(const item of value.slice(0,max)){
    if(!item||typeof item!=='object')continue;
    const row=item as Record<string,unknown>;
    const localId=text(row.localId,300),name=text(row.name,300),nameKey=fold(row.nameKey||name).slice(0,300);
    const memberFingerprint=text(row.memberFingerprint,200);
    if(!localId||!name||!nameKey||!memberFingerprint)continue;
    const usageDays=qualifiedUsageDays(row.usageDays);
    rows.push({localId,name,nameKey,memberFingerprint,...(typeof row.folder==='string'&&row.folder.trim()?{folder:text(row.folder,1000)}:{}),trackCount:integer(row.trackCount),
      rawPlays:finite(row.rawPlays),effectivePlays:finite(row.effectivePlays),
      contentPlays:row.contentPlays==null?finite(row.effectivePlays):finite(row.contentPlays,0,finite(row.effectivePlays)),
      rawHours:finite(row.rawHours),effectiveHours:finite(row.effectiveHours),
      usageActivity:qualifiedUsageActivity(row.usageActivity),usageTrackKeysByDay:qualifiedUsageTrackKeys(row.usageTrackKeysByDay),usageTrackDays:qualifiedUsageTrackDays(row.usageTrackDays),usageDays,usageSessions:Object.keys(qualifiedUsageTrackDays(row.usageTrackDays)).length,usageDepthSum:Object.values(usageDays).reduce((a,b)=>a+b,0),
      usageLastPlayedAt:integer(row.usageLastPlayedAt,0,Number.MAX_SAFE_INTEGER)});
  }
  return rows;
}

function cleanProjection(value:unknown):DeviceProjection|null{
  const body=value&&typeof value==='object'?value as Record<string,unknown>:null;
  const deviceId=text(body?.deviceId,200),platform=body?.platform;
  const revision=text(body?.revision,300),submittedAt=integer(body?.submittedAt,1,Number.MAX_SAFE_INTEGER);
  const rows=cleanRows(body?.rows);
  if(!body||!deviceId||(platform!=='ios'&&platform!=='mac')||!revision||!submittedAt||!rows.length)return null;
  return {deviceId,platform,revision,submittedAt,rows:platform==='mac'?rows:rows.map(({folder:_,...row})=>row)};
}

function rankLevel(trackCount:number,avg:number,rawPlays=trackCount*avg){
  if(trackCount<3||rawPlays<30)return 0;
  if(trackCount>=5&&avg>=50)return 1;
  if(trackCount>20&&avg>30)return 2;
  if(trackCount>10&&avg>=20)return 3;
  if(trackCount>5&&trackCount<=10&&avg>=10)return 4;
  if((trackCount>2&&trackCount<=5&&avg>10)||(trackCount>=10&&avg>=10&&avg<20))return 5;
  return 5;
}

function keywordExcluded(name:string,settings:PlaylistRankingSettings|null){
  const folded=fold(name);
  return (settings?.keywords||[]).some(rule=>{
    if(!rule.enabled)return false;
    if(rule.match==='rawContains'||rule.keyword.includes('_'))return name.toLowerCase().includes(rule.keyword.toLowerCase());
    const key=fold(rule.keyword);if(!key)return false;
    if(rule.match==='exact')return folded===key;
    if(/^[\p{L}\p{N}]{1,3}$/u.test(key))return new RegExp(`(^|\\s)${key.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(\\s|$)`,'u').test(folded);
    return folded.includes(key);
  });
}

function excludedByPreference(row:PlaylistRankProjectionRow,settings:PlaylistRankingSettings|null,aliases:PlaylistRankProjectionRow[]){
  const preferences=settings?.preferences||[];
  const matches=preferences.filter((preference:PlaylistPreference)=>preference.nameKey===row.nameKey
    || aliases.some(alias=>preference.ids.includes(alias.localId.normalize('NFC').trim().toLocaleLowerCase('en-US'))));
  if(matches.some(preference=>preference.hidden?.value||preference.rankExcluded?.value))return true;
  const legacy=new Set(settings?.excludes||[]);
  return legacy.has(row.nameKey)||aliases.some(alias=>legacy.has(alias.localId)||legacy.has(alias.localId.toLocaleLowerCase('en-US')));
}

function canonicalGroups(projections:DeviceProjection[]){
  const named=new Map<string,{projection:DeviceProjection;row:PlaylistRankProjectionRow}[]>();
  for(const projection of projections)for(const row of projection.rows){
    const list=named.get(row.nameKey)||[];list.push({projection,row});named.set(row.nameKey,list);
  }
  const groups=new Map<string,{projection:DeviceProjection;row:PlaylistRankProjectionRow}[]>();
  for(const [nameKey,items] of named){
    const perDevice=new Map<string,number>();
    for(const item of items)perDevice.set(item.projection.deviceId,(perDevice.get(item.projection.deviceId)||0)+1);
    const ambiguous=[...perDevice.values()].some(count=>count>1);
    for(const item of items){
      const key=ambiguous?`name:${nameKey}|members:${item.row.memberFingerprint}`:`name:${nameKey}`;
      const list=groups.get(key)||[];list.push(item);groups.set(key,list);
    }
  }
  return groups;
}

function canonicalRanks(projections:DeviceProjection[],settings:PlaylistRankingSettings|null){
  const formula:PlaylistRankingFormula=settings?.formula||DEFAULT_PLAYLIST_RANKING_FORMULA;
  const rows:(PlaylistRankProjectionRow&Omit<CanonicalPlaylistRankRow,keyof PlaylistRankProjectionRow|'rank'|'score'|'legacyScore'|'usageScore'|'confidence'|'globalConfidence'>
    &{key:string;legacyRaw:number;usageRaw:number;usageDepth:number;aliases:CanonicalPlaylistRankRow['aliases']})[]=[];
  for(const [key,items] of canonicalGroups(projections)){
    const candidates=[...items].sort((a,b)=>b.projection.submittedAt-a.projection.submittedAt
      ||b.row.trackCount-a.row.trackCount
      ||a.projection.deviceId.localeCompare(b.projection.deviceId)
      ||a.row.localId.localeCompare(b.row.localId));
    const chosen=candidates[0].row;
    if(keywordExcluded(chosen.name,settings)||excludedByPreference(chosen,settings,items.map(item=>item.row)))continue;
    const avg=chosen.trackCount?chosen.effectivePlays/chosen.trackCount:0;
    const contentRaw=playlistRawContentScore(chosen.contentPlays??chosen.effectivePlays,chosen.trackCount);
    const level=rankLevel(chosen.trackCount,avg,chosen.rawPlays);if(!level)continue;
    const coverage=Math.pow(Math.min(Math.max(chosen.trackCount,0),formula.coverageTarget)/formula.coverageTarget,formula.coverageExponent);
    const usageDays=mergeUsageDays(items.map(item=>item.row.usageDays));
    const usageTrackKeysByDay=mergeUsageTrackKeys(items.map(item=>item.row.usageTrackKeysByDay));
    const usageTrackDays=dailyUsageCounts(mergeUsageTrackDays(items.map(item=>item.row.usageTrackDays)),usageTrackKeysByDay);
    const usageSessions=Object.keys(usageTrackDays).length;
    const usageDepthSum=Object.values(usageDays).reduce((a,b)=>a+b,0);
    const usageLastPlayedAt=Math.max(0,...items.map(item=>item.row.usageLastPlayedAt));
    const usageDepth=usageSessions?Math.min(1,usageDepthSum/usageSessions):0;
    const usageActivity=qualifiedUsageActivity(items.flatMap(item=>item.row.usageActivity||[]));
    const usageRaw=playlistUsagePoints(usageTrackDays,usageActivity,undefined,usageTrackKeysByDay).score;
    rows.push({...chosen,usageActivity,usageTrackKeysByDay,usageTrackDays,usageDays,usageSessions,usageDepthSum,usageLastPlayedAt,key,avg,level,coverage,legacyRaw:contentRaw,usageRaw,usageDepth,
      aliases:items.map(item=>({deviceId:item.projection.deviceId,platform:item.projection.platform,localId:item.row.localId}))});
  }
  const legacyScores=rows.map(row=>playlistAbsoluteContentScore(row.legacyRaw));
  const usageScores=rows.map(row=>row.usageRaw);
  const globalConfidence=1;
  const ranked:CanonicalPlaylistRankRow[]=rows.map((row,index)=>{
    const confidence=1,legacyScore=legacyScores[index],usageScore=row.usageSessions>0?usageScores[index]:0;
    const usageEvidence=usageScore*confidence;
    const contentWeight=playlistContentWeight(row.name);
    const score=contentWeight*legacyScore+(1-contentWeight)*usageEvidence;
    const {legacyRaw:_,usageRaw:__,...clean}=row;
    return {...clean,rank:0,score,legacyScore,usageScore,confidence,globalConfidence};
  });
  ranked.sort((a,b)=>b.score-a.score||b.effectiveHours-a.effectiveHours||b.avg-a.avg||a.key.localeCompare(b.key,'vi'));
  return ranked.map((row,index)=>({...row,rank:index+1}));
}

const SUPERSEDED_PROJECTIONS_KEY='playlist_rank_superseded_projections_v1';
async function supersededProjections(db:D1Database):Promise<Record<string,string>>{
  const row=await db.prepare('SELECT value FROM settings WHERE key=?1').bind(SUPERSEDED_PROJECTIONS_KEY).first<{value:string}>();
  try{
    const value=JSON.parse(row?.value||'{}');
    if(!value||typeof value!=='object'||Array.isArray(value))return {};
    return Object.fromEntries(Object.entries(value).filter(([old,next])=>typeof next==='string'&&next.length>0&&old!==next)) as Record<string,string>;
  }catch{return {};}
}
export async function bumpPlaylistProjectionRevision(db:D1Database){
  try{
    await db.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES('playlist-projection','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1").bind().run();
  }catch{
    // Minimal test fixtures may not create cache_revisions.
  }
}

// Explicit replacement only: similar names and the same platform never prove
// that two installations are the same source. Retain the original payloads.
async function supersedeProjection(db:D1Database,input:Record<string,unknown>,env?:Env){
  const previous=text(input.previousDeviceId,200),replacement=text(input.replacementDeviceId,200);
  if(!previous||!replacement||previous===replacement)return {ok:false as const,error:'invalid_projection_replacement'};
  const retired=await supersededProjections(db);
  if(retired[previous]===replacement)return {ok:true as const,...await getCanonicalPlaylistRanks(db,false,env)};
  if(retired[previous]||retired[replacement])return {ok:false as const,error:'projection_already_superseded'};
  const result=await db.prepare('SELECT device_id deviceId,platform,submitted_at submittedAt,payload_json payloadJson FROM playlist_rank_device_projections WHERE device_id IN (?1,?2)').bind(previous,replacement).all<{deviceId:string;platform:string;submittedAt:number;payloadJson:string}>();
  const old=result.results?.find(r=>r.deviceId===previous),next=result.results?.find(r=>r.deviceId===replacement);
  if(!old||!next||old.platform!==next.platform||Number(next.submittedAt)<=Number(old.submittedAt))return {ok:false as const,error:'unverified_projection_replacement'};
  if(!cleanRows(JSON.parse(next.payloadJson)).length)return {ok:false as const,error:'empty_projection_replacement'};
  await db.prepare(`INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=json_patch(settings.value,excluded.value)`)
    .bind(SUPERSEDED_PROJECTIONS_KEY,JSON.stringify({[previous]:replacement})).run();
  await bumpPlaylistProjectionRevision(db);
  return {ok:true as const,...await getCanonicalPlaylistRanks(db,false,env)};
}

async function deviceProjections(db:D1Database){
  const result=await db.prepare(`SELECT device_id deviceId,platform,revision,payload_json payloadJson,submitted_at submittedAt
    FROM playlist_rank_device_projections WHERE submitted_at>=?1 ORDER BY device_id`)
    .bind(Date.now()-90*86400000).all<{deviceId:string;platform:Platform;revision:string;payloadJson:string;submittedAt:number}>();
  const retired=await supersededProjections(db);
  return (result.results||[]).filter(row=>!retired[row.deviceId]).flatMap(row=>{
    try{return [{deviceId:row.deviceId,platform:row.platform,revision:row.revision,submittedAt:Number(row.submittedAt),rows:cleanRows(JSON.parse(row.payloadJson))}];}
    catch{return [];}
  }).filter(projection=>projection.rows.length);
}

/** Resolve only unique exact metadata identities; ambiguous editions remain separate.
 * Projection payloads stay intact so future identity corrections can be replayed. */
async function canonicalizeUsageIdentities(db:D1Database, projections:DeviceProjection[]){
  if(!projections.some(p=>p.rows.some(r=>Object.values(r.usageTrackKeysByDay||{}).some(keys=>keys.some(k=>k.startsWith('meta:'))))))return;
  const result=await db.prepare('SELECT id,title,artist,album FROM tracks').bind().all<{id:string;title:string;artist:string;album:string}>();
  const aliases=new Map<string,string|null>();
  for(const track of result.results||[]){
    const parts=[track.title,track.artist,track.album].map(v=>(v||'').trim().toLowerCase());
    if(!parts[0]||!parts[1])continue;
    const key='meta:'+JSON.stringify(parts), id='track:'+track.id;
    if(!aliases.has(key))aliases.set(key,id);
    else if(aliases.get(key)!==id)aliases.set(key,null);
  }
  for(const projection of projections)for(const row of projection.rows){
    for(const [day,keys] of Object.entries(row.usageTrackKeysByDay||{})){
      const normalized=[...new Set(keys.map(key=>aliases.get(key)||key))].sort();
      row.usageTrackKeysByDay![day]=normalized;
      // Replace counts proved by these keys; retain larger legacy-only evidence.
      if(row.usageTrackDays?.[day]===keys.length)row.usageTrackDays[day]=normalized.length;
    }
  }
}

async function loadAlbumActivity(db:D1Database,env?:Env):Promise<{artist:string;album:string;lastPlayedAt:number}[]>{
  const query=async()=>((await db.prepare(`SELECT COALESCE(NULLIF(t.album_artist,''),t.artist) artist,t.album,
    MAX(COALESCE(p.played_at,CAST(strftime('%s',p.play_date || ' ' || printf('%02d:%02d:00',COALESCE(p.hour,0),COALESCE(p.minute,0)),'-7 hours') AS INTEGER))) lastPlayedAt
    FROM plays p JOIN tracks t ON t.id=p.track_id
    WHERE t.album IS NOT NULL AND t.album<>''
    GROUP BY COALESCE(NULLIF(t.album_artist,''),t.artist),t.album
    ORDER BY artist,t.album`).bind().all<{artist:string;album:string;lastPlayedAt:number}>()).results||[]);
  if(env)return memo(env,'album-activity',query);
  return query();
}

export async function getCanonicalPlaylistRanks(db:D1Database,activityOnly=false,env?:Env,options?:{includeAlbumActivity?:boolean}){
  const [projections,settings]=await Promise.all([deviceProjections(db),getPlaylistRankingSettings(db)]);
  // Folder metadata includes unranked playlists and comes only from Mac's live tree.
  const mac = projections.filter(p=>p.platform==='mac'&&p.rows.some(r=>r.folder)).sort((a,b)=>b.submittedAt-a.submittedAt||a.deviceId.localeCompare(b.deviceId))[0];
  const folders = mac?.rows.filter(r=>r.folder).map(r=>({id:r.localId,name:r.name,folder:r.folder!})) || [];
  const playlistActivity=[...canonicalGroups(projections).values()].map(items=>({
    name:items[0].row.name,
    lastPlayedAt:Math.max(0,...items.map(item=>item.row.usageLastPlayedAt)),
    aliases:items.map(item=>({deviceId:item.projection.deviceId,platform:item.projection.platform,localId:item.row.localId})),
  }));
  const albumActivity=options?.includeAlbumActivity===false?[]:await loadAlbumActivity(db,env);
  if(activityOnly)return {playlistActivity,albumActivity,rows:[] as ReturnType<typeof canonicalRanks>};
  await canonicalizeUsageIdentities(db,projections);
  return {preferences:settings?.preferences||[],albumActivity,playlistActivity,folders,formula:settings?.formula||DEFAULT_PLAYLIST_RANKING_FORMULA,devices:projections.map(({deviceId,platform,revision,submittedAt,rows})=>({deviceId,platform,revision,submittedAt,playlistCount:rows.length})),rows:canonicalRanks(projections,settings)};
}

// A device roster can prove a rename by persistent ID. Keep preference values
// and their original timestamps; only refresh identity so other device IDs can
// resolve the same unique current name. Never infer a rename from similar names.
async function reconcilePreferenceIdentities(db:D1Database,projection:DeviceProjection){
  const settings=await getPlaylistRankingSettings(db);
  const normalize=(id:string)=>id.normalize('NFC').trim().toLowerCase();
  for(const preference of settings?.preferences || []){
    const exact=projection.rows.filter(row=>preference.ids.includes(normalize(row.localId)));
    const named=projection.rows.filter(row=>fold(row.name)===preference.nameKey);
    const candidates=exact.length===1?exact:exact.length===0&&named.length===1?named:[];
    if(candidates.length!==1)continue;
    const row=candidates[0];
    if(projection.rows.filter(other=>fold(other.name)===fold(row.name)).length!==1)continue;
    if((settings?.preferences||[]).some(other=>other!==preference&&other.nameKey===fold(row.name)))continue;
    if(preference.name===row.name&&preference.ids.includes(normalize(row.localId)))continue;
    const field=preference.favorite?'favorite':preference.hidden?'hidden':'rankExcluded';
    const stamp=preference[field];
    if(!stamp)continue;
    await savePlaylistPreferenceCommand(db,{...stamp,field,playlist:{id:row.localId,name:row.name}});
  }
}

export async function savePlaylistRankProjection(db:D1Database,input:unknown,env?:Env){
  if(input&&typeof input==='object'&&(input as any).action==='supersede')return supersedeProjection(db,input as Record<string,unknown>,env);
  const projection=cleanProjection(input);
  if(!projection)return {ok:false as const,error:'invalid_playlist_rank_projection'};
  const retired=await supersededProjections(db);
  if(retired[projection.deviceId])return {ok:false as const,error:'playlist_projection_superseded',replacementDeviceId:retired[projection.deviceId]};
  // The server timestamp is authoritative. Clients may have skewed clocks and
  // an unchanged roster still needs a low-frequency lease refresh so it does
  // not disappear from the shared pool after 90 days. Seven days keeps the
  // projection alive without turning ordinary app launches into D1 writes.
  const receivedAt=Date.now(),refreshBefore=receivedAt-7*86400000;
  let payload=JSON.stringify(projection.rows);
  const existing=await db.prepare('SELECT platform,revision,payload_json payloadJson,submitted_at submittedAt FROM playlist_rank_device_projections WHERE device_id=?1')
    .bind(projection.deviceId).first<{platform:string;revision:string;payloadJson:string;submittedAt:number}>();
  if(existing?.platform===projection.platform){
    const previous=new Map<string,any>(JSON.parse(existing.payloadJson).map((row:any)=>[row.localId,row]));
    for(const row of projection.rows){const old=previous.get(row.localId);if(old&&fold(old.name)===fold(row.name))row.usageLastPlayedAt=Math.max(row.usageLastPlayedAt,Number(old.usageLastPlayedAt)||0);}
    payload=JSON.stringify(projection.rows);
  }
  if(!existing||existing.platform!==projection.platform||existing.revision!==projection.revision||existing.payloadJson!==payload||Number(existing.submittedAt)<refreshBefore){
    await db.prepare(`INSERT INTO playlist_rank_device_projections(device_id,platform,revision,payload_json,submitted_at,updated_at)
      VALUES(?1,?2,?3,?4,?5,datetime('now')) ON CONFLICT(device_id) DO UPDATE SET
      platform=excluded.platform,revision=excluded.revision,payload_json=excluded.payload_json,
      submitted_at=excluded.submitted_at,updated_at=excluded.updated_at`)
      .bind(projection.deviceId,projection.platform,projection.revision,payload,receivedAt).run();
    await bumpPlaylistProjectionRevision(db);
  }
  await reconcilePreferenceIdentities(db,projection);
  return {ok:true as const,...await getCanonicalPlaylistRanks(db,false,env)};
}


// Activity-only updates preserve all scoring inputs, revision and roster authority.
export async function savePlaylistActivity(db:D1Database,input:any,env?:Env) {
  if(!input||!['ios','mac'].includes(input.platform)||typeof input.deviceId!=='string'||!Array.isArray(input.rows)||input.rows.length>5000)return {ok:false as const,error:'invalid_playlist_activity'};
  const retired=await supersededProjections(db);
  if(retired[input.deviceId])return {ok:false as const,error:'playlist_projection_superseded'};
  const existing=await db.prepare('SELECT platform,payload_json payloadJson FROM playlist_rank_device_projections WHERE device_id=?1').bind(input.deviceId).first<{platform:string;payloadJson:string}>();
  if(existing&&existing.platform===input.platform){
    const incoming=new Map<string,number>();
    for(const row of input.rows){
      const time=Number(row?.lastPlayedAt);
      if(typeof row?.localId==='string'&&Number.isFinite(time)&&time>0&&time<=Date.now()/1000+300)incoming.set(row.localId,Math.max(incoming.get(row.localId)||0,time));
    }
    const rows=JSON.parse(existing.payloadJson);
    let changed=false;
    for(const row of rows){const time=incoming.get(row.localId)||0;if(time>Number(row.usageLastPlayedAt||0)){row.usageLastPlayedAt=time;changed=true;}}
    if(changed){
      await db.prepare('UPDATE playlist_rank_device_projections SET payload_json=?1 WHERE device_id=?2 AND payload_json=?3').bind(JSON.stringify(rows),input.deviceId,existing.payloadJson).run();
      await bumpPlaylistProjectionRevision(db);
    }
  }
  return {ok:true as const,...await getCanonicalPlaylistRanks(db,true,env)};
}

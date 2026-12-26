export type PlaylistKeywordRule={keyword:string;enabled:boolean;match?:'contains'|'exact'|'rawContains'|'word'};
export type PlaylistRankHistoryPoint={id:string;name:string;rank:number};
export type PlaylistRankHistorySnapshot={period:string;rows:PlaylistRankHistoryPoint[]};
export type PlaylistPreferenceField='rankExcluded'|'hidden'|'favorite';
export type PlaylistPreferenceStamp={value:boolean;updatedAt:number;deviceId:string;commandId:string};
export type PlaylistPreference={ids:string[];name:string;nameKey:string;rankExcluded?:PlaylistPreferenceStamp;hidden?:PlaylistPreferenceStamp;favorite?:PlaylistPreferenceStamp};
export type PlaylistPreferenceCommand={
  commandId:string;
  playlist:{id?:string;name:string};
  field:PlaylistPreferenceField;
  value:boolean;
  updatedAt:number;
  deviceId:string;
};
export type PlaylistRankingFormula={
  coverageTarget:number;
  coverageExponent:number;
  recencyExponent:number;
  recencyDays:[number,number,number,number];
  recencyFactors:[number,number,number,number,number];
};
export const DEFAULT_PLAYLIST_RANKING_FORMULA:PlaylistRankingFormula={
  coverageTarget:20,coverageExponent:.5,recencyExponent:1.5,
  recencyDays:[30,90,180,365],recencyFactors:[1,.55,.35,.2,.1],
};
export type PlaylistRankingSettings={
  keywords:PlaylistKeywordRule[];
  keywordsUpdatedAt?:number;
  /** Compatibility projection for clients predating reversible preferences. */
  excludes:string[];
  history:PlaylistRankHistorySnapshot[];
  preferences:PlaylistPreference[];
  /** Old whole-list edits are retained separately from per-playlist LWW fields. */
  legacyExcludes?:string[];
  /** Raw caller casing retained only to project excludes for installed old clients. */
  legacyIdAliases?:Record<string,string[]>;
  formula:PlaylistRankingFormula;
  updatedAt?:string;
};

export const PLAYLIST_RANKING_SETTINGS_KEY='playlist_ranking_settings';

const fold=(value:unknown)=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const normalizedID=(value:unknown)=>String(value || '').normalize('NFC').trim().toLocaleLowerCase('en-US').slice(0,300);
const validMatch=(value:unknown):PlaylistKeywordRule['match']|undefined=>
  value==='contains'||value==='exact'||value==='rawContains'||value==='word'?value:undefined;
const finite=(value:unknown,fallback:number)=>Number.isFinite(Number(value))?Number(value):fallback;
const clamp=(value:unknown,min:number,max:number,fallback:number)=>Math.min(max,Math.max(min,finite(value,fallback)));

export function cleanPlaylistRankingFormula(value:unknown):PlaylistRankingFormula{
  const source=value&&typeof value==='object'?value as Partial<PlaylistRankingFormula>:{};
  const days=Array.isArray(source.recencyDays)?source.recencyDays:DEFAULT_PLAYLIST_RANKING_FORMULA.recencyDays;
  const first=Math.round(clamp(days[0],1,3647,30));
  const second=Math.round(clamp(days[1],first+1,3648,Math.max(90,first+1)));
  const third=Math.round(clamp(days[2],second+1,3649,Math.max(180,second+1)));
  const fourth=Math.round(clamp(days[3],third+1,3650,Math.max(365,third+1)));
  const factors=Array.isArray(source.recencyFactors)?source.recencyFactors:DEFAULT_PLAYLIST_RANKING_FORMULA.recencyFactors;
  return {
    coverageTarget:Math.round(clamp(source.coverageTarget,1,100,20)),
    coverageExponent:clamp(source.coverageExponent,.1,3,.5),
    recencyExponent:clamp(source.recencyExponent,.1,5,1.5),
    recencyDays:[first,second,third,fourth],
    recencyFactors:DEFAULT_PLAYLIST_RANKING_FORMULA.recencyFactors.map((fallback,index)=>clamp(factors[index],0,1,fallback)) as PlaylistRankingFormula['recencyFactors'],
  };
}

function cleanKeywords(value:unknown,max=200):PlaylistKeywordRule[]{
  const source=Array.isArray(value)?value:[];
  const out:PlaylistKeywordRule[]=[],seen=new Set<string>();
  for(const item of source){
    const raw=typeof item==='string'?item:(item as any)?.keyword;
    const keyword=String(raw || '').trim().replace(/\s+/g,' ');
    const key=keyword.includes('_')?keyword.toLowerCase():fold(keyword);
    if(!keyword || keyword.length>300 || !key || seen.has(key))continue;
    seen.add(key);
    out.push({keyword,enabled:(item as any)?.enabled!==false,match:validMatch((item as any)?.match)});
    if(out.length>=max)break;
  }
  return out;
}

function cleanExcludes(value:unknown,max=1000):string[]{
  const source=Array.isArray(value)?value:[];
  const out:string[]=[],seen=new Set<string>();
  for(const item of source){
    const key=String(item || '').trim();
    const folded=fold(key);
    if(!key || key.length>300 || !folded || seen.has(folded))continue;
    seen.add(folded);
    out.push(key);
    if(out.length>=max)break;
  }
  return out;
}

function cleanIdAliases(value:unknown):Record<string,string[]>{
  if(!value||typeof value!=='object'||Array.isArray(value))return {};
  const out:Record<string,string[]>={};
  for(const [rawKey,rawValues] of Object.entries(value as Record<string,unknown>).slice(0,1000)){
    const key=normalizedID(rawKey);
    if(!key||!Array.isArray(rawValues))continue;
    const values=[...new Set(rawValues.map(item=>String(item||'').normalize('NFC').trim()).filter(Boolean))].slice(0,20).sort();
    if(values.length)out[key]=values;
  }
  return out;
}

function cleanStamp(value:unknown):PlaylistPreferenceStamp|undefined{
  const row=value && typeof value==='object' ? value as Record<string,unknown> : null;
  const updatedAt=Number(row?.updatedAt);
  const deviceId=String(row?.deviceId || '').normalize('NFC').trim().slice(0,200);
  const commandId=String(row?.commandId || '').normalize('NFC').trim().slice(0,200);
  if(!row || typeof row.value!=='boolean' || !Number.isSafeInteger(updatedAt) || updatedAt<=0 || !deviceId || !commandId)return undefined;
  return {value:row.value,updatedAt,deviceId,commandId};
}

function stampOrder(stamp:PlaylistPreferenceStamp){return [stamp.updatedAt,stamp.deviceId,stamp.commandId] as const;}
function newerStamp(a:PlaylistPreferenceStamp,b:PlaylistPreferenceStamp|undefined){
  if(!b)return true;
  const aa=stampOrder(a),bb=stampOrder(b);
  return aa[0]!==bb[0]?aa[0]>bb[0]:aa[1]!==bb[1]?aa[1]>bb[1]:aa[2]>bb[2];
}

function cleanPreferences(value:unknown,max=1000):PlaylistPreference[]{
  if(!Array.isArray(value))return [];
  const out:PlaylistPreference[]=[];
  for(const item of value.slice(0,max)){
    if(!item || typeof item!=='object')continue;
    const row=item as Record<string,unknown>;
    const ids=[...new Set((Array.isArray(row.ids)?row.ids:[]).map(normalizedID).filter(Boolean))].slice(0,20).sort();
    const name=String(row.name || '').normalize('NFC').trim().replace(/\s+/g,' ').slice(0,300);
    const nameKey=fold(name || row.nameKey).slice(0,300);
    if(!nameKey)continue;
    const rankExcluded=cleanStamp(row.rankExcluded),hidden=cleanStamp(row.hidden),favorite=cleanStamp(row.favorite);
    if(!rankExcluded&&!hidden&&!favorite)continue;
    out.push({ids,name:name||nameKey,nameKey,...(rankExcluded?{rankExcluded}:{}),...(hidden?{hidden}:{}),...(favorite?{favorite}:{})});
  }
  return out.sort((a,b)=>a.nameKey.localeCompare(b.nameKey)||String(a.ids[0]||'').localeCompare(String(b.ids[0]||'')));
}

function projectedExcludes(legacy:unknown,preferences:PlaylistPreference[],aliases:Record<string,string[]>={}){
  const result=new Set(cleanExcludes(legacy));
  for(const preference of preferences){
    if(preference.rankExcluded?.value){
      for(const id of preference.ids)result.add(id);
      for(const id of preference.ids)for(const alias of aliases[id] || [])result.add(alias);
      result.add(preference.nameKey);
    }
  }
  return [...result].slice(0,1000);
}

export function cleanPlaylistRankHistory(value:unknown,maxSnapshots=36,maxRows=1000):PlaylistRankHistorySnapshot[]{
  const source=Array.isArray(value)?value.slice(-maxSnapshots):[];
  const periods=new Map<string,Map<string,PlaylistRankHistoryPoint>>();
  for(const snapshot of source){
    const period=typeof (snapshot as any)?.period==='string'?String((snapshot as any).period).trim().slice(0,32):'';
    if(!period || !Array.isArray((snapshot as any)?.rows))continue;
    const rows=periods.get(period) || new Map<string,PlaylistRankHistoryPoint>();
    for(const item of (snapshot as any).rows.slice(0,maxRows)){
      const id=typeof item?.id==='string'?item.id.trim().slice(0,300):'';
      const name=typeof item?.name==='string'?item.name.trim().slice(0,300):'';
      const rank=Number(item?.rank);
      if(!id || !name || !Number.isInteger(rank) || rank<=0 || rank>100000)continue;
      rows.set(id,{id,name,rank});
    }
    if(rows.size)periods.set(period,rows);
  }
  return [...periods].slice(-maxSnapshots).map(([period,rows])=>({period,rows:[...rows.values()]}));
}

function parseSettings(value:string|undefined|null):PlaylistRankingSettings|null{
  if(!value)return null;
  try{
    const parsed=JSON.parse(value);
    if(!parsed || typeof parsed!=='object')return null;
    const preferences=cleanPreferences((parsed as any).preferences);
    const legacyExcludes=cleanExcludes('legacyExcludes' in (parsed as any)?(parsed as any).legacyExcludes:(parsed as any).excludes);
    const legacyIdAliases=cleanIdAliases((parsed as any).legacyIdAliases);
    return {
      keywords:cleanKeywords((parsed as any).keywords),
      keywordsUpdatedAt:Math.max(0,Number((parsed as any).keywordsUpdatedAt)||0),
      excludes:projectedExcludes(legacyExcludes,preferences,legacyIdAliases),
      history:cleanPlaylistRankHistory((parsed as any).history),
      preferences,
      legacyExcludes,
      legacyIdAliases,
      formula:cleanPlaylistRankingFormula((parsed as any).formula),
      updatedAt:typeof (parsed as any).updatedAt==='string'?(parsed as any).updatedAt:undefined,
    };
  }catch{return null;}
}

export async function getPlaylistRankingSettings(db:D1Database):Promise<PlaylistRankingSettings|null>{
  const row=await db.prepare('SELECT value FROM settings WHERE key=?1').bind(PLAYLIST_RANKING_SETTINGS_KEY).first<{value:string}>();
  return parseSettings(row?.value);
}

async function rawSettings(db:D1Database){
  return db.prepare('SELECT value FROM settings WHERE key=?1').bind(PLAYLIST_RANKING_SETTINGS_KEY).first<{value:string}>();
}
const changed=(result:D1Result)=>Number(result.meta?.changes || 0)>0;

export async function savePlaylistRankingSettings(db:D1Database,input:unknown):Promise<PlaylistRankingSettings>{
  const body=input && typeof input==='object' ? input as Record<string,unknown> : {};
  for(let attempt=0;attempt<8;attempt++){
    const raw=await rawSettings(db);
    const current=parseSettings(raw?.value) || {keywords:[],excludes:[],legacyExcludes:[],legacyIdAliases:{},history:[],preferences:[],formula:DEFAULT_PLAYLIST_RANKING_FORMULA};
    const legacyExcludes='excludes' in body ? cleanExcludes(body.excludes) : current.legacyExcludes || [];
    const preferences=cleanPreferences(current.preferences);
    const editStamp=Math.max(0,Number(body.keywordsUpdatedAt)||0);
    const acceptsKeywords='keywords' in body&&(!(current.keywordsUpdatedAt||0)||editStamp>(current.keywordsUpdatedAt||0));
    const next:PlaylistRankingSettings={
      keywords:acceptsKeywords?cleanKeywords(body.keywords):current.keywords,
      keywordsUpdatedAt:acceptsKeywords?editStamp:current.keywordsUpdatedAt,
      excludes:projectedExcludes(legacyExcludes,preferences,current.legacyIdAliases),
      legacyExcludes,
      legacyIdAliases:current.legacyIdAliases,
      history:'history' in body ? cleanPlaylistRankHistory(body.history) : current.history,
      preferences,
      formula:'formula' in body ? cleanPlaylistRankingFormula(body.formula) : current.formula,
      updatedAt:new Date().toISOString(),
    };
    // A repeated settings save must not rewrite the row or advance updatedAt.
    if(JSON.stringify([next.keywords,next.keywordsUpdatedAt,next.legacyExcludes,next.legacyIdAliases,next.preferences,next.history,next.formula])===JSON.stringify([current.keywords,current.keywordsUpdatedAt,current.legacyExcludes,current.legacyIdAliases,current.preferences,current.history,current.formula]))return current;
    const json=JSON.stringify(next);
    const result=raw
      ? await db.prepare('UPDATE settings SET value=?1 WHERE key=?2 AND value=?3').bind(json,PLAYLIST_RANKING_SETTINGS_KEY,raw.value).run()
      : await db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?1,?2)').bind(PLAYLIST_RANKING_SETTINGS_KEY,json).run();
    if(changed(result))return next;
  }
  throw new Error('playlist_ranking_settings_conflict');
}

function cleanPreferenceCommand(value:unknown):PlaylistPreferenceCommand|null{
  const body=value && typeof value==='object' ? value as Record<string,unknown> : null;
  const playlist=body?.playlist && typeof body.playlist==='object' ? body.playlist as Record<string,unknown> : null;
  const commandId=String(body?.commandId || '').normalize('NFC').trim().slice(0,200);
  const deviceId=String(body?.deviceId || '').normalize('NFC').trim().slice(0,200);
  const id=String(playlist?.id || '').normalize('NFC').trim().slice(0,300),name=String(playlist?.name || '').normalize('NFC').trim().replace(/\s+/g,' ').slice(0,300);
  const field=body?.field,updatedAt=Number(body?.updatedAt);
  if(!commandId||!deviceId||!name||!(field==='rankExcluded'||field==='hidden'||field==='favorite')||typeof body?.value!=='boolean'||!Number.isSafeInteger(updatedAt)||updatedAt<=0)return null;
  return {commandId,playlist:{...(id?{id}:{}),name},field,value:body.value,updatedAt,deviceId};
}

/** Merge one offline-safe per-playlist field without replacing unrelated devices' edits. */
export async function savePlaylistPreferenceCommand(db:D1Database,input:unknown):Promise<
  {ok:true;commandId:string;settings:PlaylistRankingSettings;syncCursor:number}|{ok:false;error:string}
>{
  const command=cleanPreferenceCommand(input);
  if(!command)return {ok:false,error:'invalid_playlist_preference_command'};
  for(let attempt=0;attempt<8;attempt++){
    const raw=await rawSettings(db);
    const current=parseSettings(raw?.value) || {keywords:[],excludes:[],legacyExcludes:[],legacyIdAliases:{},history:[],preferences:[],formula:DEFAULT_PLAYLIST_RANKING_FORMULA};
    const rawId=String(command.playlist.id || '').normalize('NFC').trim(),id=normalizedID(rawId),name=command.playlist.name,nameKey=fold(name).slice(0,300);
    const exact=id?current.preferences.findIndex(row=>row.ids.includes(id)):-1;
    const byName=current.preferences.map((row,index)=>({row,index})).filter(item=>nameKey&&item.row.nameKey===nameKey);
    const match=exact>=0?exact:byName.length===1?byName[0].index:-1;
    const preferences=cleanPreferences(current.preferences);
    const row:PlaylistPreference=match>=0?{...preferences[match],ids:[...preferences[match].ids]}:{ids:[],name:name||nameKey,nameKey};
    if(id&&!row.ids.includes(id))row.ids.push(id);
    row.ids.sort();
    if(name){row.name=name;row.nameKey=nameKey;}
    const stamp:PlaylistPreferenceStamp={value:command.value,updatedAt:command.updatedAt,deviceId:command.deviceId,commandId:command.commandId};
    if(newerStamp(stamp,row[command.field]))row[command.field]=stamp;
    if(match>=0)preferences[match]=row;else preferences.push(row);
    const matchingLegacy=(value:string)=>normalizedID(value)===id || (!!nameKey&&fold(value)===nameKey) || row.ids.includes(normalizedID(value));
    const legacyExcludes=(current.legacyExcludes || []).filter(value=>!matchingLegacy(value));
    const legacyIdAliases=cleanIdAliases(current.legacyIdAliases);
    if(id&&rawId)legacyIdAliases[id]=[...new Set([...(legacyIdAliases[id] || []),rawId])].slice(0,20).sort();
    const next:PlaylistRankingSettings={...current,legacyExcludes,legacyIdAliases,preferences:cleanPreferences(preferences),updatedAt:new Date().toISOString(),excludes:[]};
    next.excludes=projectedExcludes(next.legacyExcludes,next.preferences,next.legacyIdAliases);
    const same=JSON.stringify([next.legacyExcludes,next.legacyIdAliases,next.preferences])===JSON.stringify([current.legacyExcludes,current.legacyIdAliases,current.preferences]);
    let settings=current;
    if(!same){
      const json=JSON.stringify(next);
      const result=raw
        ? await db.prepare('UPDATE settings SET value=?1 WHERE key=?2 AND value=?3').bind(json,PLAYLIST_RANKING_SETTINGS_KEY,raw.value).run()
        : await db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?1,?2)').bind(PLAYLIST_RANKING_SETTINGS_KEY,json).run();
      if(!changed(result))continue;
      settings=next;
    }
    const cursor=await db.prepare('SELECT COALESCE(MAX(seq),0) AS cursor FROM local_sync_changes').bind().first<{cursor:number}>();
    return {ok:true,commandId:command.commandId,settings,syncCursor:Number(cursor?.cursor)||0};
  }
  return {ok:false,error:'playlist_ranking_settings_conflict'};
}

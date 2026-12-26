import {randomCollectionKey,cleanRandomPreference,type RandomPlaybackPreference} from '../../shared/random-playback';
const prefix='random_playback_v1:';
export async function getRandomPlayback(db:D1Database){
 const result=await db.prepare('SELECT value FROM settings WHERE substr(key,1,?1)=?2').bind(prefix.length,prefix).all<{value:string}>();
 return result.results.flatMap(row=>{try{const r=cleanRandomPreference(JSON.parse(row.value));return r?[r]:[];}catch{return [];}});
}
export async function saveRandomPlayback(db:D1Database,input:unknown):Promise<RandomPlaybackPreference|null>{
 const row=cleanRandomPreference(input);if(!row)return null;
 const key=prefix+randomCollectionKey(row);
 await db.prepare(`INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value
 WHERE json_extract(excluded.value,'$.updatedAt')>json_extract(settings.value,'$.updatedAt')
 OR (json_extract(excluded.value,'$.updatedAt')=json_extract(settings.value,'$.updatedAt') AND json_extract(excluded.value,'$.commandId')>json_extract(settings.value,'$.commandId'))`).bind(key,JSON.stringify(row)).run();
 const saved=await db.prepare('SELECT value FROM settings WHERE key=?1').bind(key).first<{value:string}>();
 return saved?cleanRandomPreference(JSON.parse(saved.value)):null;
}

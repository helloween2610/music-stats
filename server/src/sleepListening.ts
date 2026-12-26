import type {Env} from './index';
import {normalizeSleepContext,sleepCreditMilli,type SleepListeningContext} from '../../shared/sleep-listening';
export {normalizeSleepContext};
export const SLEEP_REVOKE_PREFIX='sleep-revoke:v1:';
export const SLEEP_PREFIX='sleep-play:v1:';
// A canonical play owns at most one adjustment. Settings already has durable
// local-sync/change tracking; immutable rows survive AP/native ID promotion.
export async function attachSleepPlay(env:Env,playId:number,context:SleepListeningContext|null,eventId:string){
  if(!context)return;
  await env.DB.prepare(`INSERT OR IGNORE INTO settings(key,value)
    SELECT ?1,json_patch(?2,COALESCE((SELECT value FROM settings WHERE key=?4),'{}')) WHERE EXISTS(SELECT 1 FROM plays WHERE id=?3)`)
    .bind(SLEEP_PREFIX+playId,JSON.stringify({...context,eventId,creditMilli:sleepCreditMilli(context.queueCount,context.mode,context.sessionPosition)}),playId,SLEEP_REVOKE_PREFIX+context.sessionId).run();
}
export function transferSleepPlay(env:Env,from:number,to:number){
  return env.DB.prepare('INSERT OR IGNORE INTO settings(key,value) SELECT ?1,value FROM settings WHERE key=?2')
    .bind(SLEEP_PREFIX+to,SLEEP_PREFIX+from);
}
export const sleepCreditSQL=(alias='p')=>`CASE WHEN EXISTS(SELECT 1 FROM settings WHERE key='sleep_enabled_v1' AND value='false') THEN 1000 ELSE COALESCE((SELECT CASE WHEN json_extract(value,'$.revokedAt') IS NOT NULL THEN 1000 ELSE json_extract(value,'$.creditMilli') END FROM settings WHERE key='${SLEEP_PREFIX}'||${alias}.id),1000) END`;
export function sleepTotalsSQL(mode:'at'|'ft0424'){
  return `sleep_totals AS (SELECT p.track_id,SUM(1000-${sleepCreditSQL()})/1000.0 sleep_plays,
    SUM((1000-${sleepCreditSQL()})*COALESCE(t.duration_s,0)) sleep_ms,
    SUM((1000-${sleepCreditSQL()})*COALESCE(t.duration_s,0)) sleep_log_ms
    FROM plays p JOIN tracks t ON t.id=p.track_id WHERE p.play_date<=?1 ${mode==='at'?'AND p.play_date>=?2':''}
      AND (t.stop_rating_at IS NULL OR p.play_date<substr(t.stop_rating_at,1,10)
        OR (p.play_date=substr(t.stop_rating_at,1,10) AND (p.played_at IS NULL OR p.played_at<=CAST(strftime('%s',replace(t.stop_rating_at,'T',' '),'-7 hours') AS INTEGER))))
    GROUP BY p.track_id)`;
}
export async function sleepProjection(env:Env,trackId:string,from:string,to:string){
  const rows=(await env.DB.prepare(`SELECT 'sleep-native:'||json_extract(s.value,'$.eventId') eventId,'sleep' ruleType,
    json_extract(s.value,'$.revokedAt') revokedAt,json_extract(s.value,'$.revokeReason') revokeReason,
    1000-(${sleepCreditSQL()}) appliedMilliPlays,
    COALESCE(p.completed_at,p.played_at) awardCompletedAt,p.play_date awardLocalDate,
    1000-json_extract(s.value,'$.creditMilli') deductionMilliPlays,
    (1000-json_extract(s.value,'$.creditMilli'))*COALESCE(t.duration_s,0) deductionDurationMs,
    json_extract(s.value,'$.queueCount') queueCount,json_extract(s.value,'$.sessionId') sessionId,
    json_extract(s.value,'$.mode') sleepMode,json_extract(s.value,'$.sessionPosition') sessionPosition
    FROM plays p JOIN tracks t ON t.id=p.track_id JOIN settings s ON s.key='${SLEEP_PREFIX}'||p.id
    WHERE p.track_id=?1 AND p.play_date BETWEEN ?2 AND ?3 ORDER BY awardCompletedAt DESC`)
    .bind(trackId,from,to).all<any>()).results;
  return {sleepPlays:rows.reduce((n,r)=>n+r.appliedMilliPlays,0)/1000,
    sleepDurationMs:rows.reduce((n,r)=>n+(r.appliedMilliPlays>0?r.deductionDurationMs:0),0),sleepEvents:rows};
}

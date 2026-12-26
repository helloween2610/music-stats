import {sleepCreditSQL} from './sleepListening';
import { inactivityCTEs } from '../../shared/inactivity-ranking';
import { getAllTimeRankingSettings, type AllTimeRankingFormula } from './alltimeRankingSettings';
import type { Env } from './index';

export function inactivityInputs(mode:'at'|'ft0424'='at',trackFilter='') {
  return `decay_tracks AS MATERIALIZED (
    SELECT id track_id,COALESCE(duration_s,0) dur,
      COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) weight,
      ${mode==='at'?'COALESCE(plays_to_12_2024,0)':'0'} baseline,
      MAX('2024-04-01',COALESCE(substr(date_added,1,10),'2024-04-01')) start_day,
      MIN(?1,COALESCE(substr(stop_rating_at,1,10),?1)) end_day
    FROM tracks WHERE COALESCE(no_rating,0)=0 AND COALESCE(comments,'') NOT LIKE '%Archive%'
      AND title NOT LIKE '%archive%' AND COALESCE(album,'') NOT LIKE '%archive%'
      AND COALESCE(genre,'') NOT LIKE '%NHAC%' AND COALESCE(genre,'') NOT LIKE '%PIANO%' ${trackFilter}
  ), decay_activity AS MATERIALIZED (
    SELECT p.track_id,p.play_date day,
      ${mode==='at'?`CASE WHEN p.play_date<?2 THEN 0 WHEN p.source='bonus' THEN p.play_milli ELSE ${sleepCreditSQL()} END`:`CASE WHEN p.source='bonus' THEN p.play_milli ELSE ${sleepCreditSQL()} END`} milli,
      ${mode==='at'?`CASE WHEN p.play_date<?2 THEN 0 WHEN p.source='bonus' THEN p.contribution_duration_ms ELSE p.contribution_duration_ms*${sleepCreditSQL()}/1000.0 END`:`CASE WHEN p.source='bonus' THEN p.contribution_duration_ms ELSE p.contribution_duration_ms*${sleepCreditSQL()}/1000.0 END`} duration_ms,
      p.source<>'bonus' is_play FROM effective_plays p JOIN decay_tracks t USING(track_id)
    WHERE p.play_date<=t.end_day AND p.play_date>='2024-04-01'
  ), decay_global_days AS MATERIALIZED (
    SELECT DISTINCT p.play_date day
    FROM plays p
    WHERE p.play_date IS NOT NULL
      AND COALESCE(p.native_event_id,'') NOT LIKE 'apple-music:count:%'
  )`;
}

export function inactivityProjectionSql(formula:AllTimeRankingFormula) {
  return `WITH RECURSIVE ${inactivityInputs('at','AND id=?3')},${inactivityCTEs(formula)}
    SELECT 'inactivity:v1:'||l.track_id||':'||l.day eventId,'inactivity' ruleType,
      l.day awardLocalDate,CAST(strftime('%s',l.day||' 00:00:00','-7 hours') AS INTEGER) awardCompletedAt,
      l.level,l.anchor anchorDay,l.prev_day periodStart,l.k periodIndex,l.active_days activeDays,
      l.base_milli baseMilli,t.dur durationSeconds,l.policy_version policyVersion,
      COALESCE(json_extract(s.value,'$.amountMilli'),l.assessed_milli) deductionMilliPlays,
      l.amount_milli*CASE WHEN EXISTS(SELECT 1 FROM settings WHERE key='inactivity_enabled_v1' AND value='false') THEN 0 ELSE 1 END appliedMilliPlays,
      CAST(l.amount_milli*t.dur AS INTEGER) deductionDurationMs,
      json_extract(s.value,'$.revokedAt') revokedAt,json_extract(s.value,'$.reason') revokeReason
    FROM decay_ledger l JOIN decay_tracks t USING(track_id)
    LEFT JOIN settings s ON s.key='inactivity:v1:'||l.track_id||':'||l.day
    WHERE l.seq>0 AND (l.assessed_milli>0 OR s.key IS NOT NULL) ORDER BY l.day DESC`;
}
export async function inactivityProjection(env:Env,trackId:string,to?:string) {
  const today=new Date(Date.now()+7*3600000).toISOString().slice(0,10);
  const asOf=to&&to<today?to:today;
  const formula=await getAllTimeRankingSettings(env.DB);
  const {results}=await env.DB.prepare(inactivityProjectionSql(formula)).bind(asOf,env.LASTFM_FROM,trackId).all<any>();
  return {inactivityPlays:results.reduce((sum,r)=>sum+Number(r.appliedMilliPlays),0)/1000,
    inactivityDurationMs:results.reduce((sum,r)=>sum+(Number(r.appliedMilliPlays)>0?Number(r.deductionDurationMs):0),0),deductionEvents:results};
}

import { invalidateHistoricalMonthsFrom } from './history';
import {sleepProjection,SLEEP_PREFIX,normalizeSleepContext,SLEEP_REVOKE_PREFIX} from './sleepListening';
import type { Env } from './index';
import { inactivityProjection } from './inactivityRanking';
import {
  evaluateRediscovery,
  evaluateSustainedLoyaltyEpoch,
  resolveBonusOverlap,
  type OverlapCandidate,
  type SustainedLoyaltyMilestone,
  type TrackPlaySample,
} from '../../shared/bonus-rediscovery-loyalty';

export const BONUS_RULES = ['intentional_start','consecutive_replay','daily_replay','daily_loyalty','discovery_streak','era_journey','track_rediscovery','sustained_loyalty'] as const;
export type BonusRule = typeof BONUS_RULES[number];
const VN_OFFSET = 7 * 3600;

type CanonicalPlay = {
  id:number; track_id:string; native_event_id:string|null; lastfm_uts:number|null;
  played_at:number; completed_at:number|null; native_started_at:number|null;
  native_device:string|null; title:string; artist:string; album:string|null;
  start_reason:string|null; start_intent_id:string|null; source_position:number|null;
  bonus_play_key:string|null;
};
type RuleRow={rule_type:BonusRule;enabled:number;config_json:string;config_version:number;epoch_id:string|null;enabled_from:number|null;disabled_at:number|null};

const localDay=(seconds:number)=>new Date((seconds+VN_OFFSET)*1000).toISOString().slice(0,10);
const addedLocalDay=(value:string)=>{
  if(/^\d{4}-\d{2}-\d{2}(?:$|[ T]\d{2}:\d{2}(?::\d{2})?$)/.test(value))return value.slice(0,10);
  const milliseconds=Date.parse(value);
  return Number.isFinite(milliseconds)?new Date(milliseconds+VN_OFFSET*1000).toISOString().slice(0,10):null;
};
// Canonical play IDs survive Last.fm-first → native promotion. Using the row ID
// prevents a source upgrade from minting a second award for the same play.
const triggerKey=(p:CanonicalPlay)=>p.bonus_play_key||`play:${p.id}`;
const stableHash=async(value:string)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('');
const eventID=async(rule:BonusRule,epoch:string,key:string)=>`bonus-v1:${rule}:${(await stableHash(`${rule}|${epoch}|${key}`)).slice(0,40)}`;
const commandID=(body:any)=>/^[A-Za-z0-9:_-]{12,128}$/.test(String(body?.commandId||''))?String(body.commandId):null;
async function replayCommand(env:Env,id:string,type:string,payload:string){
  const row=await env.DB.prepare('SELECT command_type,payload_hash,result_json FROM bonus_commands WHERE command_id=?1').bind(id).first<any>();
  if(!row)return null;
  if(row.command_type!==type||row.payload_hash!==await stableHash(payload))return {error:'command_conflict'} as const;
  try{return {...JSON.parse(row.result_json),replayed:true}}catch{return {error:'command_result_invalid'} as const}
}
async function cursor(env:Env){return Number((await env.DB.prepare('SELECT cursor FROM local_sync_manifest_state WHERE id=1').first<{cursor:number}>())?.cursor??0)}

async function rules(env:Env){
  return (await env.DB.prepare(`SELECT r.rule_type,r.enabled,r.config_json,r.config_version,
    e.epoch_id,e.enabled_from,e.disabled_at FROM bonus_rule_settings r
    LEFT JOIN bonus_rule_epochs e ON e.rule_type=r.rule_type AND e.disabled_at IS NULL`)
    .all<RuleRow>()).results;
}

const PLAY_COLUMNS=`id,track_id,native_event_id,lastfm_uts,played_at,completed_at,native_started_at,native_device,
  title,artist,album,start_reason,start_intent_id,source_position,bonus_play_key`;

async function insertAward(env:Env,input:{rule:BonusRule;epoch:string;awardKey:string;trackId:string;completedAt:number;milli:number;durationMs:number;evidence:unknown;triggers:{role:string;key:string;playId:number;ordinal:number}[]}){
  const id=await eventID(input.rule,input.epoch,input.awardKey);
  for(const trigger of input.triggers){
    if(await env.DB.prepare('SELECT 1 present FROM settings WHERE key=?1').bind(SLEEP_PREFIX+trigger.playId).first()){
      await deactivateExpected(env,input.rule,input.epoch,input.awardKey);return false;
    }
  }
  const tombstone=await env.DB.prepare('SELECT 1 ok FROM bonus_award_tombstones WHERE event_id=?1').bind(id).first();
  if(tombstone)return false;
  const statements=[env.DB.prepare(`INSERT OR IGNORE INTO bonus_events
    (event_id,rule_type,epoch_id,award_key,track_id,award_completed_at,award_local_date,bonus_milli_plays,bonus_duration_ms,evidence_json)
    VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`)
    .bind(id,input.rule,input.epoch,input.awardKey,input.trackId,input.completedAt,localDay(input.completedAt),input.milli,input.durationMs,JSON.stringify(input.evidence)),
    env.DB.prepare(`UPDATE bonus_events SET track_id=?2,award_completed_at=?3,award_local_date=?4,
      bonus_milli_plays=?5,bonus_duration_ms=?6,evidence_json=?7,revoked_at=NULL,revoke_reason=NULL
      WHERE event_id=?1 AND (track_id IS NOT ?2 OR award_completed_at IS NOT ?3 OR award_local_date IS NOT ?4
        OR bonus_milli_plays IS NOT ?5 OR bonus_duration_ms IS NOT ?6 OR evidence_json IS NOT ?7 OR revoked_at IS NOT NULL)`)
      .bind(id,input.trackId,input.completedAt,localDay(input.completedAt),input.milli,input.durationMs,JSON.stringify(input.evidence)),
    env.DB.prepare('DELETE FROM bonus_event_triggers WHERE bonus_event_id=?1').bind(id),
    ...input.triggers.map(t=>env.DB.prepare(`INSERT OR IGNORE INTO bonus_event_triggers
      (bonus_event_id,trigger_role,trigger_key,play_id,ordinal) VALUES(?1,?2,?3,?4,?5)`)
      .bind(id,t.role,t.key,t.playId,t.ordinal))];
  const [created]=await env.DB.batch(statements);
  return (created.meta.changes??0)>0;
}

async function deactivateExpected(env:Env,rule:BonusRule,epoch:string,awardKey:string,reason='evidence_changed'){
  const id=await eventID(rule,epoch,awardKey);
  await env.DB.prepare(`UPDATE bonus_events SET revoked_at=COALESCE(revoked_at,datetime('now')),
    revoke_reason=?2 WHERE event_id=?1 AND revoked_at IS NULL`).bind(id,reason).run();
}

/** Incremental, deterministic evaluation around newly accepted canonical plays.
 * Rules are inert until an explicit enabled epoch exists. */
export async function evaluateBonusForPlayIds(env:Env,playIDs:number[]){
  const seeds=[...new Set(playIDs.filter(x=>Number.isSafeInteger(x)&&x>0))];
  const enabled=(await rules(env)).filter(r=>r.enabled===1&&r.epoch_id&&r.enabled_from!=null);
  if(!seeds.length||!enabled.length)return {evaluated:0,awarded:0};
  const hasRediscovery=enabled.some(r=>r.rule_type==='track_rediscovery');
  const loyaltyRule=enabled.find(r=>r.rule_type==='sustained_loyalty');
  const expanded=new Set(seeds);
  // Late/out-of-order rows may change the next adjacency award, same-track
  // VN-day awards, B02 rediscovery gaps, or B03 rolling 90-day windows.
  for(const id of seeds){
    const seed=await env.DB.prepare('SELECT id,track_id,play_date,COALESCE(completed_at,played_at) at FROM plays WHERE id=?1').bind(id).first<{id:number;track_id:string|null;play_date:string|null;at:number}>();
    if(!seed)continue;
    const next=(await env.DB.prepare(`SELECT id FROM plays WHERE COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id IS NOT NULL
      AND COALESCE(completed_at,played_at)>=?1 AND
      (COALESCE(completed_at,played_at)>?1 OR (COALESCE(completed_at,played_at)=?1 AND id>?2))
      ORDER BY COALESCE(completed_at,played_at),id LIMIT 4`).bind(seed.at,seed.id).all<{id:number}>()).results;
    const same=seed.track_id?(await env.DB.prepare(`SELECT id FROM plays WHERE COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id=?1
      AND COALESCE(completed_at,played_at)>=?2 AND
      (COALESCE(completed_at,played_at)>?2 OR (COALESCE(completed_at,played_at)=?2 AND id>?3))
      ORDER BY COALESCE(completed_at,played_at),id LIMIT 2`).bind(seed.track_id,seed.at,seed.id).all<{id:number}>()).results:[];
    const sameDayIntents=seed.track_id&&seed.play_date?(await env.DB.prepare(`SELECT id FROM plays WHERE COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%'
      AND track_id=?1 AND play_date=?2 AND start_intent_id IS NOT NULL
      ORDER BY COALESCE(completed_at,played_at),id`).bind(seed.track_id,seed.play_date).all<{id:number}>()).results:[];
    for(const row of [...next,...same,...sameDayIntents])expanded.add(Number(row.id));
    if(seed.track_id && (hasRediscovery || loyaltyRule)){
      const future=(await env.DB.prepare(`SELECT id FROM plays WHERE COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%'
        AND track_id=?1 AND (COALESCE(completed_at,played_at)>?2 OR (COALESCE(completed_at,played_at)=?2 AND id>?3))
        ORDER BY COALESCE(completed_at,played_at),id LIMIT 400`).bind(seed.track_id,seed.at,seed.id).all<{id:number}>()).results;
      for(const row of future)expanded.add(Number(row.id));
    }
  }
  const ids=[...expanded];
  const selected:CanonicalPlay[]=[];
  for(let offset=0;offset<ids.length;offset+=100){
    const part=ids.slice(offset,offset+100),placeholders=part.map((_,i)=>`?${i+1}`).join(',');
    await env.DB.prepare(`UPDATE plays SET bonus_play_key=COALESCE(bonus_play_key,'play:'||id) WHERE id IN (${placeholders})`).bind(...part).run();
    selected.push(...(await env.DB.prepare(`SELECT ${PLAY_COLUMNS}
      FROM plays WHERE id IN (${placeholders}) AND track_id IS NOT NULL AND COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%'`).bind(...part).all<CanonicalPlay>()).results);
  }
  selected.sort((a,b)=>Number(a.completed_at??a.played_at)-Number(b.completed_at??b.played_at)||a.id-b.id);
  const trackLoyaltyCache=new Map<string,{milestones:Map<number,SustainedLoyaltyMilestone>;daysWon:Set<string>}>();
  const loadTrackLoyalty=async(trackId:string,addedDay:string|null,rule:RuleRow)=>{
    const cacheKey=`${trackId}|${rule.epoch_id}`;
    if(trackLoyaltyCache.has(cacheKey))return trackLoyaltyCache.get(cacheKey)!;
    const rows=(await env.DB.prepare(`SELECT p.id,p.play_date day,COALESCE(p.completed_at,p.played_at) completedAt,
        EXISTS(SELECT 1 FROM settings s WHERE s.key='${SLEEP_PREFIX}'||p.id) isSleep
      FROM plays p
      WHERE COALESCE(p.native_event_id,'') NOT LIKE 'apple-music:count:%'
        AND p.track_id=?1
        AND COALESCE(p.completed_at,p.played_at)>=?2
        AND (?3 IS NULL OR COALESCE(p.completed_at,p.played_at)<?3)
      ORDER BY COALESCE(p.completed_at,p.played_at) ASC, p.id ASC`)
      .bind(trackId,Number(rule.enabled_from),rule.disabled_at??null).all<{id:number;day:string;completedAt:number;isSleep:number}>()).results;
    const samples:TrackPlaySample[]=rows.map(r=>({id:Number(r.id),day:String(r.day),completedAt:Number(r.completedAt),isSleepOrRead:Number(r.isSleep)===1}));
    const revokedRows=(await env.DB.prepare(`SELECT award_local_date day FROM bonus_events
      WHERE track_id=?1 AND rule_type='sustained_loyalty' AND revoke_reason='manual_revoke'`).bind(trackId).all<{day:string}>()).results;
    const revokedDays=new Set(revokedRows.map(r=>String(r.day)));
    const milestones=evaluateSustainedLoyaltyEpoch(samples,addedDay,revokedDays);
    const daysWon=new Set([...milestones.values()].map(m=>m.day));
    const entry={milestones,daysWon};
    trackLoyaltyCache.set(cacheKey,entry);
    return entry;
  };
  let awarded=0;
  for(const current of selected){
    const completed=Number(current.completed_at??current.played_at);
    const track=await env.DB.prepare('SELECT duration_s,date_added FROM tracks WHERE id=?1').bind(current.track_id).first<{duration_s:number;date_added:string|null}>();
    if(!track)continue;
    const durationMs=Math.max(0,Math.trunc(Number(track.duration_s)||0)*1000);
    const previous=(await env.DB.prepare(`SELECT ${PLAY_COLUMNS}
      FROM plays WHERE COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id IS NOT NULL AND COALESCE(completed_at,played_at)<=?1
      AND (COALESCE(completed_at,played_at)< ?1 OR (COALESCE(completed_at,played_at)=?1 AND id<?2))
      ORDER BY COALESCE(completed_at,played_at) DESC,id DESC LIMIT 8`).bind(completed,current.id).all<CanonicalPlay>()).results;
    const key=triggerKey(current);
    const currentDay=localDay(completed);
    const currentIsSleep=Boolean(await env.DB.prepare('SELECT 1 ok FROM settings WHERE key=?1').bind(SLEEP_PREFIX+current.id).first());
    const activeRules=enabled.filter(r=>completed>=Number(r.enabled_from)&&(r.disabled_at==null||completed<Number(r.disabled_at)));
    type PendingAward={rule:RuleRow;awardKey:string;milli:number;durationMs:number;evidence:unknown;triggers:{role:string;key:string;playId:number;ordinal:number}[]};
    const pendingAwards=new Map<BonusRule,PendingAward>();
    let b03WonToday=false;

    for(const rule of activeRules){
      if(rule.rule_type==='intentional_start'){
        const reason=current.start_reason;
        const position=current.source_position;
        const intent=current.start_intent_id;
        if(currentIsSleep || !intent || !(reason==='selected_play' || (reason==='selected_play_from_here' && Number(position)>0))){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,key);continue;}
        const dayCandidates=(await env.DB.prepare(`SELECT id FROM plays
          WHERE COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%'
            AND track_id=?1 AND play_date=?2
            AND COALESCE(completed_at,played_at)>=?3
            AND (?4 IS NULL OR COALESCE(completed_at,played_at)<?4)
            AND start_intent_id IS NOT NULL
            AND (start_reason='selected_play' OR (start_reason='selected_play_from_here' AND COALESCE(source_position,0)>0))
            AND NOT EXISTS(SELECT 1 FROM settings WHERE key='sleep-play:v1:'||plays.id)
          ORDER BY COALESCE(completed_at,played_at) ASC, id ASC`).bind(current.track_id,currentDay,Number(rule.enabled_from),rule.disabled_at??null).all<{id:number}>()).results;
        const slotIndex=dayCandidates.findIndex(r=>Number(r.id)===current.id);
        if(slotIndex<0 || slotIndex>=3){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,key);continue;}
        pendingAwards.set(rule.rule_type,{rule,awardKey:key,milli:500,durationMs:Math.trunc(durationMs*.5),evidence:{reason,position,day:currentDay,dailySlot:slotIndex+1},triggers:[{role:'current',key,playId:current.id,ordinal:0}]});
      }else if(rule.rule_type==='era_journey'){
        const reason=current.start_reason;
        const intent=current.start_intent_id;
        if(currentIsSleep || !intent || reason!=='era_journey'){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,key);continue;}
        pendingAwards.set(rule.rule_type,{rule,awardKey:key,milli:500,durationMs:Math.trunc(durationMs*.5),evidence:{reason,intentId:intent},triggers:[{role:'current',key,playId:current.id,ordinal:0}]});
      }else if(rule.rule_type==='track_rediscovery'){
        if(currentIsSleep){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,key);continue;}
        const priorRows=(await env.DB.prepare(`SELECT p.id,p.play_date day,COALESCE(p.completed_at,p.played_at) completedAt,
            EXISTS(SELECT 1 FROM settings s WHERE s.key='${SLEEP_PREFIX}'||p.id) isSleep
          FROM plays p
          WHERE COALESCE(p.native_event_id,'') NOT LIKE 'apple-music:count:%'
            AND p.track_id=?1
            AND (COALESCE(p.completed_at,p.played_at)<?2 OR (COALESCE(p.completed_at,p.played_at)=?2 AND p.id<?3))
          ORDER BY COALESCE(p.completed_at,p.played_at) ASC, p.id ASC`)
          .bind(current.track_id,completed,current.id).all<{id:number;day:string;completedAt:number;isSleep:number}>()).results;
        const priorSamples:TrackPlaySample[]=priorRows.map(r=>({id:Number(r.id),day:String(r.day),completedAt:Number(r.completedAt),isSleepOrRead:Number(r.isSleep)===1}));
        const res=evaluateRediscovery({id:current.id,day:currentDay,completedAt:completed,isSleepOrRead:currentIsSleep},priorSamples);
        if(!res.eligible){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,key);continue;}
        pendingAwards.set(rule.rule_type,{rule,awardKey:key,milli:res.milli,durationMs:Math.trunc(durationMs*res.milli/1000),evidence:{gapDays:res.gapDays,priorCount:res.priorCount,priorPlayId:res.priorPlayId,priorDay:res.priorDay,returnDay:res.returnDay},triggers:[{role:'current',key,playId:current.id,ordinal:0}]});
      }else if(rule.rule_type==='sustained_loyalty'){
        const streakKey=`${current.track_id}:${currentDay}`;
        const addedDay=track.date_added?addedLocalDay(track.date_added):null;
        const {milestones,daysWon}=await loadTrackLoyalty(current.track_id,addedDay,rule);
        if(daysWon.has(currentDay))b03WonToday=true;
        const milestone=milestones.get(current.id);
        if(!milestone){
          if(!daysWon.has(currentDay))await deactivateExpected(env,rule.rule_type,rule.epoch_id!,streakKey);
          continue;
        }
        pendingAwards.set(rule.rule_type,{rule,awardKey:streakKey,milli:milestone.milli,durationMs:Math.trunc(durationMs*milestone.milli/1000),evidence:{milestoneIndex:milestone.milestoneIndex,windowDays:milestone.windowDays,cumulativeMilli:milestone.cumulativeMilli,distinctDays:milestone.distinctDays,distinctWeeks:milestone.distinctWeeks,spanDays:milestone.spanDays,ageDays:milestone.ageDays,windowStart:milestone.windowStart,windowEnd:milestone.windowEnd,nextEligibleDay:milestone.nextEligibleDay,representativePlayIds:milestone.representativePlayIds},triggers:[{role:'current',key,playId:current.id,ordinal:0}]});
      }else if(rule.rule_type==='consecutive_replay'){
        const chain:CanonicalPlay[]=[current];
        for(const prior of previous){if(prior.track_id!==current.track_id)break;chain.push(prior);}
        if(chain.length<2){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,key);continue;}
        const milli=chain.length===2?300:chain.length===3?200:100;
        const proof=chain.slice(0,Math.min(chain.length,4));
        pendingAwards.set(rule.rule_type,{rule,awardKey:key,milli,durationMs:Math.trunc(durationMs*milli/1000),evidence:{chainLength:chain.length},triggers:proof.map((p,i)=>({role:i?'previous':'current',key:triggerKey(p),playId:p.id,ordinal:i}))});
      }else if(rule.rule_type==='daily_replay'){
        if(previous[0]?.track_id===current.track_id){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,key);continue;}
        const startOfDay=Date.parse(currentDay+'T00:00:00Z')/1000-VN_OFFSET;
        const prior=await env.DB.prepare(`SELECT ${PLAY_COLUMNS} FROM plays WHERE COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id=?1
          AND COALESCE(completed_at,played_at)>=?2
          AND (COALESCE(completed_at,played_at)<?3 OR (COALESCE(completed_at,played_at)=?3 AND id<?4))
          ORDER BY COALESCE(completed_at,played_at) DESC,id DESC LIMIT 1`).bind(current.track_id,startOfDay,completed,current.id).first<CanonicalPlay>();
        if(!prior){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,key);continue;}
        const between=previous[0];
        pendingAwards.set(rule.rule_type,{rule,awardKey:key,milli:100,durationMs:Math.trunc(durationMs*.1),evidence:{day:currentDay},triggers:[{role:'current',key,playId:current.id,ordinal:0},{role:'previous_same_day',key:triggerKey(prior),playId:prior.id,ordinal:1},...(between?[{role:'intervening',key:triggerKey(between),playId:between.id,ordinal:2}]:[])]});
      }else{
        const streakKey=`${current.track_id}:${currentDay}`;
        if(!track.date_added){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,streakKey);continue;}
        const addedDay=addedLocalDay(track.date_added);
        if(!addedDay){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,streakKey);continue;}
        const ageDays=Math.floor((Date.parse(currentDay+'T00:00:00Z')-Date.parse(addedDay+'T00:00:00Z'))/86400000);
        const discovery=ageDays<15;
        if((rule.rule_type==='daily_loyalty'&&discovery)||(rule.rule_type==='discovery_streak'&&!discovery)){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,streakKey);continue;}
        const yesterday=new Date((completed+VN_OFFSET)*1000-86400000).toISOString().slice(0,10);
        const prior=await env.DB.prepare(`SELECT ${PLAY_COLUMNS} FROM plays WHERE COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id=?1 AND play_date=?2
          AND (COALESCE(completed_at,played_at)<?3 OR (COALESCE(completed_at,played_at)=?3 AND id<?4))
          ORDER BY COALESCE(completed_at,played_at) DESC,id DESC LIMIT 1`).bind(current.track_id,yesterday,completed,current.id).first<CanonicalPlay>();
        if(!prior){await deactivateExpected(env,rule.rule_type,rule.epoch_id!,streakKey);continue;}
        const milli=rule.rule_type==='daily_loyalty'?100:200;
        pendingAwards.set(rule.rule_type,{rule,awardKey:streakKey,milli,durationMs:Math.trunc(durationMs*milli/1000),evidence:{ageDays,previousDay:yesterday},triggers:[{role:'current',key,playId:current.id,ordinal:0},{role:'previous_day',key:triggerKey(prior),playId:prior.id,ordinal:1}]});
      }
    }

    // X03 guard: if B03 won on this track-day (even on an earlier play of the same day),
    // do not shift daily_loyalty to a later play of the same day.
    if(b03WonToday && pendingAwards.has('daily_loyalty') && !pendingAwards.has('sustained_loyalty')){
      const dl=pendingAwards.get('daily_loyalty')!;
      await deactivateExpected(env,'daily_loyalty',dl.rule.epoch_id!,dl.awardKey,'overlap_excluded');
      pendingAwards.delete('daily_loyalty');
    }

    // Arbitrate mutually-exclusive overlap groups ONLY when B02 or B03 is present.
    const overlapRules:OverlapCandidate['rule'][]=['track_rediscovery','sustained_loyalty','intentional_start','era_journey','daily_loyalty'];
    const overlapCandidates:OverlapCandidate[]=overlapRules
      .filter(r=>pendingAwards.has(r))
      .map(r=>({rule:r,milli:pendingAwards.get(r)!.milli}));
    const {winners,excluded,anomaly}=resolveBonusOverlap(overlapCandidates);
    if(anomaly){
      for(const r of ['track_rediscovery','sustained_loyalty'] as const){
        const p=pendingAwards.get(r);
        if(p){await deactivateExpected(env,r,p.rule.epoch_id!,p.awardKey,'data_anomaly');pendingAwards.delete(r);}
      }
    }
    for(const [loser] of excluded){
      const p=pendingAwards.get(loser);
      if(p){await deactivateExpected(env,loser,p.rule.epoch_id!,p.awardKey,'overlap_excluded');pendingAwards.delete(loser);}
    }

    for(const [ruleType,p] of pendingAwards){
      if(overlapRules.includes(ruleType as OverlapCandidate['rule']) && !winners.has(ruleType as OverlapCandidate['rule']))continue;
      if(await insertAward(env,{rule:p.rule.rule_type,epoch:p.rule.epoch_id!,awardKey:p.awardKey,trackId:current.track_id,completedAt:completed,milli:p.milli,durationMs:p.durationMs,evidence:p.evidence,triggers:p.triggers}))awarded++;
    }
  }
  return {evaluated:selected.length,awarded};
}

/** Native import returns immutable event IDs, not database row IDs. Resolve
 * after the import transaction so duplicate callbacks remain idempotent. */
export async function evaluateBonusForNativeEventIds(env:Env,eventIDs:string[]){
  const ids=[...new Set(eventIDs.filter(id=>/^[A-Za-z0-9._:-]{8,80}$/.test(id)))];
  if(!ids.length)return {evaluated:0,awarded:0};
  const playIDs:number[]=[];
  for(let offset=0;offset<ids.length;offset+=100){
    const part=ids.slice(offset,offset+100);
    const marks=part.map((_,i)=>`?${i+1}`).join(',');
    const rows=(await env.DB.prepare(`SELECT id FROM plays WHERE native_event_id IN (${marks})`).bind(...part).all<{id:number}>()).results;
    playIDs.push(...rows.map(row=>Number(row.id)));
  }
  return evaluateBonusForPlayIds(env,playIDs);
}

export async function evaluateBonusSinceDate(env:Env,fromDate:string){
  const rows=(await env.DB.prepare(`SELECT id FROM plays WHERE COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id IS NOT NULL AND play_date>=?1
    ORDER BY COALESCE(completed_at,played_at),id LIMIT 2000`).bind(fromDate).all<{id:number}>()).results;
  return evaluateBonusForPlayIds(env,rows.map(row=>Number(row.id)));
}

/** Metadata sync never creates historical awards. It only verifies already
 * awarded age-bucket events so a corrected date_added cannot double-count the
 * mutually-exclusive loyalty/discovery rules. */
export async function revalidateBonusTrackMetadata(env:Env,trackIDs:string[]){
  const ids=[...new Set(trackIDs.filter(Boolean))];
  let checked=0,changed=0;
  for(const trackId of ids){
    const track=await env.DB.prepare('SELECT date_added FROM tracks WHERE id=?1').bind(trackId).first<{date_added:string|null}>();
    const rows=(await env.DB.prepare(`SELECT event_id,rule_type,award_completed_at,evidence_json,revoked_at,revoke_reason
      FROM bonus_events WHERE track_id=?1 AND rule_type IN ('daily_loyalty','discovery_streak','sustained_loyalty')`).bind(trackId).all<any>()).results;
    for(const row of rows){
      checked++;
      const addedDay=track?.date_added?addedLocalDay(track.date_added):null;
      const age=addedDay?Math.floor((Date.parse(localDay(Number(row.award_completed_at))+'T00:00:00Z')-Date.parse(addedDay+'T00:00:00Z'))/86400000):NaN;
      let sustainedMinAge=30;
      if(row.rule_type==='sustained_loyalty'&&row.evidence_json){
        try{const parsed=JSON.parse(String(row.evidence_json));if(Number(parsed?.windowDays)>0)sustainedMinAge=Number(parsed.windowDays);}catch{}
      }
      const valid=Number.isFinite(age)&&(
        row.rule_type==='daily_loyalty'?age>=15
        : row.rule_type==='sustained_loyalty'?age>=sustainedMinAge
        : age<15
      );
      if(!valid&&row.revoked_at==null){await env.DB.prepare("UPDATE bonus_events SET revoked_at=datetime('now'),revoke_reason='metadata_changed' WHERE event_id=?1").bind(row.event_id).run();changed++;}
      else if(valid&&row.revoked_at!=null&&row.revoke_reason==='metadata_changed'){
        const tomb=await env.DB.prepare('SELECT 1 ok FROM bonus_award_tombstones WHERE event_id=?1').bind(row.event_id).first();
        if(!tomb){await env.DB.prepare('UPDATE bonus_events SET revoked_at=NULL,revoke_reason=NULL WHERE event_id=?1').bind(row.event_id).run();changed++;}
      }
    }
  }
  return {checked,changed};
}

export async function bonusSettings(env:Env){const toggle=await env.DB.prepare("SELECT value FROM settings WHERE key='inactivity_enabled_v1'").first<{value:string}>();const sleep=await env.DB.prepare("SELECT value FROM settings WHERE key='sleep_enabled_v1'").first<{value:string}>();return {sleep:sleep?.value!=='false',inactivity:toggle?.value!=='false',rules:(await rules(env)).map(({epoch_id,enabled_from,disabled_at,...r})=>({...r,enabled:r.enabled===1,epoch:{epochId:epoch_id,enabledFrom:enabled_from,disabledAt:disabled_at}}))};}

export async function saveBonusSettings(env:Env,body:any){
  const type=String(body?.ruleType||'') as BonusRule;
  if(!['inactivity','sleep'].includes(String(type))&&!BONUS_RULES.includes(type))return {error:'invalid_rule'} as const;
  const enabled=body?.enabled===true;
  const cmd=commandID(body),payload=JSON.stringify({ruleType:type,enabled});
  if(cmd){const replay=await replayCommand(env,cmd,'setting',payload);if(replay)return 'error' in replay?replay:{...replay,settings:await bonusSettings(env),syncCursor:await cursor(env)};}
  if(['inactivity','sleep'].includes(String(type))){
    const result={ok:true,ruleType:type,enabled,commandId:cmd};
    const statements=[env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES(?1,?2)").bind(String(type)+'_enabled_v1',JSON.stringify(enabled)),
      env.DB.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES('rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1")];
    if(cmd)statements.push(env.DB.prepare("INSERT INTO bonus_commands(command_id,command_type,payload_hash,result_json) VALUES(?1,'setting',?2,?3)").bind(cmd,await stableHash(payload),JSON.stringify(result)));
    await env.DB.batch(statements);
    await invalidateHistoricalMonthsFrom(env.DB);
    return {...result,settings:await bonusSettings(env),syncCursor:await cursor(env)};
  }
  const now=Math.floor(Date.now()/1000);
  const current=await env.DB.prepare('SELECT enabled,config_json,config_version FROM bonus_rule_settings WHERE rule_type=?1').bind(type).first<{enabled:number;config_json:string;config_version:number}>();
  if(!current)return {error:'rule_not_found'} as const;
  // Product amounts are frozen constants, not user-tunable floats. Keep the
  // envelope versioned for forward compatibility but reject hidden knobs.
  if(body?.config!=null&&JSON.stringify(body.config)!=='{}')return {error:'fixed_rule_config'} as const;
  const config='{}';
  const version=current.config_json===config?current.config_version:current.config_version+1;
  const statements=[];
  if(current.enabled&&!enabled)statements.push(env.DB.prepare('UPDATE bonus_rule_epochs SET disabled_at=?2 WHERE rule_type=?1 AND disabled_at IS NULL').bind(type,now));
  if(!current.enabled&&enabled){const epoch=`${type}:${now}:${crypto.randomUUID()}`;statements.push(env.DB.prepare('INSERT INTO bonus_rule_epochs(epoch_id,rule_type,enabled_from,config_json,config_version) VALUES(?1,?2,?3,?4,?5)').bind(epoch,type,now,config,version));}
  statements.push(env.DB.prepare(`UPDATE bonus_rule_settings SET enabled=?2,config_json=?3,config_version=?4,updated_at=datetime('now') WHERE rule_type=?1`).bind(type,enabled?1:0,config,version));
  const result={ok:true,ruleType:type,enabled,commandId:cmd};
  if(cmd)statements.push(env.DB.prepare('INSERT INTO bonus_commands(command_id,command_type,payload_hash,result_json) VALUES(?1,\'setting\',?2,?3)')
    .bind(cmd,await stableHash(payload),JSON.stringify(result)));
  await env.DB.batch(statements);
  await invalidateHistoricalMonthsFrom(env.DB);
  return {...result,settings:await bonusSettings(env),syncCursor:await cursor(env)};
}

export async function bonusEvents(env:Env,url:URL){
  const track=url.searchParams.get('trackId')||'';
  const from=url.searchParams.get('from')||'0000-01-01',to=url.searchParams.get('to')||'9999-12-31';
  const limit=Math.min(500,Math.max(1,Number(url.searchParams.get('limit'))||100));
  const rows=await env.DB.prepare(`SELECT b.event_id eventId,b.track_id trackId,b.rule_type ruleType,
      b.award_completed_at awardCompletedAt,b.award_local_date awardLocalDate,
      b.bonus_milli_plays bonusMilliPlays,b.bonus_duration_ms bonusDurationMs,
      b.evidence_json evidenceJson,
      b.revoked_at revokedAt,b.revoke_reason revokeReason,r.enabled enabledContribution,
      t.title,COALESCE(t.album_artist,t.artist) artist,t.album,t.apple_pid persistentId
    FROM bonus_events b JOIN bonus_rule_settings r ON r.rule_type=b.rule_type JOIN tracks t ON t.id=b.track_id
    WHERE b.award_local_date BETWEEN ?1 AND ?2 AND (?3='' OR b.track_id=?3)
    ORDER BY b.award_completed_at DESC,b.event_id LIMIT ?4`).bind(from,to,track,limit).all<any>();
  // The event list is intentionally bounded for audit UI, but Trend totals
  // must stay complete after a busy period exceeds that display limit.
  const totals=await env.DB.prepare(`SELECT b.track_id trackId,t.title,COALESCE(t.album_artist,t.artist) artist,t.album,t.apple_pid persistentId,
      MAX(b.award_completed_at) latestAwardedAt,
      SUM(b.bonus_milli_plays)/1000.0 bonusPlays,
      SUM(CASE WHEN r.enabled=1 THEN b.bonus_milli_plays ELSE 0 END)/1000.0 effectivePlays,
      SUM(b.bonus_duration_ms) bonusDurationMs,
      SUM(CASE WHEN r.enabled=1 THEN b.bonus_duration_ms ELSE 0 END) effectiveDurationMs
    FROM bonus_events b JOIN bonus_rule_settings r ON r.rule_type=b.rule_type JOIN tracks t ON t.id=b.track_id
    WHERE b.revoked_at IS NULL AND b.award_local_date BETWEEN ?1 AND ?2 AND (?3='' OR b.track_id=?3)
    GROUP BY b.track_id,t.title,COALESCE(t.album_artist,t.artist),t.album,t.apple_pid
    ORDER BY bonusDurationMs DESC,bonusPlays DESC,latestAwardedAt DESC,b.track_id`).bind(from,to,track).all<any>();
  return {rows:rows.results.map(row=>({...row,enabledContribution:Number(row.enabledContribution)===1})),trackTotals:totals.results,settings:await bonusSettings(env)};
}

export async function bonusTrackProjection(env:Env,trackId:string,from='0000-01-01',to='9999-12-31'){
  // Historical raw plays before the import boundary are already in the Apple baseline.
  const contributionFrom=from<env.LASTFM_FROM?env.LASTFM_FROM:from;
  const baselineDay=new Date(Date.parse(env.LASTFM_FROM+'T00:00:00Z')-86400000).toISOString().slice(0,10);
  const needsBaseline=from<=baselineDay&&to>=baselineDay;

  const batchStmts=[
    env.DB.prepare(`SELECT
      COALESCE(SUM(raw_milli_plays),0) rawMilliPlays,COALESCE(SUM(bonus_milli_plays),0) bonusMilliPlays,
      COALESCE(SUM(raw_milli_plays+bonus_milli_plays),0) effectiveMilliPlays,
      SUM(CASE WHEN contribution_type='raw' THEN duration_ms ELSE 0 END) rawDurationMs,
      SUM(CASE WHEN contribution_type<>'raw' THEN duration_ms ELSE 0 END) bonusDurationMs,
      SUM(duration_ms) effectiveDurationMs FROM effective_play_contributions
      WHERE track_id=?1 AND play_date BETWEEN ?2 AND ?3`).bind(trackId,contributionFrom,to),
    env.DB.prepare(`SELECT COALESCE(SUM(bonus_milli_plays),0) bonusMilliPlays,
      COALESCE(SUM(bonus_duration_ms),0) bonusDurationMs FROM bonus_events
      WHERE track_id=?1 AND award_local_date BETWEEN ?2 AND ?3 AND revoked_at IS NULL`).bind(trackId,from,to),
    env.DB.prepare(`SELECT b.event_id eventId,b.rule_type ruleType,b.award_completed_at awardCompletedAt,
      b.award_local_date awardLocalDate,b.bonus_milli_plays bonusMilliPlays,b.bonus_duration_ms bonusDurationMs,
      b.evidence_json evidenceJson,
      b.revoked_at revokedAt,b.revoke_reason revokeReason,r.enabled enabledContribution
      FROM bonus_events b JOIN bonus_rule_settings r ON r.rule_type=b.rule_type
      WHERE b.track_id=?1 AND b.award_local_date BETWEEN ?2 AND ?3 ORDER BY b.award_completed_at DESC,b.event_id`)
      .bind(trackId,from,to),
    ...(needsBaseline ? [env.DB.prepare('SELECT COALESCE(plays_to_12_2024,0) plays,COALESCE(duration_s,0) duration FROM tracks WHERE id=?1').bind(trackId)] : []),
  ];

  const [batchResults,inactivity,sleep]=await Promise.all([
    env.DB.batch(batchStmts),
    inactivityProjection(env,trackId,to),
    sleepProjection(env,trackId,contributionFrom,to),
  ]);

  const value:any=batchResults[0]?.results?.[0]??{};
  const audit:any=batchResults[1]?.results?.[0]??{};
  const events=((batchResults[2]?.results??[]) as any[]).map(row=>({...row,enabledContribution:Number(row.enabledContribution)===1}));
  const baseline=(needsBaseline ? batchResults[3]?.results?.[0] : null) as {plays:number;duration:number}|null;
  const baselineMilli=Math.max(0,Number(baseline?.plays??0))*1000;
  const rawMilliPlays=Number(value.rawMilliPlays??0)+baselineMilli,bonusMilliPlays=Number(audit.bonusMilliPlays??0),effectiveMilliPlays=Number(value.effectiveMilliPlays??0)+baselineMilli;
  const baselineDuration=Math.max(0,Number(baseline?.plays??0))*Math.max(0,Number(baseline?.duration??0))*1000;
  return {...value,...inactivity,...sleep,rawMilliPlays,bonusMilliPlays,effectiveMilliPlays,
    rawPlays:rawMilliPlays/1000,bonusPlays:bonusMilliPlays/1000,effectivePlays:effectiveMilliPlays/1000,
    rawDurationMs:Number(value.rawDurationMs??0)+baselineDuration,bonusDurationMs:Number(audit.bonusDurationMs??0),effectiveDurationMs:Number(value.effectiveDurationMs??0)+baselineDuration,events};
}

export async function revokeBonusEvent(env:Env,eventId:string,reason='manual_revoke',body:any={}){
  const cmd=commandID(body),payload=JSON.stringify({eventId,reason});
  if(cmd){const replay=await replayCommand(env,cmd,'revoke',payload);if(replay)return 'error' in replay?replay:{...replay,syncCursor:await cursor(env)};}
  if(eventId.startsWith('sleep:')||eventId.startsWith('sleep-native:')){
    const native=eventId.startsWith('sleep-native:')?eventId.slice('sleep-native:'.length):null;
    const matches=native
      ? (await env.DB.prepare(`SELECT key,value FROM settings WHERE key LIKE 'sleep-play:v1:%' AND json_extract(value,'$.eventId')=?1
          AND EXISTS(SELECT 1 FROM plays WHERE 'sleep-play:v1:'||id=settings.key)`).bind(native).all<{key:string;value:string}>()).results
      : (await env.DB.prepare(`SELECT key,value FROM settings WHERE key=?1 AND EXISTS(SELECT 1 FROM plays WHERE 'sleep-play:v1:'||id=settings.key)`)
          .bind(SLEEP_PREFIX+eventId.slice('sleep:'.length)).all<{key:string;value:string}>()).results;
    if(matches.length!==1)return {error:'event_not_found'} as const;
    const sessionId=normalizeSleepContext(JSON.parse(matches[0].value))?.sessionId;
    const result={ok:true,eventId,commandId:cmd,sessionId};
    const revokedAt=new Date().toISOString();
    await env.DB.batch([
      ...(sessionId?[env.DB.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?1,?2)')
        .bind(SLEEP_REVOKE_PREFIX+sessionId,JSON.stringify({revokedAt,revokeReason:reason}))]:[]),
      env.DB.prepare(`UPDATE settings SET value=json_set(value,'$.revokedAt',?2,
        '$.revokeReason',COALESCE(json_extract(value,'$.revokeReason'),?3))
        WHERE key GLOB 'sleep-play:v1:*' AND json_extract(value,'$.revokedAt') IS NULL
          AND (key=?1 OR json_extract(value,'$.sessionId')=?4)`)
        .bind(matches[0].key,revokedAt,reason,sessionId??null),
      env.DB.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES('rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1"),
      ...(cmd?[env.DB.prepare("INSERT INTO bonus_commands(command_id,command_type,payload_hash,result_json) VALUES(?1,'revoke',?2,?3)").bind(cmd,await stableHash(payload),JSON.stringify(result))]:[]),
    ]);
    await invalidateHistoricalMonthsFrom(env.DB);
    return {...result,syncCursor:await cursor(env)};
  }
  if(eventId.startsWith('inactivity:v1:')){
    const match=/^inactivity:v1:(.+):(\d{4}-\d{2}-\d{2})$/.exec(eventId);
    if(!match)return {error:'invalid_event_id'} as const;
    const existing=await env.DB.prepare('SELECT value FROM settings WHERE key=?1').bind(eventId).first<{value:string}>();
    const projection=existing?null:await inactivityProjection(env,match[1]);
    const event=projection?.deductionEvents.find(row=>row.eventId===eventId);
    if(!existing&&!event)return {error:'event_not_found'} as const;
    const result={ok:true,eventId,commandId:cmd};
    const value=existing?.value??JSON.stringify({revokedAt:new Date().toISOString(),reason,amountMilli:event.deductionMilliPlays});
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?1,?2)').bind(eventId,value),
      env.DB.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES('rules','*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1"),
      ...(cmd?[env.DB.prepare("INSERT INTO bonus_commands(command_id,command_type,payload_hash,result_json) VALUES(?1,'revoke',?2,?3)").bind(cmd,await stableHash(payload),JSON.stringify(result))]:[]),
    ]);
    await invalidateHistoricalMonthsFrom(env.DB, match[2]);
    return {...result,syncCursor:await cursor(env)};
  }
  const event=await env.DB.prepare('SELECT event_id,rule_type,award_key,award_local_date FROM bonus_events WHERE event_id=?1').bind(eventId).first<{event_id:string;rule_type:string;award_key:string;award_local_date:string|null}>();
  if(!event)return {error:'event_not_found'} as const;
  const result={ok:true,eventId,commandId:cmd};
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO bonus_award_tombstones(event_id,rule_type,award_key,reason) VALUES(?1,?2,?3,?4)').bind(event.event_id,event.rule_type,event.award_key,reason),
    env.DB.prepare("UPDATE bonus_events SET revoked_at=COALESCE(revoked_at,datetime('now')),revoke_reason=COALESCE(revoke_reason,?2) WHERE event_id=?1").bind(eventId,reason),
    ...(cmd?[env.DB.prepare("INSERT INTO bonus_commands(command_id,command_type,payload_hash,result_json) VALUES(?1,'revoke',?2,?3)").bind(cmd,await stableHash(payload),JSON.stringify(result))]:[]),
  ]);
  await invalidateHistoricalMonthsFrom(env.DB, event.award_local_date);
  return {...result,syncCursor:await cursor(env)};
}

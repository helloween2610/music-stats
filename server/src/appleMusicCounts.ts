import type {Env} from './index';

export interface CountWindow {after:number;through:number;count:number}
/** Minimal additional count satisfying every observed interval. Sorting by
 * right endpoint makes overlapping device windows constraints, never sums.
 * Placement is an upper-bound estimate, NOT an observed completion time. */
export function planAppleCountSlots(windows:CountWindow[], fixed:number[]):number[]{
  // A contained interval cannot have more plays than its enclosing interval.
  // Device baselines may lag independently; do not treat their contradictory
  // deltas as lower bounds. Keep the evidence but withhold BOTH windows' slots.
  // Two seconds tolerates the existing cross-device endpoint rounding.
  const contradicts=(outer:CountWindow,inner:CountWindow)=>{
    if(outer.after>inner.after+2 || outer.through<inner.through-2)return false;
    // Equal deltas can also conflict: confirmed completions in the outer-only
    // portion already consume its budget. Never infer those plays again from
    // a delayed device counter whose last-played baseline advanced first.
    const outside=fixed.filter(at=>at>outer.after+2 && at<=outer.through+2
      && (at<=inner.after || at>inner.through+2)).length;
    return outer.count<inner.count+outside;
  };
  const pending=windows.filter(w=>windows.some(other=>contradicts(w,other)||contradicts(other,w)));
  const eligible=windows.filter(w=>!pending.includes(w));
  const slots:number[]=[];
  for(const w of [...eligible].sort((a,b)=>a.through-b.through||b.after-a.after)){
    const covered=[...fixed,...slots].filter(at=>at>w.after&&at<=w.through+5).length;
    const missing=Math.max(0,w.count-covered);
    for(let i=0;i<missing;i++)slots.push(w.through);
  }
  return slots;
}
export function appleCountWindow(eventId:string):CountWindow|null{
  const m=/^apple-music:[a-f0-9]+:(\d+):c:(\d+):(\d+)$/i.exec(eventId);
  if(!m)return null;
  const through=Math.round(Number(m[1])/1000),count=Number(m[2]),after=Math.round(Number(m[3])/1000);
  if(!Number.isSafeInteger(count)||count<1||count>10000||after<=0||through<=after)return null;
  return {after,through,count};
}
/** Count slots carry an interval upper bound for sorting/bucketing only.
 * Their event family identifies unknown completion times in UI and bonus rules. */
export async function reconcileAppleCounts(env:Env,trackIds:string[]){
 let estimated=0;
 for(const trackId of new Set(trackIds)){
  for(let attempt=0;attempt<5;attempt++){
   const state=await env.DB.prepare('SELECT revision FROM apple_music_count_revision WHERE track_id=?1').bind(trackId).first<{revision:number}>();
   if(!state)break;
   const windows=(await env.DB.prepare('SELECT after_at AS after,through_at AS through,count FROM apple_music_count_windows WHERE track_id=?1').bind(trackId).all<CountWindow>()).results;
   if(!windows.length)break;
   const fixed=(await env.DB.prepare(`SELECT COALESCE(completed_at,played_at) at,apple_music_event_id FROM plays WHERE track_id=?1 AND COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%'
    UNION ALL SELECT at,NULL AS apple_music_event_id FROM apple_music_count_deleted WHERE track_id=?1`).bind(trackId).all<{at:number;apple_music_event_id:string|null}>()).results.map(r=>appleCountWindow(r.apple_music_event_id||'')?.through ?? r.at);
   const desired=planAppleCountSlots(windows,fixed);
   if(desired.length>1000)throw new Error('apple_count_recovery_requires_large_batch');
   const deleted=new Set((await env.DB.prepare('SELECT event_id FROM apple_music_deleted_events WHERE event_id LIKE ?1').bind(`apple-music:count:${trackId}:%`).all<{event_id:string}>()).results.map(r=>r.event_id));
   const ordinals=new Map<number,number>();
   const wanted=new Map<string,number>(desired.map(at=>{let n=(ordinals.get(at)||0)+1;while(deleted.has(`apple-music:count:${trackId}:${at}:${n}`))n++;ordinals.set(at,n);return [`apple-music:count:${trackId}:${at}:${n}`,at] as const;}));
   const existing=(await env.DB.prepare('SELECT event_id,at FROM apple_music_count_slots WHERE track_id=?1').bind(trackId).all<{event_id:string;at:number}>()).results;
   const existingIds=new Set(existing.map(r=>r.event_id));
   const removed=existing.filter(r=>!wanted.has(r.event_id));
   const added=[...wanted].filter(([id])=>!existingIds.has(id));
   if(!removed.length&&!added.length)break;
   const track=await env.DB.prepare('SELECT title,artist,album FROM tracks WHERE id=?1').bind(trackId).first<{title:string;artist:string;album:string|null}>();
   if(!track)break;
   const token=crypto.randomUUID();
   const gate='EXISTS(SELECT 1 FROM apple_music_count_revision WHERE track_id=?1 AND token=?2)';
   const statements=[env.DB.prepare('UPDATE apple_music_count_revision SET token=?2 WHERE track_id=?1 AND revision=?3').bind(trackId,token,state.revision)];
   for(const r of removed){
    statements.push(env.DB.prepare(`DELETE FROM apple_music_count_slots WHERE event_id=?3 AND ${gate}`).bind(trackId,token,r.event_id));
    statements.push(env.DB.prepare(`DELETE FROM plays WHERE native_event_id=?3 AND native_event_id LIKE 'apple-music:count:%' AND ${gate}`).bind(trackId,token,r.event_id));
   }
   for(const [id,at] of added){
    statements.push(env.DB.prepare(`INSERT OR IGNORE INTO apple_music_count_slots SELECT ?3,?1,?4 WHERE ${gate}`).bind(trackId,token,id,at));
    const date=new Date((at+7*3600)*1000);
    statements.push(env.DB.prepare(`INSERT OR IGNORE INTO plays(source,track_id,native_event_id,title,artist,album,played_at,completed_at,native_started_at,play_date,hour,minute,native_device,start_reason)
     SELECT 'native',?1,?3,?4,?5,?6,?7,?7,?7,?8,?9,?10,'apple-music',NULL WHERE ${gate}
     AND NOT EXISTS(SELECT 1 FROM apple_music_deleted_events WHERE event_id=?3)`)
     .bind(trackId,token,id,track.title,track.artist,track.album,at,date.toISOString().slice(0,10),date.getUTCHours(),date.getUTCMinutes()));
   }
   await env.DB.batch(statements);
   const done=await env.DB.prepare('SELECT token FROM apple_music_count_revision WHERE track_id=?1').bind(trackId).first<{token:string}>();
   if(done?.token===token){estimated+=added.length;break;}
   if(attempt===4)throw new Error('apple_count_recovery_busy_retry');
  }
 }
 return estimated;
}

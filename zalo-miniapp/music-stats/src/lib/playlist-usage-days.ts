import {dailyUsagePoints,dailyUsageCounts} from '../../../../shared/playlist-usage-score';
export {qualifiedUsageTrackKeys,mergeUsageTrackKeys,dailyUsageCounts} from '../../../../shared/playlist-usage-score';
// Qualified-day evidence only; old aggregate counters cannot prove eligibility.
export function qualifiedUsageDays(value:unknown):Record<string,number> {
 const out:Record<string,number>={};
 if(!value||typeof value!=='object'||Array.isArray(value))return out;
 for(const [day,depth] of Object.entries(value)){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)continue;
  if(typeof depth==='number'&&Number.isFinite(depth))out[day]=Math.max(0,Math.min(1,depth));
 }
 return out;
}
export function mergeUsageDays(values:unknown[]):Record<string,number>{
 const out:Record<string,number>={};
 for(const value of values)for(const [day,depth] of Object.entries(qualifiedUsageDays(value)))out[day]=Math.max(out[day]??0,depth);
 return out;
}

// Separate from legacy capped depth: never infer track counts from old fractions.
export function qualifiedUsageTrackDays(value:unknown):Record<string,number> {
 const out:Record<string,number>={};
 if(!value||typeof value!=='object'||Array.isArray(value))return out;
 for(const [day,count] of Object.entries(value)){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)continue;
  if(typeof count==='number'&&Number.isSafeInteger(count)&&count>=2)out[day]=count;
 }
 return out;
}
export function mergeUsageTrackDays(values:unknown[]):Record<string,number>{
 const out:Record<string,number>={};
 for(const value of values)for(const [day,count] of Object.entries(qualifiedUsageTrackDays(value)))out[day]=Math.max(out[day]??0,count);
 return out;
}
export function qualifiedUsageActivity(value:unknown):number[] {
 return Array.isArray(value)?[...new Set(value.filter((v):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0))].sort((a,b)=>a-b):[];
}
export function playlistUsagePoints(value:unknown,_activity:unknown,now=Date.now()/1000,trackKeys?:unknown) {
 return dailyUsagePoints(dailyUsageCounts(qualifiedUsageTrackDays(value),trackKeys),now);
}

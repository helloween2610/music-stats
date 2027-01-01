/** Daily evidence is independent: listening today never revives an older day. */
export function qualifiedUsageTrackKeys(value:unknown):Record<string,string[]> {
 const out:Record<string,string[]>={};
 if(!value||typeof value!=='object'||Array.isArray(value))return out;
 for(const [day,keys] of Object.entries(value)){
  const time=Date.parse(day+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==day||!Array.isArray(keys))continue;
  const valid=[...new Set(keys.filter((key):key is string=>typeof key==='string'&&key.length>0&&key.length<=2048))].sort();
  if(valid.length)out[day]=valid;
 }
 return out;
}
export function mergeUsageTrackKeys(values:unknown[]):Record<string,string[]> {
 const days:Record<string,Set<string>>={};
 for(const value of values)for(const [day,keys] of Object.entries(qualifiedUsageTrackKeys(value))){
  const set=days[day]??(days[day]=new Set());for(const key of keys)set.add(key);
 }
 return Object.fromEntries(Object.entries(days).map(([day,keys])=>[day,[...keys].sort()]));
}
export function dailyUsageCounts(legacy:Record<string,number>,keys:unknown):Record<string,number>{
 // Old counts cannot identify overlaps: retain their maximum, never sum them.
 const out={...legacy};
 for(const [day,items] of Object.entries(qualifiedUsageTrackKeys(keys)))out[day]=Math.max(out[day]||0,items.length);
 return out;
}
export function dailyUsagePoints(counts:Record<string,number>,now=Date.now()/1000){
 const today=Math.floor((now+7*3600)/86400);
 let units=0,score=0,baseScore=0,streak=0,previousDay=-Infinity;
 // Process full evidence, including expired days: they can establish a streak
 // for a still-active day, but never contribute expired points themselves.
 for(const [date,count] of Object.entries(counts).sort(([a],[b])=>a.localeCompare(b))){
  const day=Date.parse(date+'T00:00:00Z')/86400000,age=today-day;
  if(age<0||!Number.isFinite(age)||!Number.isFinite(count)||count<1)continue;
  streak=day===previousDay+1?streak+1:1;previousDay=day;
  if(age>=30)continue;
  const value=Math.log1p(count)/Math.log(6),factor=1+0.5*Math.min(Math.max(streak-1,0),6)/6,remaining=1-age/30;
  units+=value*remaining;
  baseScore+=factor*value;score+=factor*value*remaining;
 }
 return {units,baseScore,decay:baseScore?score/baseScore:0,score};
}

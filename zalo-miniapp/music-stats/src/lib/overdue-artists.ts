export type OverdueArtist={name:string;average?:number;days?:number;image?:string;trackCount?:number;metadata?:{text:string;title:string;tone?:string;color?:string}[]};
// Use current listening history, independently of notification dates/read state.
export function currentOverdueArtist(name:string,detail:any,day:string):OverdueArtist|undefined{
 const history=detail?.logged;
 const first=Date.parse(history?.first),last=Date.parse(history?.last),now=Date.parse(day);
 const count=Number(history?.days);
 if(count<5||!Number.isFinite(first)||!Number.isFinite(last)||!Number.isFinite(now))return;
 const average=(last-first)/86400000/(count-1);
 const days=Math.max(0,Math.floor((now-last)/86400000));
 if(!Number.isFinite(average)||average<=0||days<=Math.max(average*1.25,3))return;
 return {name,average:Math.round(average*10)/10,days};
}
const OVERDUE_CACHE_TTL_MS = 15 * 60 * 1000;
let overdueCache: { day: string; at: number; rows: OverdueArtist[] } | null = null;
let overdueInFlight: { day: string; promise: Promise<OverdueArtist[]> } | null = null;

export function clearOverdueArtistsCache() {
 overdueCache = null;
}

export async function loadCurrentOverdueArtists(read:(path:string)=>Promise<any>,day:string):Promise<OverdueArtist[]>{
 if(overdueCache && overdueCache.day===day && Date.now()-overdueCache.at < OVERDUE_CACHE_TTL_MS){
  return overdueCache.rows;
 }
 if(overdueInFlight && overdueInFlight.day===day){
  return overdueInFlight.promise;
 }
 const run=(async()=>{
  const list=await read('/artists/alltime?sort=hours&limit=30');
  if(!Array.isArray(list?.rows))throw new Error('Chưa tải được danh sách nghệ sĩ.');
  const names=[...new Set<string>(list.rows.filter((row:any)=>Number(row.rank)>=1&&Number(row.rank)<=30).filter((row:any)=>!row.lastPlayed||(Date.parse(day)-Date.parse(row.lastPlayed))/86400000>3).map((row:any)=>row.artist).filter((name:unknown)=>typeof name==='string'&&!!name))];
  const rows:OverdueArtist[]=[];
  // Pace native/SQLite reads (2 at a time) so opening the play menu never causes a multi-second SQLite lock spike.
  for(let start=0;start<names.length;start+=2){
   const batch=await Promise.all(names.slice(start,start+2).map(async name=>currentOverdueArtist(name,await read('/artist/'+encodeURIComponent(name)),day)));
   rows.push(...batch.filter((row):row is OverdueArtist=>!!row));
  }
  const sorted=rows.sort((a,b)=>(b.days!/b.average!)-(a.days!/a.average!)||a.name.localeCompare(b.name));
  overdueCache={day,at:Date.now(),rows:sorted};
  return sorted;
 })();
 overdueInFlight={day,promise:run};
 try { return await run; } finally { if(overdueInFlight?.promise===run)overdueInFlight=null; }
}
export function overdueArtistMetrics(artist:OverdueArtist){
 const number=(value:number|undefined)=>value===undefined?'—':value.toLocaleString('vi-VN',{maximumFractionDigits:1})+'d';
 return {average:'ø '+number(artist.average),days:'◷ '+number(artist.days),text:'ø '+number(artist.average)+' · ◷ '+number(artist.days),
  title:'Nhịp nghe trung bình '+number(artist.average)+' · Chưa nghe '+number(artist.days)};
}

export function overdueDaysTone(artist:OverdueArtist){
 if(artist.average===undefined||artist.days===undefined||artist.average<=0||artist.days<=artist.average)return 'gray';
 return artist.days>=artist.average*1.5?'red':'gold';
}

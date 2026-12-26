import type {Playlist} from './playlists';

export const PLAYLIST_MOOD_LABELS:Readonly<Record<string,string>>={
  '01':'01 CREATIVE','02':'02 PAIN','03':'03 SCREAM','04':'04 SAD','05':'05 SILENT',
  '06':'06 PEACE','07':'07 HAPPY','08':'08 HIGH','09':'09 LIGHT','10':'10 EVERYTHING',
};
export const PLAYLIST_MOOD_HOURS:Readonly<Record<string,string>>={
  '01':'08–10h','02':'10–11h','03':'11–12h','04':'12–13h · 22–24h',
  '05':'00–08h · 13–15h','06':'15–16h','07':'16–17h','08':'17–18h','09':'18–20h','10':'20–22h',
};

export const DEFAULT_MOOD_SCHEDULE:readonly string[]=Array.from({length:24},(_,value)=>{
  if(value<8)return '05';
  if(value<10)return '01';
  if(value<11)return '02';
  if(value<12)return '03';
  if(value<13)return '04';
  if(value<15)return '05';
  if(value<16)return '06';
  if(value<17)return '07';
  if(value<18)return '08';
  if(value<20)return '09';
  if(value<22)return '10';
  return '04';
});

const MOOD_SCHEDULE_KEY='music_stats_mood_schedule_v1';
const moodScheduleListeners=new Set<()=>void>();
let cachedScheduleRaw:string|null=null;
let cachedSchedule:readonly string[]=DEFAULT_MOOD_SCHEDULE;

function sanitizeSchedule(raw:unknown):string[]{
  if(!Array.isArray(raw)||raw.length!==24)return [...DEFAULT_MOOD_SCHEDULE];
  return raw.map((v,i)=>{
    const s=String(v||'');
    return PLAYLIST_MOOD_LABELS[s]?s:DEFAULT_MOOD_SCHEDULE[i];
  });
}

export function readMoodSchedule():readonly string[]{
  try{
    if(typeof localStorage==='undefined')return DEFAULT_MOOD_SCHEDULE;
    const raw=localStorage.getItem(MOOD_SCHEDULE_KEY);
    if(raw===cachedScheduleRaw)return cachedSchedule;
    cachedScheduleRaw=raw;
    cachedSchedule=raw?sanitizeSchedule(JSON.parse(raw)):DEFAULT_MOOD_SCHEDULE;
    return cachedSchedule;
  }catch{
    return DEFAULT_MOOD_SCHEDULE;
  }
}

export function saveMoodSchedule(next:readonly string[]){
  const clean=sanitizeSchedule(next);
  const raw=JSON.stringify(clean);
  cachedScheduleRaw=raw;
  cachedSchedule=clean;
  try{if(typeof localStorage!=='undefined')localStorage.setItem(MOOD_SCHEDULE_KEY,raw);}catch{}
  moodScheduleListeners.forEach(fn=>fn());
}

export function resetMoodSchedule(){
  cachedScheduleRaw=null;
  cachedSchedule=DEFAULT_MOOD_SCHEDULE;
  try{if(typeof localStorage!=='undefined')localStorage.removeItem(MOOD_SCHEDULE_KEY);}catch{}
  moodScheduleListeners.forEach(fn=>fn());
}

export function subscribeMoodSchedule(listener:()=>void){
  moodScheduleListeners.add(listener);
  return ()=>{moodScheduleListeners.delete(listener);};
}

export function setMoodHoursInSchedule(schedule:readonly string[],mood:string,hours:number[]):string[]{
  const next=[...schedule];
  const wanted=new Set(hours.map(h=>((Math.floor(h)%24)+24)%24));
  // Release hours currently assigned to this mood (only in daytime 8..21 range or explicitly toggled) back to default if removed
  for(let h=8;h<22;h++){
    if(wanted.has(h)){
      next[h]=mood;
    }else if(next[h]===mood){
      next[h]=DEFAULT_MOOD_SCHEDULE[h]===mood?'05':DEFAULT_MOOD_SCHEDULE[h];
    }
  }
  return next;
}

export function playlistMoodNumberForFolder(folder:string){
  return folder.match(/^(0[1-9]|10)(?:[_\s./-]|$)/)?.[1]||'';
}

export function playlistMoodNumberForName(name:string){
  return name.match(/^(0[1-9]|10)(?:[.\s_-]|$)/)?.[1]||'';
}

export function playlistMatchesMood(playlist:Pick<Playlist,'folder'|'name'>,mood:string){
  if(mood==='10')return playlist.name.includes('10');
  return playlistMoodNumberForFolder(playlist.folder)===mood||playlistMoodNumberForName(playlist.name)===mood;
}

export function playlistMoodForHour(hour:number,schedule:readonly string[]=readMoodSchedule()){
  const value=((Math.floor(hour)%24)+24)%24;
  return schedule[value]||DEFAULT_MOOD_SCHEDULE[value];
}

export function buildMoodTimeline(schedule:readonly string[]=readMoodSchedule()){
  const segments:{start:number;end:number;mood:string}[]=[];
  for(let hour=0;hour<24;hour++){
    const mood=playlistMoodForHour(hour,schedule),last=segments[segments.length-1];
    if(last?.mood===mood)last.end=hour+1;
    else segments.push({start:hour,end:hour+1,mood});
  }
  return segments;
}

export const PLAYLIST_MOOD_TIMELINE=buildMoodTimeline(DEFAULT_MOOD_SCHEDULE);

export function currentPlaylistMood(now:Date=new Date()){
  return playlistMoodForHour(currentPlaylistHour(now));
}

export function currentPlaylistHour(now:Date=new Date()){
  return Number(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',hourCycle:'h23'}).format(now));
}

export interface MoodBiorhythmStats {
  mood: string;
  totalPlays: number;
  inWindowPlays: number;
  driftPct: number | null;
  hourly: number[];
  assignedHours: number[];
  peakStart: number;
  peakEnd: number;
  peakPct: number;
}

export function computeMoodBiorhythm(
  mood: string,
  trackIds: Iterable<string>,
  trackHours: Map<string, number[]>,
  schedule: readonly string[] = readMoodSchedule(),
): MoodBiorhythmStats {
  const hourly = new Array<number>(24).fill(0);
  const seen = new Set<string>();
  for (const id of trackIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const counts = trackHours.get(id);
    if (!counts) continue;
    for (let h = 0; h < 24; h++) hourly[h] += counts[h] || 0;
  }
  const totalPlays = hourly.reduce((s, n) => s + n, 0);
  const assignedHours: number[] = [];
  let inWindowPlays = 0;
  for (let h = 0; h < 24; h++) {
    if (schedule[h] === mood) {
      assignedHours.push(h);
      inWindowPlays += hourly[h];
    }
  }
  const driftPct = totalPlays >= 10 ? Math.round(((totalPlays - inWindowPlays) / totalPlays) * 100) : null;

  // Find peak 2-hour daytime/active window (08..22) or best overall 2-hour window
  let peakStart = 8;
  let peakSum = -1;
  for (let h = 8; h <= 20; h++) {
    const sum = hourly[h] + hourly[h + 1];
    if (sum > peakSum) {
      peakSum = sum;
      peakStart = h;
    }
  }
  const peakEnd = peakStart + 2;
  const peakPct = totalPlays > 0 ? Math.round((Math.max(0, peakSum) / totalPlays) * 100) : 0;

  return {
    mood,
    totalPlays,
    inWindowPlays,
    driftPct,
    hourly,
    assignedHours,
    peakStart,
    peakEnd,
    peakPct,
  };
}

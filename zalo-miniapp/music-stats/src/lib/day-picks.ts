/** Day Picks: Collections OR Playlists OR Bands; weekday tags live in descriptions. */
export const DAY_PICK_TAGS=['00_COLLECTION','FOLK DAY','DOOM DAY','CLASSIC DAY','NEW DAY','POST-ROCK DAY','INSTRU. DAY'] as const;
const dayFormatter=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Ho_Chi_Minh',weekday:'short'});
export function dayPickDay(now:Date=new Date()):number {
 return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(dayFormatter.format(now));
}
export function dayPickLabel(now:Date=new Date()):string {
 const day=dayPickDay(now);return day===0?'BEST DAY':DAY_PICK_TAGS[day];
}
export type DayPlaylist={name:string;description?:string;folder?:string;path?:string;items:readonly unknown[]};
export function dayPickGroups(playlist:DayPlaylist):string[] {
 const groups:string[]=[];
 if(/collect|\.1/i.test(playlist.name))groups.push('Collections');
 if(/[0-9]\./.test(playlist.name)||/\breading\b/i.test(playlist.name))groups.push('Playlists');
 if(/best|spl|plt/i.test(playlist.name))groups.push('Bands');
 return groups;
}
export function matchesBasePlaylistModeRules(playlist:DayPlaylist):boolean {
 return playlist.items.length>=3&&!/live/i.test(playlist.name)&&dayPickGroups(playlist).length>0;
}
export function matchesDayPickForDay(playlist:DayPlaylist,day:number):boolean {
 if(!matchesBasePlaylistModeRules(playlist))return false;
 if(!Number.isInteger(day)||day<0||day>6)return false;
 if(day===0){
  const folders=[playlist.folder||'',playlist.path||''].map(value=>value.normalize('NFC').toUpperCase());
  return !/all time/i.test(playlist.name)&&folders.some(value=>value.split(/\s*\/\s*/).some(part=>part.trim()==='00_COLLECTION'));
 }
 return (playlist.description||'').normalize('NFC').toUpperCase().includes(DAY_PICK_TAGS[day]);
}
export function matchesDayPick(playlist:DayPlaylist,now:Date=new Date()):boolean {
 return matchesDayPickForDay(playlist,dayPickDay(now));
}

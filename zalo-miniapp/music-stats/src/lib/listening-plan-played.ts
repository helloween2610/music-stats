// Only confirmed playback after the explicit save can complete a listening plan.
export function playbackTime(value:unknown):number {
  if(typeof value==='number')return Number.isFinite(value)&&value>0?(value<1e12?value*1000:value):0;
  if(typeof value!=='string'||!value.trim())return 0;
  const parsed=Date.parse(value);return Number.isFinite(parsed)?parsed:0;
}
const fold=(value:unknown)=>String(value||'').normalize('NFC').trim().toLocaleLowerCase();
const pid=(row:any)=>String(row.applePid||row.apple_pid||row.persistentId||'').toUpperCase();
export function latestPlanPlayback(item:{kind:string;id?:string;applePid?:string;artist?:string;title:string;album?:string},tracks:any[],playlists:any[]):number {
  if(item.kind==='playlist')return playbackTime(playlists.find(row=>row.id===item.id)?.usageLastPlayedAt);
  const matches=tracks.filter(row=>item.kind==='album'
    ? fold(row.album_artist||row.albumArtist||row.artist)===fold(item.artist)&&fold(row.originalAlbum||row.album)===fold(item.title)
    : item.applePid?pid(row)===item.applePid.toUpperCase()
      : item.id?String(row.id||row.tid||row.track_id)===item.id
        : fold(row.title)===fold(item.title)&&fold(row.artist)===fold(item.artist)&&(!item.album||fold(row.album)===fold(item.album)));
  return matches.reduce((latest,row)=>Math.max(latest,playbackTime(row.last_played||row.lastPlayed||row.lastPlayedAt)),0);
}
export function planWasPlayed(savedAt:unknown,lastPlayed:number,now=Date.now()):boolean {
  const saved=playbackTime(savedAt);
  return saved>0&&lastPlayed>saved&&lastPlayed<=now;
}
export function autoClearSavedAlbum(source?:string):boolean { return !source||source==='other'; }

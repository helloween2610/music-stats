// Ranking display windows are independent of playback and raw-data sync.
const HOUR=3600000, DAY=24*HOUR, VN=7*HOUR;
export const RANKING_REFRESH_EVENT='stats:ranking-refresh';
export function rankingWindow(now=Date.now()) {
  const midnight=Math.floor((now+VN)/DAY)*DAY-VN;
  const afternoon=midnight+16*HOUR;
  return {last:now>=afternoon?afternoon:midnight,next:now>=afternoon?midnight+DAY:afternoon};
}
export function isRankingPath(path:string) {
  // Today's weekly activity is factual play data, not a frozen score/rank.
  if(/^\/artists\/week(?:\?|$)/.test(path))return false;
  if(path.split('?')[0]==='/overview'&&new URLSearchParams(path.split('?')[1]||'').get('scope')==='week')return false;
  return /^\/(ratings|star-up|overview|charts\/(songs|artists|albums)|points\/artists|artists\/(alltime|week)|history\/(period|song-ranks|songs|artists|albums|albums-summary)|song\/[^?]+|artist\/[^?]+)(\?|$)/.test(path);
}
let activeEpoch=0,automaticEpoch=0;
try{activeEpoch=Number(localStorage.getItem('stats:ranking-active-epoch'))||0;}catch{}
export function rankingRefreshEpoch(){return activeEpoch;}
export function rankingAutomaticEpoch(){return automaticEpoch&&Date.now()-automaticEpoch<=5000&&(typeof document==='undefined'||!document.hidden)?automaticEpoch:0;}
// Timers, startup and resume all claim only the latest Vietnam midnight or 16:00.
export function activateRankingWindow(now:number,visibleOnline:boolean){
  if(!visibleOnline)return false;
  const slot=rankingWindow(now).last;
  if(slot<=activeEpoch)return false;
  // Claim before awaiting any reads so simultaneous focus/online events cannot repeat it.
  activeEpoch=slot;
  automaticEpoch=now;
  try{localStorage.setItem('stats:ranking-active-epoch',String(activeEpoch));}catch{}
  return true;
}
export function rankingPayloadFresh(at:number,_now=Date.now()) {return at>0&&at>=activeEpoch;}
export function screenUsesPlaylistRanking(screen:string) {
  return ['today','playlists','playlist','lovedPlaylists','topPlaylistsAllTime','topGenres','genreArtists','song','album','artist','overview'].includes(screen);
}
let playlistManual=0;
try{playlistManual=Number(localStorage.getItem('stats:playlist-manual-rank-at'))||0;}catch{}
export function playlistRankingEpoch(){return Math.max(activeEpoch,playlistManual);}
export async function requestRankingRefresh(scope:'all'|'screen',playlist:boolean) {
  if(playlist){playlistManual=Date.now();try{localStorage.setItem('stats:playlist-manual-rank-at',String(playlistManual));}catch{}}
  const tasks:Promise<unknown>[]=[];
  window.dispatchEvent(new CustomEvent(RANKING_REFRESH_EVENT,{detail:{scope,playlist,tasks}}));
  await Promise.all(tasks);
}

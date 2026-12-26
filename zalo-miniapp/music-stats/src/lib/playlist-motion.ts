// Only explicitly prepared motion covers are eligible. Never infer eligibility
// from playlist membership: the same song may belong to several playlists.
const normalize=(name:string)=>name.normalize('NFC').trim().toLocaleLowerCase('vi');
const XANDRIA_NAMES=new Set(['xandia plt','xandria plt']);
export function playlistMotionAsset(playlist:{id?:string;name:string}) {
  const name=normalize(playlist.name);
  if(playlist.id==='29231118'||XANDRIA_NAMES.has(name))return '/playlist-covers/xandria-letters-motion-v4.mp4';
  if(name==='01.7 voa epic seas')return '/playlist-covers/epic-seas-motion-v6-compact.mp4';
  if(name==='m01 in flames plt')return '/playlist-covers/in-flames-motion-v1.mp4';
  if(name==='07.7 voa modern tides')return '/playlist-covers/modern-tides-motion-angel-v5.mp4';
  if(name==='03.5 wts melodeath metal')return '/playlist-covers/wts-storm-motion-v6-compact.mp4';
  if(name==='02.7 sirens')return '/playlist-covers/sirens-motion-v6-compact.mp4';
  if(name==='mono best')return '/playlist-covers/mono-best-motion-sea-v2.mp4';
  if(name==='06.7 voa tender waves')return '/playlist-covers/tender-waves-motion-v5-compact.mp4';
  if(name==='m01 old melodeath metal')return '/playlist-covers/old-melodeath-motion-v2.mp4';
  if(name==='dragonforce plt')return '/playlist-covers/dragonforce-motion-v2-compact.mp4';
  if(name==='01.2 aep instru.')return '/playlist-covers/aep-guitar-motion-v2.mp4';
  if(name==='01.7 journey')return '/playlist-covers/journey-motion-v3.mp4';
  if(name==='02.1 nostalgia')return '/playlist-covers/nostalgia-motion-v2.mp4';
  if(name==='m02 dark tranquillity plt')return '/playlist-covers/dark-tranquillity-motion-v2.mp4';
  if(name==='metallica plt')return '/playlist-covers/metallica-motion-v3.mp4';
  if(name==='týr plt')return '/playlist-covers/tyr-motion-v3.mp4';
  if(name==='wintersun plt')return '/playlist-covers/wintersun-motion-v2-compact.mp4';
  if(name==='aephanemer plt')return '/playlist-covers/aephanemer-seated-motion-v5-compact.mp4';
  if(name==='07.1 dance')return '/playlist-covers/dance-motion-v4-compact.mp4';
  if(name==='08.1 high')return '/playlist-covers/high-motion-v2-compact.mp4';
  if(name==='mono stars')return '/playlist-covers/mono-stars-motion-v3.mp4';
  if(name==='mono everlasting light')return '/playlist-covers/everlasting-motion-v3-compact.mp4';
  if(name==='sweet vocal'||name==='04.3 sweet vocal')return '/playlist-covers/sweet-vocal-motion-v3-compact.mp4';
  if(name==='no clear mind plt')return '/playlist-covers/no-clear-mind-motion-v2.mp4';
  if(name==='01.7 melodic riffs')return '/playlist-covers/melodic-riffs-motion-v1-compact.mp4';
  if(name==='m02 melodeath ballad')return '/playlist-covers/melodeath-ballad-motion-v1.mp4';
  if(name==='m08 kalmah plt')return '/playlist-covers/kalmah-motion-v1.mp4';
  if(name==='m09 melodeath metal')return '/playlist-covers/m09-metal-motion-v3-compact.mp4';
  if(name==='mono dream odyssey')return '/playlist-covers/dream-odyssey-motion-v3-compact.mp4';
  if(name==='pain of salvation plt')return '/playlist-covers/pain-of-salvation-motion-v1.mp4';
  if(name==='10.7 alive')return '/playlist-covers/alive-motion-v1.mp4';
  return '';
}
export function playlistMotionIsPlaying(playlist:{name:string},state:{queueTitle:string;nowPlaying:{playing:boolean}}|null) {
  if(!state?.nowPlaying.playing)return false;
  const title=normalize(state.queueTitle),name=normalize(playlist.name);
  return title===name || XANDRIA_NAMES.has(title)&&XANDRIA_NAMES.has(name);
}

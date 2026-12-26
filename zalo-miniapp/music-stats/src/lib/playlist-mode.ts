import {isSleepPlaylistDescription} from '../../../../shared/random-playback';
import {matchesBasePlaylistModeRules,matchesDayPick,type DayPlaylist} from './day-picks';

export const playlistModes = {mood:'MOOD',day:'DAY',sleep:'Sleep',work:'Work',read:'Read'} as const;
export type PlaylistMode = keyof typeof playlistModes;

export function matchesPlaylistMode(playlist:DayPlaylist & {id?:string},mode:PlaylistMode,now=new Date(),tags?:Record<string,string>) {
  if(!matchesBasePlaylistModeRules(playlist))return false;
  const description=tags&&playlist.id?tags[playlist.id.toUpperCase()]||'':playlist.description||'';
  switch(mode) {
    case 'day': return matchesDayPick({...playlist,description},now);
    case 'read': return /read/i.test(description);
    case 'work': return /work/i.test(description);
    case 'sleep': return isSleepPlaylistDescription(description);
    case 'mood': return false;
  }
}

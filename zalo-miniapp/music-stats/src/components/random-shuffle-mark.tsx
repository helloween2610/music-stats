import {useSyncExternalStore} from 'react';
import {isOldestFirst,isOneSongPerArtist,isRandomShuffle,randomPlaybackSnapshot,subscribeRandomPlayback} from '@/lib/random-playback';
import type {RandomCollection} from '../../../../shared/random-playback';
import {ShortcutActionIcon} from './shortcut-action-icon';
export function RandomShuffleMark({item,force=false}:{item:RandomCollection;force?:boolean}){
  useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
  const suppressed=isOldestFirst(item)||isOneSongPerArtist(item);
  return ((force&&!suppressed)||(isRandomShuffle(item)&&!suppressed))?<span className="random-shuffle-mark" role="img" aria-label="Shuffle khi phát random" title="Shuffle khi phát random"><ShortcutActionIcon kind="shuffle"/></span>:null;
}

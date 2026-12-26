import {useSyncExternalStore} from 'react';
import {isOneSongPerArtist,randomPlaybackSnapshot,subscribeRandomPlayback} from '@/lib/random-playback';
import type {RandomCollection} from '../../../../shared/random-playback';
import {ShortcutActionIcon} from './shortcut-action-icon';

export function OneSongPerArtistMark({item}:{item:RandomCollection}) {
  useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
  return isOneSongPerArtist(item)?<span className="one-song-per-artist-mark" role="img" aria-label="Shuffle · mỗi nghệ sĩ 1 bài" title="Shuffle · mỗi nghệ sĩ 1 bài"><ShortcutActionIcon kind="artistShuffle"/></span>:null;
}

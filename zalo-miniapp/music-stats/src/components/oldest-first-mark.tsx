import {useSyncExternalStore} from 'react';
import {isOldestFirst,randomPlaybackSnapshot,subscribeRandomPlayback} from '@/lib/random-playback';
import type {RandomCollection} from '../../../../shared/random-playback';
import {ShortcutActionIcon} from './shortcut-action-icon';

export function OldestFirstMark({item}:{item:RandomCollection}) {
  useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
  return isOldestFirst(item)?<span className="oldest-first-mark" role="img" aria-label="Ưu tiên bài lâu chưa nghe" title="Ưu tiên bài lâu chưa nghe"><ShortcutActionIcon kind="oldestFirst"/></span>:null;
}

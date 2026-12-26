import {useEffect,useSyncExternalStore} from 'react';
import {isOldestFirst,randomPlaybackSnapshot,subscribeRandomPlayback,syncRandomPlayback,toggleOldestFirst} from '@/lib/random-playback';
import type {RandomCollection} from '../../../../shared/random-playback';
import {ShortcutIconLabel} from './shortcut-action-icon';

export function OldestFirstAction({item,disabled=false}:{item:RandomCollection;disabled?:boolean}) {
  useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
  useEffect(()=>{void syncRandomPlayback();},[]);
  const active=isOldestFirst(item);
  const label=active?'Tắt ưu tiên bài lâu chưa nghe':'Phát các bài lâu chưa nghe trước';
  return <button type="button" className={`shortcut-icon-action oldest-first-action${active?' is-active':''}`} disabled={disabled} aria-label={label} aria-pressed={active} title={label} onClick={()=>toggleOldestFirst(item)}><ShortcutIconLabel label={label} kind="oldestFirst"/></button>;
}

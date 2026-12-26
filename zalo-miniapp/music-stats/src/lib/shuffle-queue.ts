import type {NativePlayerQueueItem, NativePlayerState} from './ios-bridge';

export const isUpcomingQueueItem = (item: NativePlayerQueueItem, index: number, currentIndex: number) =>
  item.upcoming ?? (index > currentIndex);

function occurrenceKeys(queue: NativePlayerQueueItem[]) {
  const counts = new Map<string, number>();
  return queue.map(item => {
    const id = item.id || `${item.artist}\u001f${item.album}\u001f${item.title}`;
    const count = (counts.get(id) || 0) + 1;
    counts.set(id, count);
    return `${id}\u001e${count}`;
  });
}

type Session = {title: string; keys: string[]; consumed: string[]; current: string; history: string[]};
// This is display state only. Native queue indexes and Music's order stay intact.
export class ShuffleQueueProjection {
  private session: Session | null = null;
  reset() { this.session = null; }
  project(state: NativePlayerState): NativePlayerState {
    const keys = occurrenceKeys(state.queue);
    const keySet = new Set(keys);
    if (!keys.length) return state;
    const marked = state.queue.findIndex(item => item.current);
    const index = marked >= 0 ? marked : state.currentIndex;
    const current = keys[index] || '';
    const history = occurrenceKeys(state.history || []);
    const shuffled = state.shuffleMode !== 'off';
    let session = this.session;
    const previousKeys = new Set(session?.keys);
    if (!session || session.title !== state.queueTitle || !keys.some(key => previousKeys.has(key))) {
      // On first attachment during shuffle, a numerical prefix is not evidence
      // of playback. A preceding sequential snapshot is used when available.
      session = {title: state.queueTitle, keys, consumed: shuffled ? history.filter(key => keySet.has(key)) : keys.slice(0, index + 1), current: '', history};
    }
    const consumed = new Set(session.consumed.filter(key => keySet.has(key)));
    if (!shuffled) {
      consumed.clear();
      keys.slice(0, index + 1).forEach(key => consumed.add(key));
    } else {
      if (state.repeatMode === 'all' && current !== session.current && keys.every(key => consumed.has(key))) consumed.clear();
      // Native history also catches transitions while the UI was suspended.
      const oldHistory = new Set(session.history);
      for (const key of history) if (!oldHistory.has(key) && keySet.has(key)) consumed.add(key);
      if (current) consumed.add(current);
    }
    this.session = {title: state.queueTitle, keys, consumed: [...consumed], current, history};
    let changed = false;
    const queue = state.queue.map((item, i) => {
      const upcoming = shuffled ? !consumed.has(keys[i]) : i > index;
      if (item.upcoming === upcoming) return item;
      changed = true;
      return {...item, upcoming};
    });
    // Clock ticks also pass through here. Keep the queue identity when only
    // elapsed time changed, otherwise playlist subscribers rebuild the entire
    // library, album indexes and ranking history on every player update.
    return changed ? {...state, queue} : state;
  }
}

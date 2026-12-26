import type { NativePlayerState, NativeQueueItem } from './ios-bridge';

export interface SavedQueueItem {
  persistentId?: string;
  storeId?: string;
  title: string;
  artist: string;
  album?: string;
  duration?: number;
}

export interface SavedQueueSnapshot {
  id: string;
  title: string;
  savedAt: number;
  items: SavedQueueItem[];
}

const STORAGE_KEY = 'music_stats_saved_queues_v1';

let cached: SavedQueueSnapshot[] | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) {
    try { fn(); } catch {}
  }
}

function persist(list: SavedQueueSnapshot[]) {
  cached = list.slice(0, 1);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cached));
    }
  } catch {}
  emit();
}

export function savedQueuesSnapshot(): SavedQueueSnapshot[] {
  if (cached) return cached;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          cached = parsed
            .filter((q: any) => q && typeof q.id === 'string' && Array.isArray(q.items) && q.items.length > 0)
            .slice(0, 1);
          return cached;
        }
      }
    }
  } catch {}
  cached = [];
  return cached;
}

export function subscribeSavedQueues(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Extract the active/remaining tracks from NativePlayerState so resuming continues
 * from the current track without replaying finished songs.
 * Returns null if queue has < 1 track.
 */
export function extractSaveableQueueItems(state: NativePlayerState | null | undefined): SavedQueueItem[] {
  if (!state || !Array.isArray(state.queue) || state.queue.length < 1) return [];
  const rows = state.queue;
  const currentIdx = rows.findIndex(r => r.current);
  const idx = currentIdx >= 0 ? currentIdx : Math.max(0, state.currentIndex || 0);

  // If shuffle/upcoming flags are present, keep current track first followed by all upcoming tracks.
  const hasUpcomingFlags = rows.some(r => typeof r.upcoming === 'boolean');
  let selected = rows;
  if (hasUpcomingFlags) {
    const cur = rows[idx];
    const upcoming = rows.filter((r, i) => i !== idx && r.upcoming === true);
    selected = cur ? [cur, ...upcoming] : upcoming;
    if (selected.length === 0) selected = rows.slice(idx);
  } else {
    selected = rows.slice(idx);
  }
  if (selected.length === 0) selected = rows;

  return selected
    .map(row => ({
      persistentId: row.id?.trim() || undefined,
      title: String(row.title || '').trim(),
      artist: String(row.artist || '').trim(),
      album: String(row.album || '').trim() || undefined,
      duration: Number(row.duration) > 0 ? Number(row.duration) : undefined,
    }))
    .filter(item => item.title.length > 0 || Boolean(item.persistentId));
}

/**
 * Automatically save the current queue when it has >= 1 track,
 * overwriting any previously saved queue.
 * Returns the saved snapshot, or null if there were no tracks to save.
 */
export function saveQueueFromPlayerState(
  state: NativePlayerState | null | undefined,
  now = Date.now(),
): SavedQueueSnapshot | null {
  const items = extractSaveableQueueItems(state);
  if (items.length < 1) return null;

  const title =
    String(state?.queueTitle || '').trim() ||
    items[0]?.title ||
    'Hàng chờ đã lưu';

  const snapshot: SavedQueueSnapshot = {
    id: `sq_${now}_${Math.random().toString(36).slice(2, 7)}`,
    title,
    savedAt: now,
    items,
  };
  persist([snapshot]);
  return snapshot;
}

export function deleteSavedQueue(id: string): void {
  const existing = savedQueuesSnapshot();
  const next = existing.filter(q => q.id !== id);
  if (next.length !== existing.length) persist(next);
}

export function clearSavedQueues(): void {
  persist([]);
}

export function toNativeQueueItems(snapshot: SavedQueueSnapshot): NativeQueueItem[] {
  return snapshot.items.map(item => ({
    persistentId: item.persistentId,
    storeId: item.storeId,
    title: item.title,
    artist: item.artist,
    album: item.album,
    duration: item.duration,
  }));
}

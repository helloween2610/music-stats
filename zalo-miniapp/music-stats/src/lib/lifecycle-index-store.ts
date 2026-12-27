import { useSyncExternalStore } from 'react';
import { getFresh, getSavedData } from '@/lib/api';
import { vnToday } from '@/lib/fmt';
import type { SongLifecycleState } from '../../../../shared/song-lifecycle';

export interface TrackLifecycleBadge {
  state: SongLifecycleState;
  label: string;
  reason?: string;
}

const STORAGE_KEY = 'music_stats_song_lifecycle_index_v2';

let stateMap: Record<string, TrackLifecycleBadge> = {};
let loadedDate = '';
let fetchStarted = false;
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

function loadFromStorage() {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.byTrackId && typeof parsed.byTrackId === 'object') {
      stateMap = parsed.byTrackId;
      loadedDate = String(parsed.asOf || '');
    }
  } catch {}
}

function saveToStorage(asOf: string) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ asOf, byTrackId: stateMap }));
  } catch {}
}

loadFromStorage();

export function hydrateLifecycleIndex(
  asOf: string,
  items: ReadonlyArray<{ trackId: string; state: SongLifecycleState; label: string; reason?: string }>,
): void {
  const next: Record<string, TrackLifecycleBadge> = {};
  for (const it of items) {
    if (!it.trackId || !it.state || it.state === 'unclassified') continue;
    next[it.trackId] = { state: it.state, label: it.label, reason: it.reason };
  }
  stateMap = next;
  loadedDate = asOf;
  saveToStorage(asOf);
  notify();
}

export function ensureLifecycleIndexLoaded(): void {
  const today = vnToday();
  if (fetchStarted && loadedDate === today) return;
  fetchStarted = true;
  const path = `/insights/lifecycle?kind=song&asOf=${encodeURIComponent(today)}&v=5`;
  void getSavedData(path)
    .then((cached: any) => {
      if (Array.isArray(cached?.items) && !Object.keys(stateMap).length) {
        hydrateLifecycleIndex(String(cached.asOf || today), cached.items);
      }
    })
    .catch(() => {});
  void getFresh(path)
    .then((res: any) => {
      if (Array.isArray(res?.items)) {
        hydrateLifecycleIndex(String(res.asOf || today), res.items);
      } else {
        fetchStarted = false;
      }
    })
    .catch(() => {
      if (!Object.keys(stateMap).length) fetchStarted = false;
    });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  ensureLifecycleIndexLoaded();
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot() {
  return stateMap;
}

export function useTrackLifecycleBadge(trackId?: string): TrackLifecycleBadge | null {
  const map = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!trackId) return null;
  return map[trackId] || null;
}

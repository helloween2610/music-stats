import { useSyncExternalStore } from 'react';
import { getFresh, getSavedData } from '@/lib/api';
import { vnToday } from '@/lib/fmt';
import { LONGEVITY_CONFIG, type LongevityLabelEvaluation, type LongevityLabelId } from '@/lib/listening-longevity';

export interface TrackLongevityIcon {
  id: LongevityLabelId;
  icon: string;
  displayName: string;
  provisional?: boolean;
}

const STORAGE_KEY = 'music_stats_longevity_index_v2';

let indexMap: Record<string, TrackLongevityIcon[]> = {};
let loadedMonth = '';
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
    if (parsed && parsed.version === LONGEVITY_CONFIG.algorithmVersion && parsed.byTrackId && typeof parsed.byTrackId === 'object') {
      indexMap = parsed.byTrackId;
      loadedMonth = String(parsed.currentMonth || '');
    }
  } catch {}
}

function saveToStorage(currentMonth: string) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: LONGEVITY_CONFIG.algorithmVersion, currentMonth, byTrackId: indexMap }),
    );
  } catch {}
}

loadFromStorage();

export function ensureLongevityIndexLoaded(): void {
  const currentMonth = vnToday().slice(0, 7);
  if (fetchStarted && loadedMonth === currentMonth) return;
  fetchStarted = true;
  void getSavedData('/history/longevity-index')
    .catch(() => getFresh('/history/longevity-index'))
    .then((res: any) => {
      if (res && res.byTrackId && typeof res.byTrackId === 'object') {
        indexMap = res.byTrackId;
        loadedMonth = String(res.currentMonth || currentMonth);
        saveToStorage(loadedMonth);
        notify();
      } else {
        fetchStarted = false;
      }
    })
    .catch(() => {
      fetchStarted = false;
    });
}

export function upsertTrackLongevityInIndex(
  trackId: string,
  matchedLabels: ReadonlyArray<Pick<LongevityLabelEvaluation, 'id' | 'icon' | 'displayName' | 'provisional'>>,
): void {
  if (!trackId) return;
  const next: TrackLongevityIcon[] = matchedLabels.map(l => ({
    id: l.id,
    icon: l.icon,
    displayName: l.displayName,
    ...(l.provisional ? { provisional: true } : {}),
  }));
  const prev = indexMap[trackId];
  if (JSON.stringify(prev || []) === JSON.stringify(next)) return;
  indexMap = { ...indexMap };
  if (next.length > 0) indexMap[trackId] = next;
  else delete indexMap[trackId];
  saveToStorage(loadedMonth || vnToday().slice(0, 7));
  notify();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  ensureLongevityIndexLoaded();
  return () => { listeners.delete(cb); };
}

function getSnapshot() {
  return indexMap;
}

const EMPTY_ICONS: readonly TrackLongevityIcon[] = [];

export function useLongevityIndexMap(): Record<string, TrackLongevityIcon[]> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useTrackLongevityIcons(trackId?: string): readonly TrackLongevityIcon[] {
  const map = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!trackId) return EMPTY_ICONS;
  return map[trackId] || EMPTY_ICONS;
}

import { useSyncExternalStore } from 'react';
import {
  mergeEmotionalTagsState,
  normalizeTagList,
  type EmotionalTagKey,
  type EmotionalTagsState,
} from '../../../../shared/emotional-tags';
import { API_BASE, API_TOKEN } from '@/config';

const STORAGE_KEY = 'music_stats_emotional_tags_v1';
const PENDING_KEY = 'music_stats_emotional_tags_pending_v1';

interface StoreSnapshot {
  state: EmotionalTagsState;
  pendingSync: boolean;
}

let currentState: EmotionalTagsState = { version: 1, byTrackId: {} };
let pendingSync = false;
let fetchStarted = false;
let snapshotCache: StoreSnapshot = { state: currentState, pendingSync };
const listeners = new Set<() => void>();

function emit() {
  snapshotCache = { state: currentState, pendingSync };
  for (const fn of listeners) fn();
}

function loadLocal() {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.byTrackId && typeof parsed.byTrackId === 'object') {
        currentState = { version: 1, byTrackId: parsed.byTrackId };
      }
    }
    pendingSync = localStorage.getItem(PENDING_KEY) === '1';
    snapshotCache = { state: currentState, pendingSync };
  } catch {}
}

function saveLocal() {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentState));
    if (pendingSync) localStorage.setItem(PENDING_KEY, '1');
    else localStorage.removeItem(PENDING_KEY);
  } catch {}
}

loadLocal();

async function pushToServer() {
  try {
    const res = await fetch(`${API_BASE}/memories/emotions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_TOKEN}`,
      },
      body: JSON.stringify({ state: currentState }),
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    if (data?.state?.byTrackId) {
      currentState = mergeEmotionalTagsState(currentState, data.state);
    }
    pendingSync = false;
    saveLocal();
    emit();
  } catch {
    // Remain pendingSync = true until next successful sync
  }
}

export function ensureEmotionalTagsLoaded() {
  if (fetchStarted) return;
  fetchStarted = true;
  if (pendingSync) {
    void pushToServer();
    return;
  }
  void fetch(`${API_BASE}/memories/emotions`, {
    headers: { Authorization: `Bearer ${API_TOKEN}` },
  })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (data?.state?.byTrackId) {
        currentState = mergeEmotionalTagsState(currentState, data.state);
        saveLocal();
        emit();
      }
    })
    .catch(() => {
      fetchStarted = false;
    });
}

export function setTrackEmotionalTags(trackId: string, tags: EmotionalTagKey[]): EmotionalTagKey[] {
  const prev = currentState.byTrackId[trackId]?.tags || [];
  const nextTags = normalizeTagList(tags);
  currentState = {
    version: 1,
    byTrackId: {
      ...currentState.byTrackId,
      [trackId]: {
        trackId,
        tags: nextTags,
        updatedAt: new Date().toISOString(),
      },
    },
  };
  pendingSync = true;
  saveLocal();
  emit();
  void pushToServer();
  return prev;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  ensureEmotionalTagsLoaded();
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): StoreSnapshot {
  return snapshotCache;
}

export function useEmotionalTagsStore(): StoreSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const EMPTY_TAGS: EmotionalTagKey[] = [];

export function useTrackEmotionalTags(trackId?: string): EmotionalTagKey[] {
  const { state } = useEmotionalTagsStore();
  if (!trackId) return EMPTY_TAGS;
  return state.byTrackId[trackId]?.tags || EMPTY_TAGS;
}

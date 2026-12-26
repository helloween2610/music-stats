import { useSyncExternalStore } from 'react';
import {
  mergeSavedStoriesState,
  type MusicStoryResult,
  type SavedMusicStory,
  type SavedStoriesState,
} from '../../../../shared/music-story';
import { API_BASE, API_TOKEN } from '@/config';

const STORAGE_KEY = 'music_stats_saved_stories_v1';
const PENDING_KEY = 'music_stats_saved_stories_pending_v1';

interface StoreSnapshot {
  state: SavedStoriesState;
  pendingSync: boolean;
}

let currentState: SavedStoriesState = { version: 1, byId: {} };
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
      if (parsed && parsed.byId && typeof parsed.byId === 'object') {
        currentState = { version: 1, byId: parsed.byId };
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
    const res = await fetch(`${API_BASE}/memories/saved-stories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_TOKEN}`,
      },
      body: JSON.stringify({ state: currentState }),
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    if (data?.state?.byId) {
      currentState = mergeSavedStoriesState(currentState, data.state);
    }
    pendingSync = false;
    saveLocal();
    emit();
  } catch {}
}

export function ensureSavedStoriesLoaded() {
  if (fetchStarted) return;
  fetchStarted = true;
  if (pendingSync) {
    void pushToServer();
    return;
  }
  void fetch(`${API_BASE}/memories/saved-stories`, {
    headers: { Authorization: `Bearer ${API_TOKEN}` },
  })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (data?.state?.byId) {
        currentState = mergeSavedStoriesState(currentState, data.state);
        saveLocal();
        emit();
      }
    })
    .catch(() => {
      fetchStarted = false;
    });
}

export function saveMusicStorySnapshot(story: MusicStoryResult, note?: string): SavedMusicStory {
  const id = `story_${story.periodKey}_${Date.now().toString(36)}`;
  const saved: SavedMusicStory = {
    ...story,
    id,
    savedAt: new Date().toISOString(),
    ...(note && note.trim() ? { note: note.trim() } : {}),
    deletedAt: null,
  };
  currentState = {
    version: 1,
    byId: {
      ...currentState.byId,
      [id]: saved,
    },
  };
  pendingSync = true;
  saveLocal();
  emit();
  void pushToServer();
  return saved;
}

export function deleteSavedStory(id: string): SavedMusicStory | null {
  const existing = currentState.byId[id];
  if (!existing) return null;
  currentState = {
    version: 1,
    byId: {
      ...currentState.byId,
      [id]: {
        ...existing,
        deletedAt: new Date().toISOString(),
      },
    },
  };
  pendingSync = true;
  saveLocal();
  emit();
  void pushToServer();
  return existing;
}

export function restoreSavedStory(prev: SavedMusicStory) {
  currentState = {
    version: 1,
    byId: {
      ...currentState.byId,
      [prev.id]: {
        ...prev,
        deletedAt: null,
      },
    },
  };
  pendingSync = true;
  saveLocal();
  emit();
  void pushToServer();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  ensureSavedStoriesLoaded();
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): StoreSnapshot {
  return snapshotCache;
}

export function useSavedStoriesStore(): StoreSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

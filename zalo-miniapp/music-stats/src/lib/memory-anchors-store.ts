import { useSyncExternalStore } from 'react';
import {
  mergeMemoryAnchorsState,
  normalizeMemoryAnchor,
  type MemoryAnchor,
  type MemoryAnchorsState,
} from '../../../../shared/memory-anchors';
import { API_BASE, API_TOKEN } from '@/config';

const STORAGE_KEY = 'music_stats_memory_anchors_v1';
const PENDING_KEY = 'music_stats_memory_anchors_pending_v1';

interface StoreSnapshot {
  state: MemoryAnchorsState;
  pendingSync: boolean;
}

let currentState: MemoryAnchorsState = { version: 1, byId: {} };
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
    const res = await fetch(`${API_BASE}/memories/anchors`, {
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
      currentState = mergeMemoryAnchorsState(currentState, data.state);
    }
    pendingSync = false;
    saveLocal();
    emit();
  } catch {
    // Keep pendingSync = true until next successful sync
  }
}

export function ensureMemoryAnchorsLoaded() {
  if (fetchStarted) return;
  fetchStarted = true;
  if (pendingSync) {
    void pushToServer();
    return;
  }
  void fetch(`${API_BASE}/memories/anchors`, {
    headers: { Authorization: `Bearer ${API_TOKEN}` },
  })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (data?.state?.byId) {
        currentState = mergeMemoryAnchorsState(currentState, data.state);
        saveLocal();
        emit();
      }
    })
    .catch(() => {
      fetchStarted = false;
    });
}

export function upsertMemoryAnchor(
  draft: Omit<MemoryAnchor, 'id' | 'revision' | 'updatedAt' | 'deletedAt'> & { id?: string },
): MemoryAnchor | null {
  const existing = draft.id ? currentState.byId[draft.id] : undefined;
  const id = existing?.id || draft.id || `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const normalized = normalizeMemoryAnchor({
    ...existing,
    ...draft,
    id,
    revision: existing ? existing.revision + 1 : 1,
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  });
  if (!normalized) return null;
  currentState = {
    version: 1,
    byId: {
      ...currentState.byId,
      [id]: normalized,
    },
  };
  pendingSync = true;
  saveLocal();
  emit();
  void pushToServer();
  return normalized;
}

export function deleteMemoryAnchor(id: string): MemoryAnchor | null {
  const existing = currentState.byId[id];
  if (!existing) return null;
  const now = new Date().toISOString();
  currentState = {
    version: 1,
    byId: {
      ...currentState.byId,
      [id]: {
        ...existing,
        revision: existing.revision + 1,
        updatedAt: now,
        deletedAt: now,
      },
    },
  };
  pendingSync = true;
  saveLocal();
  emit();
  void pushToServer();
  return existing;
}

export function restoreMemoryAnchor(prev: MemoryAnchor) {
  currentState = {
    version: 1,
    byId: {
      ...currentState.byId,
      [prev.id]: {
        ...prev,
        revision: (currentState.byId[prev.id]?.revision || prev.revision) + 1,
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
    },
  };
  pendingSync = true;
  saveLocal();
  emit();
  void pushToServer();
}

export function dismissMemoryConflictCopies(id: string) {
  const existing = currentState.byId[id];
  if (!existing || !existing.conflictCopies?.length) return;
  const { conflictCopies: _ignored, ...rest } = existing;
  currentState = {
    version: 1,
    byId: {
      ...currentState.byId,
      [id]: {
        ...rest,
        revision: existing.revision + 1,
        updatedAt: new Date().toISOString(),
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
  ensureMemoryAnchorsLoaded();
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): StoreSnapshot {
  return snapshotCache;
}

export function useMemoryAnchorsStore(): StoreSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

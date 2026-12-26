import { useSyncExternalStore } from 'react';
import {
  mergeArtistCountriesState,
  normalizeArtistKey,
  normalizeCountryCode,
  type ArtistCountriesState,
  type ArtistCountryRecord,
} from '../../../../shared/music-world-map';
import { API_BASE, API_TOKEN } from '@/config';

const STORAGE_KEY = 'music_stats_artist_countries_v1';
const PENDING_KEY = 'music_stats_artist_countries_pending_v1';

interface StoreSnapshot {
  state: ArtistCountriesState;
  pendingSync: boolean;
}

let currentState: ArtistCountriesState = { version: 1, byArtist: {} };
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
      if (parsed && parsed.byArtist && typeof parsed.byArtist === 'object') {
        currentState = { version: 1, byArtist: parsed.byArtist };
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
    const res = await fetch(`${API_BASE}/insights/artist-countries`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_TOKEN}`,
      },
      body: JSON.stringify({ state: currentState }),
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    if (data?.state?.byArtist) {
      currentState = mergeArtistCountriesState(currentState, data.state);
    }
    pendingSync = false;
    saveLocal();
    emit();
  } catch {
    // Keep pendingSync = true until next successful sync
  }
}

export function ensureArtistCountriesLoaded() {
  if (fetchStarted) return;
  fetchStarted = true;
  if (pendingSync) {
    void pushToServer();
    return;
  }
  void fetch(`${API_BASE}/insights/artist-countries`, {
    headers: { Authorization: `Bearer ${API_TOKEN}` },
  })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (data?.state?.byArtist) {
        currentState = mergeArtistCountriesState(currentState, data.state);
        saveLocal();
        emit();
      }
    })
    .catch(() => {
      fetchStarted = false;
    });
}

export function mergeRemoteArtistCountries(remote: ArtistCountriesState) {
  if (!remote || !remote.byArtist) return;
  currentState = mergeArtistCountriesState(currentState, remote);
  saveLocal();
  emit();
}

export async function autoFillArtistCountries(
  artists: string[],
): Promise<{ matched: Array<{ artist: string; countryCode: string }>; skipped: string[] }> {
  const res = await fetch(`${API_BASE}/insights/artist-countries/auto-fill`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_TOKEN}`,
    },
    body: JSON.stringify({ artists }),
  });
  if (!res.ok) return { matched: [], skipped: artists };
  const data = await res.json().catch(() => null);
  if (data?.state?.byArtist) {
    currentState = mergeArtistCountriesState(currentState, data.state);
    saveLocal();
    emit();
  }
  return {
    matched: Array.isArray(data?.matched) ? data.matched : [],
    skipped: Array.isArray(data?.skipped) ? data.skipped : [],
  };
}

export function setArtistCountry(artist: string, countryCode: string | null) {
  const key = normalizeArtistKey(artist);
  if (!key) return;
  const code = normalizeCountryCode(countryCode);
  const rec: ArtistCountryRecord = {
    artist: artist.trim(),
    countryCode: code,
    source: 'manual',
    updatedAt: new Date().toISOString(),
    isManual: true,
  };
  currentState = {
    version: 1,
    byArtist: {
      ...currentState.byArtist,
      [key]: rec,
    },
  };
  pendingSync = true;
  saveLocal();
  emit();
  void pushToServer();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  ensureArtistCountriesLoaded();
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): StoreSnapshot {
  return snapshotCache;
}

export function useArtistCountriesStore(): StoreSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useArtistCountryCode(artist?: string): string | null {
  const { state } = useArtistCountriesStore();
  if (!artist) return null;
  const rec = state.byArtist[normalizeArtistKey(artist)];
  return rec?.countryCode || null;
}

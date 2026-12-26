import { CAN_WRITE, IPAD_LAYOUT, IOS_APP } from '@/config';
import { getFresh, postJson } from '@/lib/api';

export * from './gesture-actions';
import {DEFAULT_GESTURE_PREFERENCES,GESTURE_DEFINITIONS,GESTURE_ACTIONS,GESTURE_ITEM_ACTIONS,type GesturePreferences,type GestureId,type GestureAction,type GestureItemAction} from './gesture-actions';

const KEY = 'music-stats:gesture-preferences:v1';
const SYNC_PATH = '/settings/gesture';
const listeners = new Set<(value: GesturePreferences) => void>();

function normalize(value: unknown): GesturePreferences {
  const source = value && typeof value === 'object' ? value as Partial<GesturePreferences> : {};
  const result = { ...DEFAULT_GESTURE_PREFERENCES };
  for (const definition of GESTURE_DEFINITIONS) {
    const action = source[definition.id];
    const valid = definition.scope === 'item'
      ? GESTURE_ITEM_ACTIONS.some(item => item.value === action || (action === 'none' && item.value === 'item-none'))
      : GESTURE_ACTIONS.some(item => item.value === action);
    if (typeof action === 'string' && valid) {
      result[definition.id] = (definition.scope === 'item' && action === 'none' ? 'item-none' : action) as GestureAction | GestureItemAction;
    }
  }
  return result;
}

function load(): GesturePreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_GESTURE_PREFERENCES };
  try {
    const saved = window.localStorage.getItem(KEY);
    return normalize(saved ? JSON.parse(saved) : DEFAULT_GESTURE_PREFERENCES);
  } catch {
    return { ...DEFAULT_GESTURE_PREFERENCES };
  }
}

let current = load();
let syncInFlight: Promise<GesturePreferences> | null = null;
let localRevision = 0;

function publish(value: GesturePreferences) {
  current = value;
  try { if (typeof window !== 'undefined') window.localStorage.setItem(KEY, JSON.stringify(current)); } catch {}
  for (const listener of listeners) listener(current);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('gesture-preferences-changed'));
  return current;
}

async function pushGesturePreferences(revision: number) {
  if (!CAN_WRITE || typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const result = await postJson(SYNC_PATH, { preferences: current });
  if (revision !== localRevision || result.status !== 200 || !result.data?.settings?.preferences) return;
  publish(normalize(result.data.settings.preferences));
}

export function syncGesturePreferences(): Promise<GesturePreferences> {
  if (!CAN_WRITE || typeof window === 'undefined' || typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(current);
  if (syncInFlight) return syncInFlight;
  const revision = localRevision;
  syncInFlight = getFresh(SYNC_PATH).then(data => {
    if (revision !== localRevision) return current;
    if (data?.settings?.preferences) return publish(normalize(data.settings.preferences));
    // The established iPhone preferences seed a new shared profile. A newly
    // installed iPad waits for that seed so its defaults cannot overwrite it.
    if (!IPAD_LAYOUT) void pushGesturePreferences(revision);
    return current;
  }).catch(() => current).finally(() => { syncInFlight = null; });
  return syncInFlight;
}

export function readGesturePreferences() { return current; }

export function subscribeGesturePreferences(listener: (value: GesturePreferences) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function updateGesturePreference(id: GestureId, action: GestureAction | GestureItemAction) {
  localRevision += 1;
  const value = publish(normalize({ ...current, [id]: action }));
  void pushGesturePreferences(localRevision);
  return value;
}

export function resetGesturePreferences() {
  localRevision += 1;
  const value = publish(normalize(DEFAULT_GESTURE_PREFERENCES));
  void pushGesturePreferences(localRevision);
  return value;
}


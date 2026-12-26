import {windowRefreshGate} from './periodic-refresh';
import { CAN_WRITE, IOS_APP } from '@/config';
import { getFresh, postJson } from '@/lib/api';
import { readAppearancePreferences, replaceAppearancePreferences } from '@/lib/appearance-preferences';
import { readInterfacePreferences, replaceInterfacePreferences } from '@/lib/interface-preferences';
import { subscribeAppForeground } from '@/lib/foreground';

const SYNC_PATH = '/settings/presentation';
const STATE_KEY = 'music-stats:presentation-sync:v1';
const refreshGate=windowRefreshGate('stats:presentation-window:v1');

type SyncState = { dirty: boolean; updatedAt?: string };
let state: SyncState = (() => {
  try { return JSON.parse(window.localStorage.getItem(STATE_KEY) || '{}') as SyncState; }
  catch { return { dirty: false }; }
})();
let applyingRemote = false;
let localRevision = 0;
let syncInFlight: Promise<void> | null = null;
let pushTimer: ReturnType<typeof setTimeout> | undefined;

const saveState = () => {
  try { window.localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch {}
};
const payload = () => ({
  interfacePreferences: readInterfacePreferences(),
  appearancePreferences: readAppearancePreferences(),
});

function applyRemote(settings: any) {
  if (!settings?.interfacePreferences || !settings?.appearancePreferences) return;
  applyingRemote = true;
  try {
    replaceInterfacePreferences(settings.interfacePreferences);
    replaceAppearancePreferences(settings.appearancePreferences);
    state = { dirty: false, updatedAt: typeof settings.updatedAt === 'string' ? settings.updatedAt : state.updatedAt };
    saveState();
  } finally { applyingRemote = false; }
}

async function push(revision = localRevision) {
  if (!CAN_WRITE || navigator.onLine === false) return;
  const result = await postJson(SYNC_PATH, payload());
  if (revision !== localRevision || result.status !== 200 || !result.data?.settings) return;
  applyRemote(result.data.settings);
}

function schedulePush() {
  if (applyingRemote || !CAN_WRITE) return;
  localRevision += 1;
  state = { ...state, dirty: true };
  saveState();
  clearTimeout(pushTimer);
  const revision = localRevision;
  pushTimer = setTimeout(() => { void push(revision); }, 120);
}

export function syncPresentationPreferences(force=false): Promise<void> {
  if (!CAN_WRITE || navigator.onLine === false) return Promise.resolve();
  // A committed settings delta must be read after any older read finishes.
  if (syncInFlight) return force ? syncInFlight.then(() => syncPresentationPreferences(true)) : syncInFlight;
  if (state.dirty) {
    syncInFlight = push().finally(() => { syncInFlight = null; });
    return syncInFlight;
  }
  if(!force&&!refreshGate.due())return Promise.resolve();
  const revision = localRevision;
  syncInFlight = getFresh(SYNC_PATH).then(data => {
    if (revision !== localRevision) return;
    const settings = data?.settings;
    if (!settings) { state = { ...state, dirty: true }; saveState(); return push(revision); }
    refreshGate.complete();
    if (settings.updatedAt && settings.updatedAt === state.updatedAt) return undefined;
    applyRemote(settings);
    return undefined;
  }).catch(() => undefined).then(() => undefined).finally(() => { syncInFlight = null; });
  return syncInFlight;
}

if (typeof window !== 'undefined' && CAN_WRITE) {
  window.addEventListener('interface-preferences-changed', schedulePush);
  window.addEventListener('appearance-preferences-changed', schedulePush);
  window.addEventListener('online', () => { void syncPresentationPreferences(true); });
  subscribeAppForeground(() => { void syncPresentationPreferences(true); }, {deferMs: IOS_APP ? 900 : 0});
  queueMicrotask(() => { void syncPresentationPreferences(true); });

}

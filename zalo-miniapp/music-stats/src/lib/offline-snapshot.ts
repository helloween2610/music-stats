import { IOS_APP } from '@/config';
import type { LastGoodStore, Saved } from './last-good';

type SnapshotStore = Pick<LastGoodStore, 'exportEntries'|'importEntries'|'subscribe'>;
type OfflineSnapshot = { version: 1; savedAt: number; stores: Record<string, Record<string, Saved>> };

const FILE_PATH = 'music-stats/offline-snapshot-v1.json';
const stores = new Map<string, SnapshotStore>();
const restoreCallbacks = new Map<string, () => void>();
let restored = false;
let writeTimer: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<void> | undefined;
let writeAgain = false;
let writesDisabled = false;

export function registerOfflineStore(name: string, store: SnapshotStore, onRestore?: () => void) {
  stores.set(name, store);
  if (onRestore) restoreCallbacks.set(name, onRestore);
  store.subscribe(() => {
    if (restored && !writesDisabled) scheduleOfflineSnapshotWrite();
  });
}

function currentSnapshot(): OfflineSnapshot {
  return {
    version: 1,
    savedAt: Date.now(),
    stores: Object.fromEntries([...stores].map(([name, store]) => [name, store.exportEntries()])),
  };
}

async function filesystem() {
  const [{ Filesystem, Directory, Encoding }] = await Promise.all([import('@capacitor/filesystem')]);
  return { Filesystem, Directory, Encoding };
}

async function writeSnapshot() {
  if (!IOS_APP || writesDisabled) return;
  if (writing) { writeAgain = true; return writing; }
  writing = (async () => {
    try {
      const { Filesystem, Directory, Encoding } = await filesystem();
      await Filesystem.writeFile({
        path: FILE_PATH,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
        data: JSON.stringify(currentSnapshot()),
      });
    } catch { /* localStorage and native Media Library remain valid fallbacks */ }
  })().finally(() => {
    writing = undefined;
    if (writeAgain && !writesDisabled) { writeAgain = false; scheduleOfflineSnapshotWrite(0); }
  });
  return writing;
}

export function scheduleOfflineSnapshotWrite(delay = 800) {
  if (!IOS_APP || writesDisabled) return;
  clearTimeout(writeTimer);
  writeTimer = setTimeout(() => { writeTimer = undefined; void writeSnapshot(); }, delay);
}

export function recoverOfflineViewDates(entries: Record<string, Saved>, savedAt: number): Record<string, Saved> {
  if (!Number.isFinite(savedAt) || savedAt <= 0 || !entries || typeof entries !== 'object') return entries;
  return Object.fromEntries(Object.entries(entries).map(([path, entry]) =>
    [path, path.startsWith('view:') && entry?.at === 0 && entry.data != null ? {...entry, at: savedAt} : entry]));
}

export async function restoreOfflineStores() {
  if (!IOS_APP || restored) { restored = true; return; }
  try {
    const { Filesystem, Directory, Encoding } = await filesystem();
    const file = await Filesystem.readFile({ path: FILE_PATH, directory: Directory.Data, encoding: Encoding.UTF8 });
    const text = typeof file.data === 'string' ? file.data : await file.data.text();
    const snapshot = JSON.parse(text) as OfflineSnapshot;
    if (snapshot?.version === 1 && snapshot.stores && typeof snapshot.stores === 'object') {
      for (const [name, value] of Object.entries(snapshot.stores)) stores.get(name)?.importEntries(recoverOfflineViewDates(value, snapshot.savedAt));
      for (const callback of restoreCallbacks.values()) callback();
    }
  } catch { /* first install, deleted data or an interrupted old write */ }
  restored = true;
}

/**
 * The legacy aggregate is read-only during startup. Even when native mirror
 * verification is temporarily unavailable, a cache event must never restart
 * the old multi-megabyte rewrite loop.
 */
export function suspendLegacyOfflineSnapshotWrites() {
  writesDisabled = true;
  writeAgain = false;
  clearTimeout(writeTimer);
  writeTimer = undefined;
}

/** Stop the obsolete all-store JSON mirror after native SQLite is verified. */
export async function disableLegacyOfflineSnapshot() {
  suspendLegacyOfflineSnapshotWrites();
  restored = true;
  try { await writing; } catch {}
  try {
    const { Filesystem, Directory } = await filesystem();
    await Filesystem.deleteFile({ path: FILE_PATH, directory: Directory.Data });
  } catch { /* Missing legacy file or an unavailable filesystem is harmless. */ }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && restored && !writesDisabled) { clearTimeout(writeTimer); writeTimer = undefined; void writeSnapshot(); }
  });
  window.addEventListener('pagehide', () => {
    if (restored && !writesDisabled) { clearTimeout(writeTimer); writeTimer = undefined; void writeSnapshot(); }
  });
}

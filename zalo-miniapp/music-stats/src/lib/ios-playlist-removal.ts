import type { Playlist, PlaylistSnapshot } from './playlists';

const normalizeId = (id: unknown) => {
  const raw = String(id || '').trim();
  if (!raw) return '';
  try { return (/^\d+$/.test(raw) ? BigInt(raw).toString(16) : raw).toUpperCase(); }
  catch { return raw.toUpperCase(); }
};

const normalizeName = (name: unknown) =>
  String(name || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');

export type IosPlaylistRemovalOptions = {
  /** Minimum elapsed time between scan #1 and scan #2 so duplicate event bursts never double-count. */
  minConfirmGapMs?: number;
  /** Minimum fraction of previously known playlists that must still be present for a scan to be trusted as complete. */
  minRetentionRatio?: number;
  /** Maximum fraction of playlists allowed to be missing in one unprompted auto-removal pass. */
  maxMissingRatio?: number;
  /** Minimum absolute missing allowance (for small libraries where 15% < 1). */
  minMissingAllowance?: number;
};

export type IosPlaylistRemovalResult = {
  /** IDs confirmed missing on 2 consecutive healthy full scans. */
  confirmedRemovedIds: Set<string>;
  /** Number of playlists currently at 1 strike (awaiting confirmation scan). */
  pendingCount: number;
  /** Copy of `current` with confirmed-removed playlists pruned (same reference when none removed). */
  prunedCurrent: PlaylistSnapshot;
  /** Whether the scan passed the completeness/non-truncation guard. */
  healthyScan: boolean;
};

/**
 * Two-consecutive-scan confirmation tracker for iOS MPMediaQuery playlist deletions.
 *
 * MPMediaQuery on iOS can occasionally return a truncated list during cold launch or
 * iCloud Music Library lag (e.g. 68 out of 386 playlists). This tracker:
 * 1. Rejects any scan that looks truncated (< 85% retention) and resets pending strikes.
 * 2. Requires a playlist to be absent on 2 consecutive healthy scans separated by at least
 *    `minConfirmGapMs` before authorizing removal.
 * 3. Immediately clears a playlist's strike if it reappears on the next scan.
 */
export function createIosPlaylistRemovalTracker(options: IosPlaylistRemovalOptions = {}) {
  const minConfirmGapMs = options.minConfirmGapMs ?? 2500;
  const minRetentionRatio = options.minRetentionRatio ?? 0.85;
  const maxMissingRatio = options.maxMissingRatio ?? 0.15;
  const minMissingAllowance = options.minMissingAllowance ?? 5;

  // Map normalized playlist ID -> timestamp (ms) of the first healthy scan where it was missing.
  const firstMissingAt = new Map<string, number>();

  function reset() {
    firstMissingAt.clear();
  }

  function reconcile(
    native: PlaylistSnapshot,
    current: PlaylistSnapshot,
    nowMs = Date.now(),
  ): IosPlaylistRemovalResult {
    const confirmedRemovedIds = new Set<string>();
    const currentPlaylists = current.playlists || [];
    const nativePlaylists = native.playlists || [];

    if (!currentPlaylists.length || !nativePlaylists.length) {
      firstMissingAt.clear();
      return { confirmedRemovedIds, pendingCount: 0, prunedCurrent: current, healthyScan: false };
    }

    const nativeIds = new Set(nativePlaylists.map(p => normalizeId(p.id)).filter(Boolean));
    const nativeNames = new Set(nativePlaylists.map(p => normalizeName(p.name)).filter(Boolean));

    const presentInNative = (p: Playlist) => {
      const idKey = normalizeId(p.id);
      if (idKey && nativeIds.has(idKey)) return true;
      const nameKey = normalizeName(p.name);
      return !!nameKey && nativeNames.has(nameKey);
    };

    const missing: Playlist[] = [];
    let presentCount = 0;
    for (const p of currentPlaylists) {
      if (presentInNative(p)) presentCount++;
      else missing.push(p);
    }

    const maxAllowedMissing = Math.max(minMissingAllowance, Math.floor(currentPlaylists.length * maxMissingRatio));
    const minRequiredPresent = Math.max(1, Math.floor(currentPlaylists.length * minRetentionRatio));
    const healthyScan = presentCount >= minRequiredPresent && missing.length <= maxAllowedMissing;

    if (!healthyScan) {
      // Short/laggy MPMediaQuery capture: never accumulate strikes or remove anything.
      firstMissingAt.clear();
      return { confirmedRemovedIds, pendingCount: 0, prunedCurrent: current, healthyScan: false };
    }

    const missingIdKeys = new Set(missing.map(p => normalizeId(p.id)).filter(Boolean));

    // Clear strikes for any playlist that reappeared.
    for (const trackedId of [...firstMissingAt.keys()]) {
      if (!missingIdKeys.has(trackedId)) firstMissingAt.delete(trackedId);
    }

    for (const p of missing) {
      const idKey = normalizeId(p.id);
      if (!idKey) continue;
      const seenFirst = firstMissingAt.get(idKey);
      if (seenFirst === undefined) {
        firstMissingAt.set(idKey, nowMs);
      } else if (nowMs - seenFirst >= minConfirmGapMs) {
        confirmedRemovedIds.add(idKey);
        firstMissingAt.delete(idKey);
      }
    }

    if (!confirmedRemovedIds.size) {
      return {
        confirmedRemovedIds,
        pendingCount: firstMissingAt.size,
        prunedCurrent: current,
        healthyScan: true,
      };
    }

    const prunedPlaylists = currentPlaylists.filter(p => !confirmedRemovedIds.has(normalizeId(p.id)));
    const prunedCurrent: PlaylistSnapshot = { ...current, playlists: prunedPlaylists };
    return {
      confirmedRemovedIds,
      pendingCount: firstMissingAt.size,
      prunedCurrent,
      healthyScan: true,
    };
  }

  return { reconcile, reset };
}

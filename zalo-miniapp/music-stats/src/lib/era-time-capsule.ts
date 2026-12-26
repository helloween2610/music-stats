import { canonicalAlbum } from '@/lib/album-groups';
import { selectExactFitDuration } from '@/lib/exact-fit-duration';
import { isDislikedSong } from '@/lib/song-visibility';
import type { NativeQueueItem } from '@/lib/ios-bridge';
import type { EraSegment } from '@/lib/musical-eras';

export interface EraCapsuleOptions {
  /** Desired total queue duration in minutes (default 45, fitted via exact-fit ±30s). */
  targetMinutes?: number;
  /** Maximum candidate pool before duration fitting (default 36). */
  poolLimit?: number;
  /** Optional deterministic RNG for tests. */
  rng?: () => number;
}

function fold(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('vi')
    .trim();
}

function trackKey(artist: unknown, title: unknown): string {
  return `${fold(artist)}\u001f${fold(title)}`;
}

function toQueueItem(row: any): NativeQueueItem | null {
  const artist = String(row?.artist || row?.albumArtist || row?.album_artist || '').trim();
  const title = String(row?.title || '').trim();
  if (!artist || !title) return null;
  const persistentId = String(row?.persistentId || row?.apple_pid || row?.applePid || '').trim() || undefined;
  const storeId = String(row?.storeId || row?.catalog_id || '').trim() || undefined;
  const catalogUrl = String(row?.catalogUrl || '').trim() || undefined;
  const album = String(row?.album || '').trim() || undefined;
  const duration = Number(row?.duration ?? row?.duration_s) || undefined;
  return { persistentId, storeId, catalogUrl, artist, title, album, duration };
}

function trackProminenceScore(row: any): number {
  const plays =
    Number(row?.effectivePlays ?? row?.plays ?? row?.playCount ?? row?.apple_plays ?? 0) || 0;
  const lovedBonus =
    row?.loved === true || row?.loved === 1 || Number(row?.rating) >= 80 ? 15 : 0;
  return plays + lovedBonus;
}

/**
 * Softly spaces consecutive tracks by the same artist without losing any track,
 * keeping index 0 (the #1 anthem of the Era) pinned at the front.
 */
function spaceArtists(items: NativeQueueItem[]): NativeQueueItem[] {
  if (items.length <= 2) return items;
  const remaining = [...items];
  const result: NativeQueueItem[] = [remaining.shift()!];
  while (remaining.length > 0) {
    const lastArtist = fold(result[result.length - 1].artist);
    const idx = remaining.findIndex(item => fold(item.artist) !== lastArtist);
    const pick = idx >= 0 ? idx : 0;
    result.push(remaining.splice(pick, 1)[0]);
  }
  return result;
}

/**
 * Builds a ~45-minute "Era Time-Capsule" queue from in-library tracks,
 * always prioritizing the Era's most prominent songs:
 * 1) Locks ALL matched Top Songs of the Era in prominence order (#1, #2, ...)
 * 2) If time budget remains, fills with the highest-played tracks from the Era's Top Albums
 *    and Top Artists (deterministic prominence order, never randomly dropping Top Songs)
 * 3) Fits remaining duration to `targetMinutes` (default 45 min, ±30s) via Exact-Fit Duration
 * 4) Keeps the #1 anthem first with soft artist spacing for smooth listening
 */
export function buildEraTimeCapsuleQueue(
  segment: Pick<EraSegment, 'topSongs' | 'topArtists' | 'topAlbums'>,
  library: readonly any[],
  options: EraCapsuleOptions = {},
): NativeQueueItem[] {
  const targetMinutes = Math.max(5, Math.min(240, options.targetMinutes ?? 45));
  const targetCount = Math.max(12, Math.min(60, Math.round(options.poolLimit ?? 36)));
  const targetSeconds = Math.round(targetMinutes * 60);
  const maxOvershoot = 30;

  const eligible = (Array.isArray(library) ? library : []).filter(row => row && !isDislikedSong(row));
  if (eligible.length === 0) return [];

  const byId = new Map<string, any>();
  const byName = new Map<string, any>();
  const byArtist = new Map<string, any[]>();
  const byAlbum = new Map<string, any[]>();

  for (const row of eligible) {
    const id = String(row?.id || row?.tid || '').trim();
    if (id && !byId.has(id)) byId.set(id, row);

    const artist = row?.artist || row?.albumArtist || row?.album_artist || '';
    const albumArtist = row?.albumArtist || row?.album_artist || row?.artist || '';
    const title = row?.title || '';
    const key = trackKey(artist, title);
    if (artist && title && !byName.has(key)) byName.set(key, row);

    const artistKeys = new Set([fold(artist), fold(albumArtist)].filter(Boolean));
    for (const ak of artistKeys) {
      let arr = byArtist.get(ak);
      if (!arr) { arr = []; byArtist.set(ak, arr); }
      arr.push(row);
    }

    if (row?.album && albumArtist) {
      const canon = canonicalAlbum(albumArtist, row.album);
      const albKey = `${fold(albumArtist)}\u001f${fold(canon)}`;
      let arr = byAlbum.get(albKey);
      if (!arr) { arr = []; byAlbum.set(albKey, arr); }
      arr.push(row);
    }
  }

  const seenKeys = new Set<string>();
  const takeIfNew = (row: any): NativeQueueItem | null => {
    const item = toQueueItem(row);
    if (!item) return null;
    const key = trackKey(item.artist, item.title);
    if (seenKeys.has(key)) return null;
    seenKeys.add(key);
    return item;
  };

  // 1) Always lock the Era's signature Top Songs first (in prominence order #1, #2, ...)
  const signatureAll: NativeQueueItem[] = [];
  for (const s of segment.topSongs || []) {
    const hit =
      (s.trackId ? byId.get(String(s.trackId)) : undefined) ||
      byName.get(trackKey(s.artist, s.title));
    if (!hit) continue;
    const item = takeIfNew(hit);
    if (item) signatureAll.push(item);
  }

  // Fit signature tracks first: keep top-ranked tracks from #1 downward within budget
  const lockedSignatures: NativeQueueItem[] = [];
  let lockedSeconds = 0;
  for (const item of signatureAll) {
    const dur = Math.max(0, Math.round(Number(item.duration) || 0));
    if (lockedSignatures.length === 0 || lockedSeconds + dur <= targetSeconds + maxOvershoot) {
      lockedSignatures.push(item);
      lockedSeconds += dur;
    }
  }

  // If signature top songs already satisfy the target duration, play them directly
  const remainingSeconds = targetSeconds - lockedSeconds;
  if (lockedSignatures.length > 0 && remainingSeconds <= 60) {
    return spaceArtists(lockedSignatures);
  }

  // 2) Fill remaining time with the highest-prominence tracks from Top Albums & Top Artists
  const fillerCandidates: NativeQueueItem[] = [];
  const maxFillers = Math.max(8, targetCount - lockedSignatures.length);
  const byProminenceDesc = (a: any, b: any) =>
    trackProminenceScore(b) - trackProminenceScore(a) ||
    (Number(b?.duration ?? b?.duration_s) || 0) - (Number(a?.duration ?? a?.duration_s) || 0);

  // 2a) Top Albums of the Era (in album rank order, top-played tracks first)
  for (const al of segment.topAlbums || []) {
    if (fillerCandidates.length >= maxFillers) break;
    const albKey = `${fold(al.artist)}\u001f${fold(canonicalAlbum(al.artist, al.album))}`;
    const rows = [...(byAlbum.get(albKey) || [])].sort(byProminenceDesc);
    for (const row of rows) {
      if (fillerCandidates.length >= maxFillers) break;
      const item = takeIfNew(row);
      if (item) fillerCandidates.push(item);
    }
  }

  // 2b) Proportional fill from Top Artists (highest-played tracks first)
  if (fillerCandidates.length < maxFillers && (segment.topArtists?.length || 0) > 0) {
    const remainingSlots = maxFillers - fillerCandidates.length;
    const artists = segment.topArtists.slice(0, 12);
    const totalWeight = artists.reduce((sum, a) => sum + Math.max(1, a.durationSeconds || a.plays || 1), 0);

    const artistPools = artists.map(a => {
      const pool = [...(byArtist.get(fold(a.artist)) || [])].sort(byProminenceDesc);
      const weight = Math.max(1, a.durationSeconds || a.plays || 1);
      const quota = Math.max(1, Math.round((weight / totalWeight) * remainingSlots));
      return { pool, quota, taken: 0 };
    });

    for (const entry of artistPools) {
      for (const row of entry.pool) {
        if (fillerCandidates.length >= maxFillers || entry.taken >= entry.quota) break;
        const item = takeIfNew(row);
        if (item) {
          fillerCandidates.push(item);
          entry.taken++;
        }
      }
    }

    let addedAny = true;
    while (fillerCandidates.length < maxFillers && addedAny) {
      addedAny = false;
      for (const entry of artistPools) {
        if (fillerCandidates.length >= maxFillers) break;
        for (const row of entry.pool) {
          const item = takeIfNew(row);
          if (item) {
            fillerCandidates.push(item);
            addedAny = true;
            break;
          }
        }
      }
    }
  }

  const fittedFillers =
    fillerCandidates.length > 0 && remainingSeconds > 0
      ? selectExactFitDuration(
          fillerCandidates,
          remainingSeconds,
          item => Number(item.duration) || 0,
          { pinFirst: false, maxOvershootSeconds: maxOvershoot },
        )
      : [];

  return spaceArtists([...lockedSignatures, ...fittedFillers]);
}

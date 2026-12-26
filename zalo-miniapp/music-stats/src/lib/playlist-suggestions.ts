import type { Playlist, PlaylistSnapshot } from './playlists';
import type { NativeTrackLookup } from './ios-bridge';
import { canonicalAlbum } from './album-groups';

export interface PlaylistSuggestion {
  playlist: Playlist;
  score: number;
  reason: string;
  sameArtistCount: number;
  sameAlbumCount: number;
}

function norm(value: unknown): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * F24 Rule-based baseline: rank 1..3 best candidate playlists for Add to Playlist.
 * - Excludes playlists that already contain all target songs.
 * - Smooths ratios for small playlists and dampens mega-playlists (> 250 tracks).
 * - Only emits suggestions with concrete, verifiable reasons (never guesses genre from title).
 */
export function suggestPlaylistsForSongs(input: {
  playlists: Playlist[];
  snapshot: PlaylistSnapshot | null | undefined;
  songs: NativeTrackLookup[];
  existingIds: Set<string>;
  editRecency?: Record<string, number>;
  nowMs?: number;
  limit?: number;
}): PlaylistSuggestion[] {
  const {
    playlists,
    snapshot,
    songs,
    existingIds,
    editRecency = {},
    nowMs = Date.now(),
    limit = 3,
  } = input;

  if (!playlists.length || !songs.length) return [];

  const targetArtists = new Set<string>();
  const targetAlbums = new Set<string>();
  const displayArtistByKey = new Map<string, string>();

  for (const s of songs) {
    const aRaw = String(s.artist || '').trim();
    const aKey = norm(aRaw);
    if (aKey) {
      targetArtists.add(aKey);
      if (!displayArtistByKey.has(aKey)) displayArtistByKey.set(aKey, aRaw);
    }
    const alRaw = String(s.album || '').trim();
    if (aRaw && alRaw) {
      const canon = canonicalAlbum(aRaw, alRaw);
      const alKey = `${aKey}\u001f${norm(canon)}`;
      targetAlbums.add(alKey);
    }
  }

  if (targetArtists.size === 0) return [];

  const tracksMap = snapshot?.tracks || {};
  const candidates: PlaylistSuggestion[] = [];

  for (const playlist of playlists) {
    if (existingIds.has(playlist.id)) continue;

    const total = playlist.items.length;
    let sameArtistCount = 0;
    let sameAlbumCount = 0;

    for (const itemId of playlist.items) {
      const t = tracksMap[itemId];
      if (!t) continue;
      const tArtistRaw = String(t.albumArtist || t.artist || '').trim();
      const tArtistKey = norm(tArtistRaw);
      if (!tArtistKey || !targetArtists.has(tArtistKey)) continue;

      sameArtistCount++;
      if (t.album) {
        const canon = canonicalAlbum(tArtistRaw, t.album);
        if (targetAlbums.has(`${tArtistKey}\u001f${norm(canon)}`)) {
          sameAlbumCount++;
        }
      }
    }

    // Check if playlist name explicitly targets the artist (e.g. "M_In Flames", "__MONO")
    const cleanedName = norm(playlist.name.replace(/^[A-Z]_|^__/, ''));
    let matchedArtistName = '';
    for (const [aKey, aDisplay] of displayArtistByKey) {
      if (cleanedName === aKey || (aKey.length >= 4 && cleanedName.includes(aKey))) {
        matchedArtistName = aDisplay;
        break;
      }
    }

    if (sameArtistCount === 0 && sameAlbumCount === 0 && !matchedArtistName) {
      continue;
    }

    // Smoothed proportions + log count + mega-playlist dampening
    const megaDampen = total > 250 ? Math.sqrt(250 / total) : 1;
    const artistRatio = sameArtistCount / (total + 8);
    const albumRatio = sameAlbumCount / (total + 6);

    let score =
      (artistRatio * 60 + Math.log1p(sameArtistCount) * 8) * megaDampen +
      (albumRatio * 45 + Math.log1p(sameAlbumCount) * 6) * megaDampen;

    if (matchedArtistName) score += 35;

    const lastEdit = editRecency[playlist.id] || 0;
    if (lastEdit > 0) {
      const ageDays = (nowMs - lastEdit) / 86_400_000;
      if (ageDays <= 7) score += 8;
      else if (ageDays <= 30) score += 4;
    }

    if (score < 12) continue;

    // Build concrete verifiable reason
    let reason = '';
    if (matchedArtistName && sameArtistCount > 0) {
      reason = `Playlist của ${matchedArtistName} · ${sameArtistCount} bài`;
    } else if (matchedArtistName) {
      reason = `Playlist của ${matchedArtistName}`;
    } else if (sameAlbumCount > 0 && sameArtistCount > sameAlbumCount) {
      reason = `Có ${sameAlbumCount} bài cùng album · ${sameArtistCount} bài cùng nghệ sĩ`;
    } else if (sameAlbumCount > 0) {
      reason = `Có ${sameAlbumCount} bài cùng album`;
    } else {
      reason = `Có ${sameArtistCount} bài cùng nghệ sĩ`;
    }

    candidates.push({
      playlist,
      score,
      reason,
      sameArtistCount,
      sameAlbumCount,
    });
  }

  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      b.sameAlbumCount - a.sameAlbumCount ||
      b.sameArtistCount - a.sameArtistCount ||
      a.playlist.name.localeCompare(b.playlist.name, 'vi', { sensitivity: 'base' }),
  );

  return candidates.slice(0, limit);
}

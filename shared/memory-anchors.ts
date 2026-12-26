export const MEMORY_ANCHORS_FORMULA_VERSION = 'f85-memory-anchors-v1';

export type MemoryLinkKind =
  | 'track'
  | 'artist'
  | 'album'
  | 'playlist'
  | 'era'
  | 'session'
  | 'story'
  | 'book'
  | 'place'
  | 'trip';

export const MEMORY_LINK_KIND_LABELS: Record<MemoryLinkKind, string> = {
  book: 'Sách',
  place: 'Địa điểm',
  trip: 'Chuyến đi',
  track: 'Bài hát',
  album: 'Album',
  artist: 'Nghệ sĩ',
  playlist: 'Playlist',
  era: 'Kỷ nguyên',
  session: 'Phiên nghe',
  story: 'Câu chuyện',
};

export interface MemoryAnchorLink {
  kind: MemoryLinkKind;
  targetId?: string;
  labelSnapshot: string;
}

export interface MemoryQueueSnapshotItem {
  order: number;
  trackId?: string | null;
  playId?: string | number | null;
  persistentId?: string;
  titleSnapshot: string;
  artistSnapshot?: string;
  albumSnapshot?: string;
}

export interface MemoryConflictCopy {
  title: string;
  body: string;
  updatedAt: string;
}

export interface MemoryAnchor {
  id: string;
  title: string;
  body: string;
  startDay: string; // YYYY-MM-DD (VN)
  endDay: string; // YYYY-MM-DD (VN), >= startDay
  links: MemoryAnchorLink[];
  queueSnapshot?: MemoryQueueSnapshotItem[];
  revision: number;
  updatedAt: string;
  deletedAt: string | null;
  conflictCopies?: MemoryConflictCopy[];
}

export interface MemoryAnchorsState {
  version: number;
  byId: Record<string, MemoryAnchor>;
}

export function normalizeMemoryAnchor(raw: Partial<MemoryAnchor> & { id: string }): MemoryAnchor | null {
  const title = String(raw.title || '').trim();
  const body = String(raw.body || '').trim();
  if (!raw.id || (!title && !body)) return null;

  const startDay = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.startDay || ''))
    ? String(raw.startDay)
    : new Date().toISOString().slice(0, 10);
  const rawEnd = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.endDay || '')) ? String(raw.endDay) : startDay;
  const endDay = rawEnd >= startDay ? rawEnd : startDay;

  const links: MemoryAnchorLink[] = Array.isArray(raw.links)
    ? raw.links
        .filter(l => l && typeof l.labelSnapshot === 'string' && l.labelSnapshot.trim())
        .map(l => ({
          kind: l.kind in MEMORY_LINK_KIND_LABELS ? l.kind : 'place',
          ...(l.targetId ? { targetId: String(l.targetId) } : {}),
          labelSnapshot: l.labelSnapshot.trim(),
        }))
    : [];

  const queueSnapshot: MemoryQueueSnapshotItem[] | undefined = Array.isArray(raw.queueSnapshot) && raw.queueSnapshot.length
    ? raw.queueSnapshot.map((q, idx) => ({
        order: Number.isFinite(Number(q.order)) ? Number(q.order) : idx,
        trackId: q.trackId ?? null,
        playId: q.playId ?? null,
        ...(q.persistentId ? { persistentId: String(q.persistentId) } : {}),
        titleSnapshot: String(q.titleSnapshot || ''),
        ...(q.artistSnapshot ? { artistSnapshot: String(q.artistSnapshot) } : {}),
        ...(q.albumSnapshot ? { albumSnapshot: String(q.albumSnapshot) } : {}),
      }))
    : undefined;

  return {
    id: String(raw.id),
    title,
    body,
    startDay,
    endDay,
    links,
    ...(queueSnapshot ? { queueSnapshot } : {}),
    revision: Math.max(1, Number(raw.revision || 1)),
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
    deletedAt: typeof raw.deletedAt === 'string' && raw.deletedAt ? raw.deletedAt : null,
    ...(Array.isArray(raw.conflictCopies) && raw.conflictCopies.length
      ? { conflictCopies: raw.conflictCopies }
      : {}),
  };
}

/**
 * Merges local and remote MemoryAnchorsState.
 * - Preserves BOTH versions via `conflictCopies` when two offline devices edit different content at the same revision.
 * - Idempotent on retries (identical content or same updatedAt produces no duplicate or conflict).
 */
export function mergeMemoryAnchorsState(
  local: MemoryAnchorsState,
  remote: MemoryAnchorsState,
): MemoryAnchorsState {
  const merged: Record<string, MemoryAnchor> = {};
  const ids = new Set([
    ...Object.keys(local?.byId || {}),
    ...Object.keys(remote?.byId || {}),
  ]);

  for (const id of ids) {
    const l = local?.byId?.[id];
    const r = remote?.byId?.[id];
    if (l && !r) {
      merged[id] = l;
      continue;
    }
    if (!l && r) {
      merged[id] = r;
      continue;
    }
    if (!l || !r) continue;

    // Exact same content / timestamp -> idempotent retry
    if (l.title === r.title && l.body === r.body && l.deletedAt === r.deletedAt && l.updatedAt === r.updatedAt) {
      merged[id] = l.revision >= r.revision ? l : r;
      continue;
    }

    // Concurrent offline edits with same revision and divergent text -> keep winner + preserve loser in conflictCopies
    if (
      l.revision === r.revision &&
      !l.deletedAt &&
      !r.deletedAt &&
      (l.title !== r.title || l.body !== r.body)
    ) {
      const [winner, loser] = l.updatedAt >= r.updatedAt ? [l, r] : [r, l];
      const existingCopies = [...(winner.conflictCopies || []), ...(loser.conflictCopies || [])];
      const alreadyStored = existingCopies.some(
        c => c.title === loser.title && c.body === loser.body,
      );
      const nextCopies = alreadyStored
        ? existingCopies
        : [...existingCopies, { title: loser.title, body: loser.body, updatedAt: loser.updatedAt }];
      merged[id] = {
        ...winner,
        revision: winner.revision + 1,
        conflictCopies: nextCopies,
      };
      continue;
    }

    // Higher revision wins, tie-break by updatedAt
    if (l.revision !== r.revision) {
      merged[id] = l.revision > r.revision ? l : r;
    } else {
      merged[id] = l.updatedAt >= r.updatedAt ? l : r;
    }
  }

  return { version: 1, byId: merged };
}

export function filterMemoryAnchors(
  anchors: MemoryAnchor[],
  filter: { query?: string; year?: string; linkKind?: MemoryLinkKind | 'all'; includeDeleted?: boolean } = {},
): MemoryAnchor[] {
  const q = (filter.query || '').trim().toLocaleLowerCase();
  const year = (filter.year || '').trim();
  const linkKind = filter.linkKind || 'all';

  return anchors
    .filter(a => {
      if (!filter.includeDeleted && a.deletedAt) return false;
      if (year && !a.startDay.startsWith(year) && !a.endDay.startsWith(year)) return false;
      if (linkKind !== 'all' && !a.links.some(l => l.kind === linkKind)) return false;
      if (q) {
        const linkText = a.links.map(l => l.labelSnapshot).join(' ');
        const hay = `${a.title} ${a.body} ${linkText} ${a.startDay} ${a.endDay}`.toLocaleLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.endDay.localeCompare(a.endDay) || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

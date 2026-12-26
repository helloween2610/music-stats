export const EMOTIONAL_TAGS_FORMULA_VERSION = 'f58-mood-tags-v2';

export type EmotionalTagKey =
  | 'mood_01'
  | 'mood_02'
  | 'mood_03'
  | 'mood_04'
  | 'mood_05'
  | 'mood_06'
  | 'mood_07'
  | 'mood_08'
  | 'mood_09';

export interface EmotionalTagMeta {
  key: EmotionalTagKey;
  code: string;
  label: string;
  color: string;
}

export const EMOTIONAL_TAGS: readonly EmotionalTagMeta[] = [
  { key: 'mood_01', code: '01', label: '01 Creative', color: '#c4b5fd' },
  { key: 'mood_02', code: '02', label: '02 Pain', color: '#f29bc5' },
  { key: 'mood_03', code: '03', label: '03 Scream', color: '#fca5a5' },
  { key: 'mood_04', code: '04', label: '04 Sad', color: '#93c5fd' },
  { key: 'mood_05', code: '05', label: '05 Silent', color: '#94a3b8' },
  { key: 'mood_06', code: '06', label: '06 Peace', color: '#6ee7a8' },
  { key: 'mood_07', code: '07', label: '07 Happy', color: '#f2df9b' },
  { key: 'mood_08', code: '08', label: '08 High', color: '#f5b841' },
  { key: 'mood_09', code: '09', label: '09 Light', color: '#7dd3fc' },
] as const;

export const EMOTIONAL_TAG_BY_KEY: Record<EmotionalTagKey, EmotionalTagMeta> = Object.fromEntries(
  EMOTIONAL_TAGS.map(t => [t.key, t]),
) as Record<EmotionalTagKey, EmotionalTagMeta>;

export const VALID_EMOTIONAL_TAG_KEYS = new Set<string>(EMOTIONAL_TAGS.map(t => t.key));

export interface TrackEmotionRecord {
  trackId: string;
  tags: EmotionalTagKey[];
  updatedAt: string; // ISO timestamp
}

export interface EmotionalTagsState {
  version: number;
  byTrackId: Record<string, TrackEmotionRecord>;
}

export function normalizeTagList(tags: unknown): EmotionalTagKey[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<EmotionalTagKey>();
  const out: EmotionalTagKey[] = [];
  for (const raw of tags) {
    const k = String(raw) as EmotionalTagKey;
    if (VALID_EMOTIONAL_TAG_KEYS.has(k) && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

/**
 * Merges two EmotionalTagsState maps deterministically using per-track `updatedAt` (last-write-wins).
 */
export function mergeEmotionalTagsState(
  local: EmotionalTagsState,
  remote: EmotionalTagsState,
): EmotionalTagsState {
  const merged: Record<string, TrackEmotionRecord> = {};
  const keys = new Set([
    ...Object.keys(local?.byTrackId || {}),
    ...Object.keys(remote?.byTrackId || {}),
  ]);
  for (const tid of keys) {
    const l = local?.byTrackId?.[tid];
    const r = remote?.byTrackId?.[tid];
    if (l && r) {
      merged[tid] = (l.updatedAt || '') >= (r.updatedAt || '') ? l : r;
    } else if (l) {
      merged[tid] = l;
    } else if (r) {
      merged[tid] = r;
    }
  }
  return { version: 1, byTrackId: merged };
}

export interface EmotionalFilterableTrack {
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  tags: EmotionalTagKey[];
}

export function filterTracksByEmotions<T extends EmotionalFilterableTrack>(
  tracks: T[],
  selectedTags: EmotionalTagKey[],
  matchMode: 'any' | 'all',
  query = '',
): T[] {
  const q = query.trim().toLocaleLowerCase();
  return tracks.filter(t => {
    if (!t.tags.length) return false;
    if (selectedTags.length > 0) {
      const set = new Set(t.tags);
      if (matchMode === 'all') {
        if (!selectedTags.every(k => set.has(k))) return false;
      } else {
        if (!selectedTags.some(k => set.has(k))) return false;
      }
    }
    if (q) {
      const hay = `${t.title} ${t.artist} ${t.album || ''}`.toLocaleLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

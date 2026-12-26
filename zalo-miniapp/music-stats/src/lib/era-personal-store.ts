import type { EraSegment } from './musical-eras';

// ---------------------------------------------------------------------------
// F43 · Era Memories — Ký ức cá nhân
// ---------------------------------------------------------------------------

export interface EraMemoryAnchor {
  sourceKind: 'auto' | 'legacy' | 'reconstructed';
  leadArtistKey: string;
  startDate: string;
  endDate: string;
  segmentIdAtSave: string;
}

export interface EraPinnedAlbum {
  artist: string;
  album: string;
}

export interface EraPinnedSong {
  trackId?: string;
  artist: string;
  title: string;
}

export interface EraMemoryRecord {
  memoryId: string;
  eraKey: string;
  anchor: EraMemoryAnchor;
  title: string;
  body: string;
  eventLabel: string;
  place: string;
  pinnedAlbums: EraPinnedAlbum[];
  pinnedSongs: EraPinnedSong[];
  mediaRef?: { url: string; localOnly: boolean };
  revision: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface EraMemoryStoreState {
  memories: EraMemoryRecord[];
  conflicts: Array<{ memoryId: string; local: EraMemoryRecord; incoming: EraMemoryRecord }>;
}

const MEMORIES_STORAGE_KEY = 'music_stats_era_memories_v1';

function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function readEraMemoriesState(): EraMemoryStoreState {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(MEMORIES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.memories)) {
          return {
            memories: parsed.memories,
            conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
          };
        }
      }
    }
  } catch {}
  return { memories: [], conflicts: [] };
}

function writeEraMemoriesState(state: EraMemoryStoreState): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MEMORIES_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {}
}

export function upsertEraMemory(
  state: EraMemoryStoreState,
  input: Omit<EraMemoryRecord, 'memoryId' | 'revision' | 'updatedAt'> & { memoryId?: string; expectedRevision?: number },
): EraMemoryStoreState {
  const now = Date.now();
  const idx = input.memoryId
    ? state.memories.findIndex(m => m.memoryId === input.memoryId)
    : -1;

  if (idx >= 0) {
    const existing = state.memories[idx];
    const nextRec: EraMemoryRecord = {
      ...existing,
      eraKey: input.eraKey,
      anchor: input.anchor,
      title: input.title.trim().slice(0, 80),
      body: input.body,
      eventLabel: input.eventLabel.trim().slice(0, 60),
      place: input.place.trim().slice(0, 60),
      pinnedAlbums: input.pinnedAlbums,
      pinnedSongs: input.pinnedSongs,
      mediaRef: input.mediaRef,
      revision: existing.revision + 1,
      updatedAt: now,
      deletedAt: undefined,
    };

    // Preserve both versions on concurrent revision conflict
    if (input.expectedRevision !== undefined && input.expectedRevision !== existing.revision) {
      const nextState: EraMemoryStoreState = {
        memories: state.memories,
        conflicts: [
          ...state.conflicts.filter(c => c.memoryId !== existing.memoryId),
          { memoryId: existing.memoryId, local: existing, incoming: nextRec },
        ],
      };
      writeEraMemoriesState(nextState);
      return nextState;
    }

    const memories = [...state.memories];
    memories[idx] = nextRec;
    const nextState = { ...state, memories };
    writeEraMemoriesState(nextState);
    return nextState;
  }

  const created: EraMemoryRecord = {
    memoryId: input.memoryId || genId('mem'),
    eraKey: input.eraKey,
    anchor: input.anchor,
    title: input.title.trim().slice(0, 80),
    body: input.body,
    eventLabel: input.eventLabel.trim().slice(0, 60),
    place: input.place.trim().slice(0, 60),
    pinnedAlbums: input.pinnedAlbums,
    pinnedSongs: input.pinnedSongs,
    mediaRef: input.mediaRef,
    revision: 1,
    updatedAt: now,
  };
  const nextState = { ...state, memories: [...state.memories, created] };
  writeEraMemoriesState(nextState);
  return nextState;
}

export function softDeleteEraMemory(state: EraMemoryStoreState, memoryId: string): EraMemoryStoreState {
  const now = Date.now();
  const memories = state.memories.map(m =>
    m.memoryId === memoryId ? { ...m, deletedAt: now, revision: m.revision + 1, updatedAt: now } : m,
  );
  const nextState = { ...state, memories };
  writeEraMemoriesState(nextState);
  return nextState;
}

export function restoreEraMemory(state: EraMemoryStoreState, memoryId: string): EraMemoryStoreState {
  const now = Date.now();
  const memories = state.memories.map(m =>
    m.memoryId === memoryId ? { ...m, deletedAt: undefined, revision: m.revision + 1, updatedAt: now } : m,
  );
  const nextState = { ...state, memories };
  writeEraMemoriesState(nextState);
  return nextState;
}

export function relinkEraMemory(
  state: EraMemoryStoreState,
  memoryId: string,
  newEraKey: string,
  newAnchor: EraMemoryAnchor,
): EraMemoryStoreState {
  const now = Date.now();
  const memories = state.memories.map(m =>
    m.memoryId === memoryId
      ? { ...m, eraKey: newEraKey, anchor: newAnchor, revision: m.revision + 1, updatedAt: now }
      : m,
  );
  const nextState = { ...state, memories };
  writeEraMemoriesState(nextState);
  return nextState;
}

function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  return aStart <= bEnd && bStart <= aEnd;
}

export interface ResolvedMemories {
  byEraId: Map<string, EraMemoryRecord[]>;
  orphaned: Array<{
    memory: EraMemoryRecord;
    suggestedEras: Array<{ id: string; label: string; eraKey: string; anchor: EraMemoryAnchor }>;
  }>;
}

/**
 * Resolves active memories to current segments without ever linking by #N.
 * Orphaned memories (e.g. after an Era split) are preserved for explicit user relinking.
 */
export function resolveEraMemories(
  memories: readonly EraMemoryRecord[],
  segments: readonly EraSegment[],
  legacyItems: readonly LegacyEraRecord[] = [],
): ResolvedMemories {
  const byEraId = new Map<string, EraMemoryRecord[]>();
  const orphaned: ResolvedMemories['orphaned'] = [];
  const active = memories.filter(m => !m.deletedAt);

  const eraTargets = [
    ...segments
      .filter(s => s.kind === 'era')
      .map(s => ({
        id: s.id,
        eraKey: s.boundaryKey,
        leadKey: (s.topArtists[0]?.artist || '').trim().toLowerCase(),
        start: s.startDate || `${s.startMonth}-01`,
        end: s.endDate || `${s.endMonth}-28`,
        label: s.defaultLabel,
        sourceKind: 'auto' as const,
      })),
    ...legacyItems
      .filter(l => !l.deletedAt && !l.hidden)
      .map(l => ({
        id: l.legacyId,
        eraKey: l.legacyId,
        leadKey: (l.headliner || l.artists[0] || '').trim().toLowerCase(),
        start: normalizeDateStart(l.startValue),
        end: normalizeDateEnd(l.endValue),
        label: `${l.headliner || l.artists[0] || 'Legacy'} · ${formatLegacyPeriod(l)}`,
        sourceKind: (l.sourceKind === 'reconstructed' ? 'reconstructed' : 'legacy') as 'legacy' | 'reconstructed',
      })),
  ];

  for (const mem of active) {
    // 1) Exact stable key or saved segment ID match
    const exact = eraTargets.find(t => t.eraKey === mem.eraKey || t.id === mem.eraKey || t.id === mem.anchor.segmentIdAtSave);
    if (exact) {
      let arr = byEraId.get(exact.id);
      if (!arr) { arr = []; byEraId.set(exact.id, arr); }
      arr.push(mem);
      continue;
    }

    // 2) Unique anchor match (same leadArtistKey + overlapping original date span)
    const anchorMatches = eraTargets.filter(
      t =>
        t.leadKey &&
        t.leadKey === mem.anchor.leadArtistKey &&
        rangesOverlap(t.start, t.end, mem.anchor.startDate, mem.anchor.endDate),
    );
    if (anchorMatches.length === 1) {
      const hit = anchorMatches[0];
      let arr = byEraId.get(hit.id);
      if (!arr) { arr = []; byEraId.set(hit.id, arr); }
      arr.push(mem);
      continue;
    }

    // 3) Ambiguous or unlinked -> preserve in orphaned with overlapping suggestions
    const suggestions = eraTargets
      .filter(t => rangesOverlap(t.start, t.end, mem.anchor.startDate, mem.anchor.endDate))
      .map(t => ({
        id: t.id,
        label: t.label,
        eraKey: t.eraKey,
        anchor: {
          sourceKind: t.sourceKind,
          leadArtistKey: t.leadKey,
          startDate: t.start,
          endDate: t.end,
          segmentIdAtSave: t.id,
        },
      }));
    orphaned.push({ memory: mem, suggestedEras: suggestions });
  }

  return { byEraId, orphaned };
}

// ---------------------------------------------------------------------------
// F44 · Era Legacy Editor — Biên tập lịch sử cá nhân
// ---------------------------------------------------------------------------

export type DatePrecision = 'year' | 'month' | 'day';
export type EraSourceKind = 'recorded' | 'reconstructed' | 'personal_memory';

export interface LegacyEraRecord {
  legacyId: string;
  parentId?: string;
  baseKey?: string;
  slot: 'early' | 'mid' | 'tracked';
  displayNumberLabel: string; // e.g. "#1", "#1a", "#2", "#6", or "" for custom independent
  startValue: string; // "2000" | "2020-03" | "2024-03-01"
  startPrecision: DatePrecision;
  endValue: string;
  endPrecision: DatePrecision;
  sourceKind: EraSourceKind;
  headliner?: string;
  coHeadliner?: string;
  artists: string[];
  albums: EraPinnedAlbum[];
  orderedSongs: EraPinnedSong[];
  spanLabel?: string;
  plays?: number; // read-only reconstructed stats (never recomputed when dates change)
  hoursLabel?: string;
  displayOrder: number;
  hidden?: boolean;
  revision: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface LegacyEditorStoreState {
  overrides: LegacyEraRecord[];
  history: Array<{ savedAt: number; overrides: LegacyEraRecord[] }>;
}

const LEGACY_STORAGE_KEY = 'music_stats_era_legacy_v1';

export function defaultLegacyEras(hasPre2024Data = true): LegacyEraRecord[] {
  return [
    {
      legacyId: 'era-legacy-roots-2005-2010',
      baseKey: 'era-legacy-roots-2005-2010',
      slot: 'early',
      displayNumberLabel: '#1',
      startValue: '2000',
      startPrecision: 'year',
      endValue: '2010',
      endPrecision: 'year',
      sourceKind: 'personal_memory',
      artists: [
        'Stratovarius',
        'Helloween',
        'Rhapsody',
        'Kamelot',
        'Skid Row',
        "Guns N' Roses",
        'Savatage',
        'Sentenced',
        'TCS',
      ],
      albums: [],
      orderedSongs: [],
      displayOrder: 10,
      revision: 0,
      updatedAt: 0,
    },
    {
      legacyId: 'era-legacy-genesis-2010-2020',
      baseKey: 'era-legacy-genesis-2010-2020',
      slot: 'early',
      displayNumberLabel: '#2',
      startValue: '2010',
      startPrecision: 'year',
      endValue: '2020',
      endPrecision: 'year',
      sourceKind: 'personal_memory',
      artists: [
        'Led Zeppelin',
        'Pink Floyd',
        'Queen',
        'Buc Tuong',
        'Ozzy Osbourne',
        'Estatic Fear',
        'Haggard',
        'Ensiferum',
        'Wintersun',
      ],
      albums: [],
      orderedSongs: [],
      displayOrder: 20,
      revision: 0,
      updatedAt: 0,
    },
    {
      legacyId: 'era-legacy-origin-2020',
      baseKey: 'era-legacy-origin-2020',
      slot: 'mid',
      displayNumberLabel: '#3',
      startValue: '2020',
      startPrecision: 'year',
      endValue: '2023',
      endPrecision: 'year',
      sourceKind: 'personal_memory',
      artists: ['Sopor Aeternus', 'Metallica', 'Helloween', 'Buckethead', 'Scorpions', 'A.A.WILLIAMS'],
      albums: [],
      orderedSongs: [],
      displayOrder: 30,
      revision: 0,
      updatedAt: 0,
    },
    {
      legacyId: 'era-legacy-mono-2021-2024',
      baseKey: 'era-legacy-mono-2021-2024',
      slot: 'mid',
      displayNumberLabel: '#4',
      startValue: '2020',
      startPrecision: 'year',
      endValue: hasPre2024Data ? '2024-03' : '2024-12',
      endPrecision: 'month',
      sourceKind: 'reconstructed',
      headliner: 'MONO',
      artists: ['MONO'],
      albums: [],
      orderedSongs: [],
      spanLabel: hasPre2024Data ? '4 năm' : '5 năm',
      plays: hasPre2024Data ? 1358 : 1761,
      hoursLabel: hasPre2024Data ? '7d 23h' : '10d 10h',
      displayOrder: 40,
      revision: 0,
      updatedAt: 0,
    },
    {
      legacyId: 'era-legacy-postrock-2022-2024',
      baseKey: 'era-legacy-postrock-2022-2024',
      slot: 'mid',
      displayNumberLabel: '#5',
      startValue: '2020',
      startPrecision: 'year',
      endValue: hasPre2024Data ? '2024-03' : '2024-12',
      endPrecision: 'month',
      sourceKind: 'reconstructed',
      headliner: 'No Clear Mind',
      coHeadliner: 'I Am No Hero',
      artists: ['No Clear Mind', 'I Am No Hero'],
      albums: [],
      orderedSongs: [],
      spanLabel: hasPre2024Data ? '4 năm' : '5 năm',
      plays: hasPre2024Data ? 2110 : 2299,
      hoursLabel: hasPre2024Data ? '7d 23h' : '8d 17h',
      displayOrder: 50,
      revision: 0,
      updatedAt: 0,
    },
    {
      legacyId: 'era-tyr-2024',
      baseKey: 'era-tyr-2024',
      slot: 'tracked',
      displayNumberLabel: '#6',
      startValue: '2024-03',
      startPrecision: 'month',
      endValue: '2024-05-13',
      endPrecision: 'day',
      sourceKind: 'reconstructed',
      headliner: 'Týr',
      artists: ['Týr'],
      albums: [],
      orderedSongs: [],
      spanLabel: '~2 tháng',
      plays: 631,
      hoursLabel: '2d 14h',
      displayOrder: 60,
      revision: 0,
      updatedAt: 0,
    },
  ];
}

export function normalizeDateStart(val: string): string {
  const s = val.trim();
  if (/^\d{4}$/.test(s)) return `${s}-01-01`;
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`;
  return s;
}

export function normalizeDateEnd(val: string): string {
  const s = val.trim();
  if (/^\d{4}$/.test(s)) return `${s}-12-31`;
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-28`;
  return s;
}

export function formatPrecisionValue(val: string, precision: DatePrecision): string {
  const s = val.trim();
  if (precision === 'year' || /^\d{4}$/.test(s)) return s.slice(0, 4);
  if (precision === 'month' || /^\d{4}-\d{2}$/.test(s)) {
    const [y, m] = s.split('-');
    return `${m}/${y.slice(-2)}`;
  }
  const [y, m, d] = s.split('-');
  if (y && m && d) return `${Number(d)}/${Number(m)}/${y.slice(-2)}`;
  return s;
}

export function formatLegacyPeriod(rec: Pick<LegacyEraRecord, 'startValue' | 'startPrecision' | 'endValue' | 'endPrecision'>): string {
  const a = formatPrecisionValue(rec.startValue, rec.startPrecision);
  const b = formatPrecisionValue(rec.endValue, rec.endPrecision);
  return a === b ? a : `${a}–${b}`;
}

export function validateLegacyRecord(rec: Pick<LegacyEraRecord, 'startValue' | 'endValue' | 'artists' | 'headliner'>): string | null {
  const s = normalizeDateStart(rec.startValue);
  const e = normalizeDateEnd(rec.endValue);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) {
    return 'Định dạng thời gian không hợp lệ (dùng YYYY, YYYY-MM hoặc YYYY-MM-DD).';
  }
  if (e < s) {
    return 'Thời điểm kết thúc không thể đứng trước thời điểm bắt đầu.';
  }
  if (!rec.headliner?.trim() && (!rec.artists || rec.artists.length === 0)) {
    return 'Cần ít nhất một nghệ sĩ hoặc Headliner.';
  }
  return null;
}

export function readLegacyEditorState(): LegacyEditorStoreState {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.overrides)) {
          return {
            overrides: parsed.overrides,
            history: Array.isArray(parsed.history) ? parsed.history : [],
          };
        }
      }
    }
  } catch {}
  return { overrides: [], history: [] };
}

function writeLegacyEditorState(state: LegacyEditorStoreState): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {}
}

/**
 * Resolves effective Legacy Eras by overlaying user customizations onto defaults #1–#6.
 * Never mutates reconstructed play counts or automatic #7+ offsets.
 */
export function resolveEffectiveLegacyEras(
  state: LegacyEditorStoreState,
  hasPre2024Data = true,
): LegacyEraRecord[] {
  const defaults = defaultLegacyEras(hasPre2024Data);
  const overrideById = new Map<string, LegacyEraRecord>();
  for (const ov of state.overrides) {
    overrideById.set(ov.legacyId, ov);
  }

  const out: LegacyEraRecord[] = [];
  for (const def of defaults) {
    const ov = overrideById.get(def.legacyId);
    if (ov) {
      // Preserve read-only reconstructed metrics when dates/metadata are edited
      out.push({
        ...ov,
        plays: def.plays ?? ov.plays,
        hoursLabel: def.hoursLabel ?? ov.hoursLabel,
      });
      overrideById.delete(def.legacyId);
    } else {
      out.push(def);
    }
  }

  // Append split children & user-added independent eras
  for (const extra of overrideById.values()) {
    if (!extra.deletedAt) out.push(extra);
  }

  return out
    .filter(r => !r.deletedAt && !r.hidden)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.legacyId.localeCompare(b.legacyId));
}

export function saveLegacyOverride(
  state: LegacyEditorStoreState,
  record: LegacyEraRecord,
): LegacyEditorStoreState {
  const snapshot = { savedAt: Date.now(), overrides: state.overrides };
  const history = [snapshot, ...state.history].slice(0, 15);
  const idx = state.overrides.findIndex(o => o.legacyId === record.legacyId);
  const nextRec: LegacyEraRecord = {
    ...record,
    revision: (record.revision || 0) + 1,
    updatedAt: Date.now(),
  };
  const overrides = idx >= 0
    ? state.overrides.map((o, i) => (i === idx ? nextRec : o))
    : [...state.overrides, nextRec];
  const nextState = { overrides, history };
  writeLegacyEditorState(nextState);
  return nextState;
}

export function splitLegacyEra(
  state: LegacyEditorStoreState,
  parent: LegacyEraRecord,
  splitPoint: string,
  splitPrecision: DatePrecision,
  firstHalfArtists: string[],
  secondHalfArtists: string[],
): LegacyEditorStoreState {
  const snapshot = { savedAt: Date.now(), overrides: state.overrides };
  const history = [snapshot, ...state.history].slice(0, 15);
  const now = Date.now();
  const baseLabel = parent.displayNumberLabel || '';

  // Hide parent without deleting, and emit #1a & #1b under parentId
  const hiddenParent: LegacyEraRecord = {
    ...parent,
    hidden: true,
    revision: parent.revision + 1,
    updatedAt: now,
  };
  const childA: LegacyEraRecord = {
    ...parent,
    legacyId: `${parent.legacyId}_a_${now.toString(36)}`,
    parentId: parent.legacyId,
    baseKey: undefined,
    displayNumberLabel: baseLabel ? `${baseLabel}a` : '',
    endValue: splitPoint,
    endPrecision: splitPrecision,
    artists: firstHalfArtists,
    plays: undefined, // Never proportionally split reconstructed counts!
    hoursLabel: undefined,
    sourceKind: 'personal_memory',
    displayOrder: parent.displayOrder + 1,
    hidden: false,
    revision: 1,
    updatedAt: now,
  };
  const childB: LegacyEraRecord = {
    ...parent,
    legacyId: `${parent.legacyId}_b_${now.toString(36)}`,
    parentId: parent.legacyId,
    baseKey: undefined,
    displayNumberLabel: baseLabel ? `${baseLabel}b` : '',
    startValue: splitPoint,
    startPrecision: splitPrecision,
    artists: secondHalfArtists,
    plays: undefined,
    hoursLabel: undefined,
    sourceKind: 'personal_memory',
    displayOrder: parent.displayOrder + 2,
    hidden: false,
    revision: 1,
    updatedAt: now,
  };

  const withoutParent = state.overrides.filter(o => o.legacyId !== parent.legacyId);
  const nextState = {
    overrides: [...withoutParent, hiddenParent, childA, childB],
    history,
  };
  writeLegacyEditorState(nextState);
  return nextState;
}

export function undoLegacyEditor(state: LegacyEditorStoreState): LegacyEditorStoreState {
  if (!state.history.length) return state;
  const [latest, ...rest] = state.history;
  const nextState = { overrides: latest.overrides, history: rest };
  writeLegacyEditorState(nextState);
  return nextState;
}

export function restoreLegacyDefaults(state: LegacyEditorStoreState): LegacyEditorStoreState {
  const snapshot = { savedAt: Date.now(), overrides: state.overrides };
  const nextState = {
    overrides: [],
    history: [snapshot, ...state.history].slice(0, 15),
  };
  writeLegacyEditorState(nextState);
  return nextState;
}

import { computeEraSignatureSongs } from './era-songs';
import {
  formatLegacyPeriod,
  normalizeDateEnd,
  normalizeDateStart,
  type LegacyEraRecord,
} from './era-personal-store';
import { isDislikedSong } from './song-visibility';
import type { NativeQueueItem } from './ios-bridge';
import type { EraSegment, EraWeekInput, MusicalErasResult } from './musical-eras';

export type JourneySourceLabel = 'Chọn tay' | 'Top 3 nghệ sĩ' | 'Bài đại diện' | 'Top Song Era' | 'Thay tay';

export interface JourneyCandidate {
  canonicalKey: string;
  trackId?: string;
  title: string;
  artist: string;
  sourceLabel: JourneySourceLabel;
  isManual: boolean;
  playable: boolean;
  unplayableReason?: string;
  queueItem?: NativeQueueItem;
  durationSeconds: number;
}

export interface JourneyEraPlan {
  eraId: string;
  eraLabel: string;
  periodLabel: string;
  kind: 'legacy' | 'auto';
  startDate: string;
  endDate: string;
  displayOrder: number;
  isOngoing: boolean;
  candidates: JourneyCandidate[];
  selected: JourneyCandidate[];
  skippedReason?: string;
}

export type JourneyBucket = '2000_2020' | '2020_0324' | '0324_now';

export interface JourneyOptions {
  fromYear?: number;
  toYear?: number;
  /** Multi-select timeline buckets (e.g. ['2020_0324', '0324_now']) */
  buckets?: JourneyBucket[];
  songsPerEra: 1 | 2 | 3;
  includeOngoing: boolean;
  /** Optional manual song overrides per eraId (array of canonicalKeys in chosen order) */
  manualOverrides?: Record<string, string[]>;
  /** Seed for picking 1 of Top 3 tracks per artist in manual/legacy Eras & final shuffle */
  legacyPickSeed?: number;
  /** Optional max total duration in minutes after shuffle (default 60 = 1h). */
  maxMinutes?: number;
}

export interface JourneyPreviewResult {
  groups: JourneyEraPlan[];
  /** Full unshuffled pool across all displayed groups (100% visible in preview). */
  orderedQueue: NativeQueueItem[];
  playableEraCount: number;
  totalEraCount: number;
  totalSongs: number;
  totalDurationSeconds: number;
  missingDurationCount: number;
  summaryLabel: string;
}

/**
 * Shuffles the full Journey pool randomly and trims to at most `maxMinutes` (default 60 = 1h)
 * at playback time so the preview shows every Era's full roster without spoiling the random cut.
 */
export function buildShuffledJourneyPlaybackQueue(
  pool: readonly NativeQueueItem[],
  maxMinutes = 60,
  seed = Date.now(),
): NativeQueueItem[] {
  if (!pool.length) return [];
  const shuffled = seededShuffle(pool, seed);
  const maxSeconds = Math.round(maxMinutes * 60);
  const out: NativeQueueItem[] = [];
  let used = 0;
  for (const item of shuffled) {
    const dur = Number(item.duration) || 0;
    if (out.length > 0 && dur > 0 && used + dur > maxSeconds) continue;
    out.push(item);
    if (dur > 0) used += dur;
  }
  return out;
}

function norm(v: unknown): string {
  return String(v ?? '').normalize('NFC').trim();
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

function formatTotalDurationVi(sec: number): string {
  if (!(sec > 0)) return '0 phút';
  const totalMins = Math.round(sec / 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h > 0) return m > 0 ? `${h} giờ ${m} phút` : `${h} giờ`;
  return `${Math.max(1, m)} phút`;
}

function intersectsYears(startDate: string, endDate: string, fromYear?: number, toYear?: number): boolean {
  const sy = Number(startDate.slice(0, 4));
  const ey = Number(endDate.slice(0, 4));
  if (!Number.isFinite(sy) || !Number.isFinite(ey)) return true;
  if (fromYear !== undefined) {
    if (ey < fromYear) return false;
    // Exclude previous decade span ending at the boundary year (e.g. 2010–2020 when filtering 2020–Nay)
    if (sy < fromYear && ey === fromYear) return false;
  }
  if (toYear !== undefined) {
    if (sy > toYear) return false;
    // Exclude next decade span starting at the boundary year (e.g. 2020–2023 when filtering 2010–20)
    if (sy === toYear && ey > toYear) return false;
  }
  return true;
}

const EXCLUDED_JOURNEY_ARTISTS = new Set([
  'tcs',
  'buc tuong',
  'bức tường',
]);

function isExcludedJourneyArtist(name?: string): boolean {
  return EXCLUDED_JOURNEY_ARTISTS.has(norm(name).toLowerCase());
}

function bucketOfStartDate(startDate: string): JourneyBucket {
  if (startDate < '2020-01-01') return '2000_2020';
  if (startDate < '2024-03-01') return '2020_0324';
  return '0324_now';
}

function matchesRange(
  startDate: string,
  endDate: string,
  opts: Pick<JourneyOptions, 'fromYear' | 'toYear' | 'buckets'>,
): boolean {
  if (opts.buckets && opts.buckets.length > 0) {
    return opts.buckets.includes(bucketOfStartDate(startDate));
  }
  return intersectsYears(startDate, endDate, opts.fromYear, opts.toYear);
}
function seededRng(seed: number): () => number {
  let s = (seed || 1) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const rng = seededRng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Pure round-robin deduplicating allocator for F47 Musical Journey.
 * Priority when competing for the same track:
 *   1) Manual selection (F44 or preview override)
 *   2) Era with fewer remaining playable candidates
 *   3) Chronological timeline order
 */
export function allocateJourneyTracks(
  eraCandidates: Array<{ eraId: string; candidates: JourneyCandidate[]; quota?: number }>,
  songsPerEra: number,
): Map<string, JourneyCandidate[]> {
  const allocated = new Map<string, JourneyCandidate[]>();
  const maxRounds = Math.max(
    songsPerEra,
    ...eraCandidates.map(e => e.quota ?? songsPerEra),
  );
  for (const e of eraCandidates) allocated.set(e.eraId, []);

  const usedGlobal = new Set<string>();
  const remainingPlayable = (list: JourneyCandidate[]) =>
    list.filter(c => c.playable && !usedGlobal.has(c.canonicalKey));

  for (let round = 0; round < maxRounds; round++) {
    const order = eraCandidates
      .map((e, idx) => {
        const quota = e.quota ?? songsPerEra;
        if (allocated.get(e.eraId)!.length >= quota) return null;
        const rem = remainingPlayable(e.candidates);
        return {
          idx,
          eraId: e.eraId,
          candidates: e.candidates,
          hasManualTop: rem[0]?.isManual ? 1 : 0,
          remCount: rem.length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort(
        (a, b) =>
          b.hasManualTop - a.hasManualTop ||
          a.remCount - b.remCount ||
          a.idx - b.idx,
      );

    for (const entry of order) {
      const pick = entry.candidates.find(c => c.playable && !usedGlobal.has(c.canonicalKey));
      if (pick) {
        usedGlobal.add(pick.canonicalKey);
        allocated.get(entry.eraId)!.push(pick);
      }
    }
  }

  return allocated;
}

export function buildMusicalJourneyPreview(
  result: MusicalErasResult,
  allWeeks: EraWeekInput[],
  legacyEras: readonly LegacyEraRecord[],
  library: readonly any[],
  options: JourneyOptions,
): JourneyPreviewResult {
  const byId = new Map<string, any>();
  const byExactName = new Map<string, any>();
  const byArtistTracks = new Map<string, any[]>();
  for (const row of Array.isArray(library) ? library : []) {
    if (!row) continue;
    const id = norm(row.id || row.tid);
    if (id && !byId.has(id)) byId.set(id, row);
    const a = norm(row.artist || row.albumArtist || row.album_artist).toLowerCase();
    const aa = norm(row.albumArtist || row.album_artist || row.artist).toLowerCase();
    const t = norm(row.title).toLowerCase();
    if (a && t && !byExactName.has(`${a}\u001f${t}`)) {
      byExactName.set(`${a}\u001f${t}`, row);
    }
    if (!isDislikedSong(row)) {
      for (const ak of new Set([a, aa].filter(Boolean))) {
        let list = byArtistTracks.get(ak);
        if (!list) { list = []; byArtistTracks.set(ak, list); }
        list.push(row);
      }
    }
  }
  const trackPlayScore = (row: any) =>
    Number(row?.effectivePlays ?? row?.plays ?? row?.playCount ?? row?.apple_plays ?? 0) || 0;
  for (const list of byArtistTracks.values()) {
    list.sort((a, b) => trackPlayScore(b) - trackPlayScore(a));
  }

  const resolveLib = (trackId?: string, artist?: string, title?: string) => {
    if (trackId) return byId.get(norm(trackId));
    if (artist && title) {
      return byExactName.get(`${norm(artist).toLowerCase()}\u001f${norm(title).toLowerCase()}`);
    }
    return undefined;
  };

  const plans: JourneyEraPlan[] = [];

  // 1) Legacy Eras (F44 visible records only; hidden split parents are already filtered out)
  for (const rec of legacyEras) {
    if (rec.hidden || rec.deletedAt) continue;
    const startDate = normalizeDateStart(rec.startValue);
    const endDate = normalizeDateEnd(rec.endValue);
    if (!matchesRange(startDate, endDate, options)) continue;

    const isExcludedFromPlayback = rec.legacyId === 'era-legacy-postrock-2022-2024';
    const candidates: JourneyCandidate[] = [];
    const seen = new Set<string>();
    if (!isExcludedFromPlayback) {
      for (const s of rec.orderedSongs || []) {
        const libRow = resolveLib(s.trackId, s.artist, s.title);
        const key = libRow?.id
          ? `id:${norm(libRow.id)}`
          : s.trackId
            ? `id:${norm(s.trackId)}`
            : `name:${norm(s.artist).toLowerCase()}\u001f${norm(s.title).toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const disliked = libRow ? isDislikedSong(libRow) : false;
        const q = libRow && !disliked ? toQueueItem(libRow) || undefined : undefined;
        candidates.push({
          canonicalKey: key,
          trackId: libRow?.id ? norm(libRow.id) : s.trackId,
          title: s.title,
          artist: s.artist,
          sourceLabel: 'Chọn tay',
          isManual: true,
          playable: !!q,
          unplayableReason: !libRow ? 'Ngoài thư viện' : disliked ? 'Đã bỏ thích' : undefined,
          queueItem: q,
          durationSeconds: Number(q?.duration) || 0,
        });
      }

      // Auto-pick 1 of Top 3 most-played tracks per artist in manual/legacy Eras (excluding TCS & Bức Tường)
      const legacyArtists = (rec.artists.length > 0
        ? rec.artists
        : ([rec.headliner, rec.coHeadliner].filter(Boolean) as string[])
      ).filter(a => !isExcludedJourneyArtist(a));
      const seed = options.legacyPickSeed ?? 0;
      const primaryAuto: JourneyCandidate[] = [];
      const altAuto: JourneyCandidate[] = [];

      legacyArtists.forEach((artistName, aIdx) => {
        const top3 = (byArtistTracks.get(norm(artistName).toLowerCase()) || []).slice(0, 3);
        if (!top3.length) return;
        const pickIdx = Math.abs(seed + aIdx + rec.displayOrder) % top3.length;
        top3.forEach((row, rIdx) => {
          const q = toQueueItem(row);
          if (!q) return;
          const key = row.id
            ? `id:${norm(row.id)}`
            : `name:${norm(q.artist).toLowerCase()}\u001f${norm(q.title).toLowerCase()}`;
          if (seen.has(key)) return;
          seen.add(key);
          const cand: JourneyCandidate = {
            canonicalKey: key,
            trackId: row.id ? norm(row.id) : undefined,
            title: q.title || '',
            artist: q.artist || artistName,
            sourceLabel: 'Top 3 nghệ sĩ',
            isManual: false,
            playable: true,
            queueItem: q,
            durationSeconds: Number(q.duration) || 0,
          };
          if (rIdx === pickIdx) primaryAuto.push(cand);
          else altAuto.push(cand);
        });
      });
      candidates.push(...primaryAuto, ...altAuto);
    }

    const title = rec.headliner
      ? `${rec.displayNumberLabel ? `${rec.displayNumberLabel} ` : ''}${rec.headliner}${rec.coHeadliner ? ` & ${rec.coHeadliner}` : ''}`
      : `${rec.displayNumberLabel ? `${rec.displayNumberLabel} ` : ''}${formatLegacyPeriod(rec)} · ${rec.artists.length} nghệ sĩ`;

    plans.push({
      eraId: rec.legacyId,
      eraLabel: title,
      periodLabel: formatLegacyPeriod(rec),
      kind: 'legacy',
      startDate,
      endDate,
      displayOrder: rec.displayOrder,
      isOngoing: false,
      candidates,
      selected: [],
      skippedReason: isExcludedFromPlayback
        ? 'Ngoại lệ · không phát'
        : candidates.length === 0
          ? 'Chưa chọn bài đại diện trong Legacy'
          : undefined,
    });
  }

  // 2) Automatic Eras (exclude Transitions; ongoing only if includeOngoing is true)
  const autoEras = result.segments.filter(s => s.kind === 'era' && (options.includeOngoing || !s.ongoing));
  const seed = options.legacyPickSeed ?? 0;

  autoEras.forEach((seg, idx) => {
    const startDate = seg.startDate || `${seg.startMonth}-01`;
    const endDate = seg.endDate || `${seg.endMonth}-28`;
    if (!matchesRange(startDate, endDate, options)) return;

    const lead = seg.topArtists[0];
    const second = seg.topArtists[1];
    const isCoHeadliner =
      !!lead?.artist &&
      !!second?.artist &&
      (lead.durationSeconds || 0) > 0 &&
      (second.durationSeconds || 0) > 0 &&
      Math.abs((lead.durationSeconds || 0) - (second.durationSeconds || 0)) <= 3 * 3600;
    const headlinerNames = [lead?.artist, isCoHeadliner ? second?.artist : undefined].filter(Boolean) as string[];

    // Gather all evidenced playable candidates in this Era (F35 Signature first, then Era Top Songs)
    const allEvidenced: JourneyCandidate[] = [];
    const seenAll = new Set<string>();
    const sig = computeEraSignatureSongs(seg, allWeeks, library);
    for (const s of sig.songs) {
      const libRow = resolveLib(s.trackId);
      const key = s.trackId ? `id:${norm(s.trackId)}` : s.stableKey;
      if (seenAll.has(key)) continue;
      seenAll.add(key);
      const disliked = libRow ? isDislikedSong(libRow) : s.disliked;
      const q = libRow && !disliked ? toQueueItem(libRow) || undefined : s.queueItem;
      allEvidenced.push({
        canonicalKey: key,
        trackId: s.trackId,
        title: s.title,
        artist: s.artist,
        sourceLabel: 'Bài đại diện',
        isManual: false,
        playable: !!q,
        unplayableReason: !libRow ? 'Ngoài thư viện' : disliked ? 'Đã bỏ thích' : undefined,
        queueItem: q,
        durationSeconds: Number(q?.duration) || 0,
      });
    }
    for (const s of seg.topSongs || []) {
      const libRow = resolveLib(s.trackId);
      const key = s.trackId
        ? `id:${norm(s.trackId)}`
        : `name:${norm(s.artist).toLowerCase()}\u001f${norm(s.title).toLowerCase()}`;
      if (seenAll.has(key)) continue;
      seenAll.add(key);
      const disliked = libRow ? isDislikedSong(libRow) : false;
      const q = libRow && !disliked ? toQueueItem(libRow) || undefined : undefined;
      allEvidenced.push({
        canonicalKey: key,
        trackId: s.trackId,
        title: s.title,
        artist: s.artist,
        sourceLabel: 'Top Song Era',
        isManual: false,
        playable: !!q,
        unplayableReason: !libRow ? 'Ngoài thư viện' : disliked ? 'Đã bỏ thích' : undefined,
        queueItem: q,
        durationSeconds: Number(q?.duration) || 0,
      });
    }

    // For each headliner (1 or 2 if co-headliner), pick 1 of their Top 3 tracks in this Era randomly
    const primaryPicks: JourneyCandidate[] = [];
    const altPicks: JourneyCandidate[] = [];
    const seenPicked = new Set<string>();

    headlinerNames.forEach((hName, hIdx) => {
      const hKey = norm(hName).toLowerCase();
      let top3 = allEvidenced
        .filter(c => c.playable && norm(c.artist).toLowerCase() === hKey)
        .slice(0, 3);
      // Fallback to artist's Top 3 in library if Era week songs lacked that co-headliner's tracks
      if (!top3.length) {
        top3 = (byArtistTracks.get(hKey) || [])
          .slice(0, 3)
          .map((row): JourneyCandidate | null => {
            const q = toQueueItem(row);
            if (!q) return null;
            return {
              canonicalKey: row.id ? `id:${norm(row.id)}` : `name:${hKey}\u001f${norm(q.title).toLowerCase()}`,
              trackId: row.id ? norm(row.id) : undefined,
              title: q.title || '',
              artist: q.artist || hName,
              sourceLabel: 'Top 3 nghệ sĩ' as JourneySourceLabel,
              isManual: false,
              playable: true,
              queueItem: q,
              durationSeconds: Number(q.duration) || 0,
            };
          })
          .filter((x): x is JourneyCandidate => x !== null);
      }
      if (!top3.length) return;
      const pickIdx = Math.abs(seed + idx * 7 + hIdx * 3) % top3.length;
      top3.forEach((cand, cIdx) => {
        if (seenPicked.has(cand.canonicalKey)) return;
        seenPicked.add(cand.canonicalKey);
        if (cIdx === pickIdx) primaryPicks.push(cand);
        else altPicks.push(cand);
      });
    });

    // Append any remaining evidenced tracks as swap alternatives
    for (const c of allEvidenced) {
      if (!seenPicked.has(c.canonicalKey)) {
        seenPicked.add(c.canonicalKey);
        altPicks.push(c);
      }
    }

    const candidates = [...primaryPicks, ...altPicks];
    const eraNum = (seg.eraNumber || 0) + 6;
    const labelName = headlinerNames.length > 1
      ? `${headlinerNames[0]} & ${headlinerNames[1]}`
      : headlinerNames[0] || seg.defaultLabel;
    const period = seg.defaultLabel.includes(' · ')
      ? seg.defaultLabel.split(' · ').slice(1).join(' · ')
      : `${startDate}–${endDate}`;

    plans.push({
      eraId: seg.id,
      eraLabel: `#${eraNum} ${labelName}`,
      periodLabel: period,
      kind: 'auto',
      startDate,
      endDate,
      displayOrder: 1000 + idx,
      isOngoing: !!seg.ongoing,
      candidates,
      selected: [],
    });
  });

  // Sort chronologically (startDate -> displayOrder)
  plans.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.displayOrder - b.displayOrder);

  // Multi-artist manual/legacy Eras get 1 track per artist; dual co-headliner Eras get >= 2 tracks (1 per artist)
  const legacyById = new Map<string, LegacyEraRecord>();
  for (const rec of legacyEras) legacyById.set(rec.legacyId, rec);

  const effectiveInputs = plans.map(p => {
    const leg = legacyById.get(p.eraId);
    const eligibleLegacyArtists = leg ? leg.artists.filter(a => !isExcludedJourneyArtist(a)) : [];
    const isMultiArtistLegacy = !!leg && !leg.headliner && eligibleLegacyArtists.length > 1;
    const isDualCoHeadliner = (!!leg && !!leg.coHeadliner) || p.eraLabel.includes(' & ');
    const quota = isMultiArtistLegacy
      ? Math.max(options.songsPerEra, eligibleLegacyArtists.length)
      : isDualCoHeadliner
        ? Math.max(options.songsPerEra, 2)
        : options.songsPerEra;
    const manualKeys = options.manualOverrides?.[p.eraId];
    if (!manualKeys || manualKeys.length === 0) {
      return { eraId: p.eraId, candidates: p.candidates, quota };
    }
    const prioritized: JourneyCandidate[] = [];
    const seen = new Set<string>();
    for (const mk of manualKeys) {
      const hit = p.candidates.find(c => c.canonicalKey === mk);
      if (hit && !seen.has(hit.canonicalKey)) {
        seen.add(hit.canonicalKey);
        prioritized.push({ ...hit, isManual: true, sourceLabel: 'Thay tay' });
      }
    }
    for (const c of p.candidates) {
      if (!seen.has(c.canonicalKey)) prioritized.push(c);
    }
    return { eraId: p.eraId, candidates: prioritized, quota };
  });

  const allocated = allocateJourneyTracks(effectiveInputs, options.songsPerEra);
  const orderedQueue: NativeQueueItem[] = [];
  let playableEraCount = 0;
  let totalDurationSeconds = 0;
  let missingDurationCount = 0;

  for (const plan of plans) {
    const chosen = allocated.get(plan.eraId) || [];
    plan.selected = chosen;
    if (chosen.length > 0) {
      playableEraCount++;
      for (const c of chosen) {
        if (c.queueItem) orderedQueue.push(c.queueItem);
        if (c.durationSeconds > 0) totalDurationSeconds += c.durationSeconds;
        else missingDurationCount++;
      }
    } else if (!plan.skippedReason) {
      plan.skippedReason = 'Không có bài khả dụng trong thư viện';
    }
  }

  const totalSongs = orderedQueue.length;
  const summaryLabel = `${playableEraCount}/${plans.length} Era · ${totalSongs} bài nguồn`;

  return {
    groups: plans,
    orderedQueue,
    playableEraCount,
    totalEraCount: plans.length,
    totalSongs,
    totalDurationSeconds,
    missingDurationCount,
    summaryLabel,
  };
}

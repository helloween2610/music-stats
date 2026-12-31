export interface EraArtistCount {
  artist: string;
  plays: number;
  durationSeconds?: number;
}

export interface EraTrackCount {
  trackId?: string;
  title: string;
  artist: string;
  plays: number;
  durationSeconds?: number;
}

export interface EraAlbumCount {
  artist: string;
  album: string;
  plays: number;
  durationSeconds?: number;
}

export interface EraMonthInput {
  /** YYYY-MM in Asia/Ho_Chi_Minh */
  month: string;
  totalPlays: number;
  unknownArtistPlays?: number;
  activeDays: number;
  durationSeconds?: number;
  artists: EraArtistCount[];
  albums?: EraAlbumCount[];
  songs?: EraTrackCount[];
  /** True when this is the current incomplete calendar month. */
  provisional?: boolean;
}

export interface EraWeekInput {
  /** ISO week Monday YYYY-MM-DD in Asia/Ho_Chi_Minh */
  week: string;
  /** Earliest actual play date (YYYY-MM-DD) within this week */
  startDate: string;
  /** Latest actual play date (YYYY-MM-DD) within this week */
  endDate: string;
  totalPlays: number;
  unknownArtistPlays?: number;
  activeDays: number;
  durationSeconds?: number;
  artists: EraArtistCount[];
  albums?: EraAlbumCount[];
  songs?: EraTrackCount[];
  /** Optional hour-of-day (0..23) play counts for Era DNA */
  hours?: Record<string, number>;
  /** Optional distinct YYYY-MM-DD play dates for exact longest streak */
  activeDates?: string[];
  /** True when this is the current incomplete calendar week. */
  provisional?: boolean;
}

export interface EraDna {
  peakWindowLabel?: string;
  focusLabel: 'Nghe sâu' | 'Tập trung' | 'Nghe rộng';
  top1SharePct: number;
  dailyAvgSeconds: number;
  longestStreakDays: number;
}

export interface EraSegmentationConfig {
  minPlaysPerMonth?: number;
  minActiveDaysPerMonth?: number;
  minKnownArtistCoverage?: number;
  shiftTvdThreshold?: number;
  confirmPairTvdMax?: number;
  minEraMonths?: number;
  algorithmVersion?: string;
}

export interface EraBoundaryTrace {
  triggerWeek: string;
  prevLeadArtist: string;
  nextLeadArtist: string;
  tvdToRecent: number;
  gapDays: number;
  reasonCode: 'gap' | 'high_tvd' | 'lead_shift_confirmed';
  reasonLabel: string;
}

export interface EraDataCapabilities {
  granularity: 'weekly' | 'monthly';
  hasFullWeeks: boolean;
  hasFullArtistDist: boolean;
  hasTrackDetail: boolean;
  asOf?: string;
}

export interface EraRadarV6Trace {
  awaitingConfirmation: boolean;
  candidateArtist?: string;
  candidateWeek?: string;
  tvdToRecent?: number;
  lastEligibleWeek?: string;
  currentRunLead?: string;
}

export interface EraSegment {
  kind: 'era' | 'gap' | 'transition' | 'provisional';
  id: string;
  boundaryKey: string;
  eraNumber?: number;
  startMonth: string;
  endMonth: string;
  startDate?: string;
  endDate?: string;
  ongoing?: boolean;
  months: string[];
  monthCount: number;
  weekCount?: number;
  defaultLabel: string;
  totalPlays: number;
  totalDurationSeconds: number;
  activeDays: number;
  knownArtistCoveragePct: number;
  topArtists: Array<{ artist: string; plays: number; durationSeconds: number; sharePct: number }>;
  topAlbums: Array<{ artist: string; album: string; plays: number; durationSeconds: number; sharePct: number }>;
  topSongs: Array<{ trackId?: string; title: string; artist: string; plays: number; durationSeconds: number; sharePct: number }>;
  newArtists: string[];
  returningArtists: string[];
  dna?: EraDna;
  reason?: string;
  /** Exact ISO week inputs belonging to this segment (weekly v6 only). */
  rawWeeks?: EraWeekInput[];
  /** Continuous v6 chain index (increments on >14-day gap). */
  chainIndex?: number;
  /** Exact v6 decision trace that separated this segment from the previous run. */
  boundaryTrace?: EraBoundaryTrace;
}

export interface MusicalErasResult {
  algorithmVersion: string;
  segments: EraSegment[];
  eraCount: number;
  totalMonths: number;
  eligibleMonths: number;
  metricLabel: string;
  capabilities?: EraDataCapabilities;
  radarTrace?: EraRadarV6Trace;
}

export interface EraCustomLabel {
  boundaryKey: string;
  startMonth: string;
  endMonth: string;
  algorithmVersion: string;
  label: string;
  updatedAt: number;
}

export const ERA_ALGORITHM_VERSION = 'tvd-v2';
export const ERA_WEEKLY_ALGORITHM_VERSION = 'tvd-weekly-v6';

export const DEFAULT_ERA_CONFIG: Required<EraSegmentationConfig> = {
  minPlaysPerMonth: 20,
  minActiveDaysPerMonth: 5,
  minKnownArtistCoverage: 0.8,
  shiftTvdThreshold: 0.45,
  confirmPairTvdMax: 0.35,
  minEraMonths: 2,
  algorithmVersion: ERA_ALGORITHM_VERSION,
};

const LABELS_STORAGE_KEY = 'music_stats_era_labels_v1';

export function readEraCustomLabels(): Record<string, EraCustomLabel> {
  try {
    const ls = (globalThis as { localStorage?: { getItem(k: string): string | null } }).localStorage;
    if (ls) {
      const raw = ls.getItem(LABELS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    }
  } catch {}
  return {};
}

export function saveEraCustomLabel(
  segment: Pick<EraSegment, 'boundaryKey' | 'startMonth' | 'endMonth'>,
  label: string,
  algorithmVersion = ERA_ALGORITHM_VERSION,
): Record<string, EraCustomLabel> {
  const all = readEraCustomLabels();
  const clean = label.trim();
  if (!clean) {
    delete all[segment.boundaryKey];
  } else {
    all[segment.boundaryKey] = {
      boundaryKey: segment.boundaryKey,
      startMonth: segment.startMonth,
      endMonth: segment.endMonth,
      algorithmVersion,
      label: clean.slice(0, 60),
      updatedAt: Date.now(),
    };
  }
  try {
    const ls = (globalThis as { localStorage?: { setItem(k: string, v: string): void } }).localStorage;
    if (ls) {
      ls.setItem(LABELS_STORAGE_KEY, JSON.stringify(all));
    }
  } catch {}
  return all;
}

export function resolveEraDisplayLabel(
  segment: Pick<EraSegment, 'boundaryKey' | 'defaultLabel'>,
  labels: Record<string, EraCustomLabel>,
  algorithmVersion = ERA_ALGORITHM_VERSION,
): { label: string; isCustom: boolean } {
  const saved = labels[segment.boundaryKey];
  if (saved && saved.algorithmVersion === algorithmVersion && saved.label.trim()) {
    return { label: saved.label.trim(), isCustom: true };
  }
  return { label: segment.defaultLabel, isCustom: false };
}

function normArtist(name: string): string {
  return String(name || '').normalize('NFC').trim();
}

export function buildArtistDistribution(months: EraMonthInput[]): Map<string, number> {
  const counts = new Map<string, number>();
  let total = 0;
  for (const m of months) {
    for (const row of m.artists) {
      const name = normArtist(row.artist);
      if (!name || !(row.plays > 0)) continue;
      counts.set(name, (counts.get(name) || 0) + row.plays);
      total += row.plays;
    }
  }
  const dist = new Map<string, number>();
  if (total <= 0) return dist;
  for (const [k, v] of counts) dist.set(k, v / total);
  return dist;
}

/** Total Variation Distance TVD(p, q) = 0.5 * sum(|p_i - q_i|) in [0, 1]. */
export function totalVariationDistance(p: Map<string, number>, q: Map<string, number>): number {
  const keys = new Set<string>([...p.keys(), ...q.keys()]);
  let sum = 0;
  for (const k of keys) {
    sum += Math.abs((p.get(k) || 0) - (q.get(k) || 0));
  }
  return Math.min(1, Math.max(0, 0.5 * sum));
}

export function formatDateRangeVn(startDate: string, endDate: string): string {
  const fmt = (ymd: string) => {
    const [y, m, d] = ymd.split('-');
    return `${Number(d)}/${Number(m)}/${y.slice(-2)}`;
  };
  if (startDate === endDate) return fmt(startDate);
  const [sy, sm, sd] = startDate.split('-');
  const [ey, em, ed] = endDate.split('-');
  if (sy === ey) return `${Number(sd)}/${Number(sm)}–${Number(ed)}/${Number(em)}/${sy.slice(-2)}`;
  return `${fmt(startDate)}–${fmt(endDate)}`;
}

export function formatMonthRangeVn(startMonth: string, endMonth: string): string {
  const fmt = (ym: string) => {
    const [y, m] = ym.split('-');
    return `T${Number(m)}/${y.slice(-2)}`;
  };
  if (startMonth === endMonth) return fmt(startMonth);
  const [sy, sm] = startMonth.split('-');
  const [ey, em] = endMonth.split('-');
  if (sy === ey) return `T${Number(sm)}–T${Number(em)}/${sy.slice(-2)}`;
  return `${fmt(startMonth)}–${fmt(endMonth)}`;
}

function isNextCalendarMonth(prevYm: string, nextYm: string): boolean {
  const [py, pm] = prevYm.split('-').map(Number);
  const [ny, nm] = nextYm.split('-').map(Number);
  if (!py || !pm || !ny || !nm) return false;
  return (ny - py) * 12 + (nm - pm) === 1;
}

function aggregateMonths(
  kind: EraSegment['kind'],
  months: EraMonthInput[],
  algorithmVersion: string,
  eraNumber?: number,
  reason?: string,
): EraSegment {
  const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
  const startMonth = sorted[0].month;
  const endMonth = sorted[sorted.length - 1].month;
  const boundaryKey = `${algorithmVersion}:${kind}:${startMonth}..${endMonth}`;

  let totalPlays = 0;
  let totalDurationSeconds = 0;
  let activeDays = 0;
  let knownPlays = 0;
  let unknownPlays = 0;

  const artistMap = new Map<string, { artist: string; plays: number; durationSeconds: number }>();
  const albumMap = new Map<string, { artist: string; album: string; plays: number; durationSeconds: number }>();
  const songMap = new Map<string, { trackId?: string; title: string; artist: string; plays: number; durationSeconds: number }>();

  for (const m of sorted) {
    totalPlays += Math.max(0, m.totalPlays || 0);
    totalDurationSeconds += Math.max(0, m.durationSeconds || 0);
    activeDays += Math.max(0, m.activeDays || 0);
    unknownPlays += Math.max(0, m.unknownArtistPlays || 0);
    for (const a of m.artists) {
      const name = normArtist(a.artist);
      if (!name || !(a.plays > 0)) continue;
      knownPlays += a.plays;
      const cur = artistMap.get(name) || { artist: name, plays: 0, durationSeconds: 0 };
      cur.plays += a.plays;
      cur.durationSeconds += Math.max(0, a.durationSeconds || 0);
      artistMap.set(name, cur);
    }
    for (const al of m.albums || []) {
      const artist = normArtist(al.artist);
      const album = String(al.album || '').trim();
      if (!artist || !album || !(al.plays > 0)) continue;
      const key = `${artist}\u001f${album}`;
      const cur = albumMap.get(key) || { artist, album, plays: 0, durationSeconds: 0 };
      cur.plays += al.plays;
      cur.durationSeconds += Math.max(0, al.durationSeconds || 0);
      albumMap.set(key, cur);
    }
    for (const s of m.songs || []) {
      const artist = normArtist(s.artist);
      const title = String(s.title || '').trim();
      if (!title || !(s.plays > 0)) continue;
      const key = s.trackId || `${artist}\u001f${title}`;
      const cur = songMap.get(key) || { trackId: s.trackId, title, artist, plays: 0, durationSeconds: 0 };
      cur.plays += s.plays;
      cur.durationSeconds += Math.max(0, s.durationSeconds || 0);
      songMap.set(key, cur);
    }
  }

  const denomPlays = Math.max(1, knownPlays || totalPlays);
  const artistDurTotal = [...artistMap.values()].reduce((s, a) => s + a.durationSeconds, 0);
  const useDurationForArtists = artistDurTotal > 0;
  const topArtists = [...artistMap.values()]
    .sort((a, b) =>
      useDurationForArtists
        ? (b.durationSeconds - a.durationSeconds || b.plays - a.plays || a.artist.localeCompare(b.artist))
        : (b.plays - a.plays || b.durationSeconds - a.durationSeconds || a.artist.localeCompare(b.artist)),
    )
    .slice(0, 10)
    .map(a => ({
      ...a,
      sharePct: Math.round(((useDurationForArtists ? a.durationSeconds / artistDurTotal : a.plays / denomPlays)) * 1000) / 10,
    }));

  const albumDurTotal = [...albumMap.values()].reduce((s, a) => s + a.durationSeconds, 0);
  const useDurationForAlbums = albumDurTotal > 0;
  const topAlbums = [...albumMap.values()]
    .sort((a, b) =>
      useDurationForAlbums
        ? (b.durationSeconds - a.durationSeconds || b.plays - a.plays)
        : (b.plays - a.plays || b.durationSeconds - a.durationSeconds),
    )
    .slice(0, 10)
    .map(a => ({
      ...a,
      sharePct: Math.round(((useDurationForAlbums ? a.durationSeconds / albumDurTotal : a.plays / denomPlays)) * 1000) / 10,
    }));

  const topSongs = [...songMap.values()]
    .sort((a, b) => b.plays - a.plays || b.durationSeconds - a.durationSeconds)
    .slice(0, 10)
    .map(s => ({ ...s, sharePct: Math.round((s.plays / denomPlays) * 1000) / 10 }));

  const totalWithUnknown = knownPlays + unknownPlays;
  const knownArtistCoveragePct = totalWithUnknown > 0
    ? Math.round((knownPlays / totalWithUnknown) * 100)
    : (totalPlays > 0 ? 100 : 0);

  const rangeText = formatMonthRangeVn(startMonth, endMonth);
  let defaultLabel = rangeText;
  if (kind === 'era') {
    const dominant = topArtists[0];
    defaultLabel = dominant
      ? `${dominant.artist} · ${rangeText}`
      : `Era ${eraNumber || 1} · ${rangeText}`;
  } else if (kind === 'gap') {
    defaultLabel = `Thiếu dữ liệu · ${rangeText}`;
  } else if (kind === 'transition') {
    const dominant = topArtists[0];
    defaultLabel = dominant ? `${dominant.artist} · ${rangeText}` : `Chuyển tiếp · ${rangeText}`;
  } else if (kind === 'provisional') {
    const dominant = topArtists[0];
    defaultLabel = dominant ? `${dominant.artist} · ${rangeText}` : `Đang diễn ra · ${rangeText}`;
  }

  return {
    kind,
    id: boundaryKey,
    boundaryKey,
    eraNumber,
    startMonth,
    endMonth,
    months: sorted.map(m => m.month),
    monthCount: sorted.length,
    defaultLabel,
    totalPlays: Math.round(totalPlays),
    totalDurationSeconds: Math.round(totalDurationSeconds),
    activeDays,
    knownArtistCoveragePct,
    topArtists,
    topAlbums,
    topSongs,
    newArtists: [],
    returningArtists: [],
    reason,
  };
}

function isMonthEligible(m: EraMonthInput, cfg: Required<EraSegmentationConfig>): { ok: boolean; reason?: string } {
  if (m.provisional) return { ok: false, reason: 'Tháng hiện tại chưa kết thúc (tạm tính)' };
  if ((m.totalPlays || 0) < cfg.minPlaysPerMonth) {
    return { ok: false, reason: `Ít hơn ${cfg.minPlaysPerMonth} lượt nghe (${Math.round(m.totalPlays || 0)} lượt)` };
  }
  if ((m.activeDays || 0) < cfg.minActiveDaysPerMonth) {
    return { ok: false, reason: `Ít hơn ${cfg.minActiveDaysPerMonth} ngày nghe (${m.activeDays || 0} ngày)` };
  }
  const known = m.artists.reduce((s, a) => s + (a.plays > 0 ? a.plays : 0), 0);
  const unknown = Math.max(0, m.unknownArtistPlays || 0);
  const denom = known + unknown;
  const coverage = denom > 0 ? known / denom : 0;
  if (coverage < cfg.minKnownArtistCoverage) {
    return { ok: false, reason: `Độ phủ nghệ sĩ thấp (${Math.round(coverage * 100)}%)` };
  }
  return { ok: true };
}

/**
 * Deterministic TVD-based Musical Eras segmentation (F10 MVP).
 */
export function segmentMusicalEras(
  rawMonths: EraMonthInput[],
  config: EraSegmentationConfig = {},
): MusicalErasResult {
  const cfg: Required<EraSegmentationConfig> = { ...DEFAULT_ERA_CONFIG, ...config };
  const sorted = [...rawMonths]
    .filter(m => /^\d{4}-\d{2}$/.test(m.month))
    .sort((a, b) => a.month.localeCompare(b.month));

  if (sorted.length === 0) {
    return {
      algorithmVersion: cfg.algorithmVersion,
      segments: [],
      eraCount: 0,
      totalMonths: 0,
      eligibleMonths: 0,
      metricLabel: 'Lượt nghe canonical',
    };
  }

  const segments: EraSegment[] = [];
  let eraCounter = 0;
  let eligibleMonths = 0;

  let currentEraMonths: EraMonthInput[] = [];
  let pendingMonth: EraMonthInput | null = null;
  let seedMonths: EraMonthInput[] = [];

  const flushGap = (m: EraMonthInput, reason?: string) => {
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === 'gap' && isNextCalendarMonth(prev.endMonth, m.month)) {
      // Merge consecutive gap months into one gap span
      const mergedMonths = [...(prev as any)._rawMonths, m];
      const rebuilt = aggregateMonths('gap', mergedMonths, cfg.algorithmVersion, undefined, prev.reason || reason);
      (rebuilt as any)._rawMonths = mergedMonths;
      segments[segments.length - 1] = rebuilt;
    } else {
      const seg = aggregateMonths('gap', [m], cfg.algorithmVersion, undefined, reason);
      (seg as any)._rawMonths = [m];
      segments.push(seg);
    }
  };

  const commitCurrentEra = () => {
    if (currentEraMonths.length >= cfg.minEraMonths) {
      eraCounter += 1;
      const seg = aggregateMonths('era', currentEraMonths, cfg.algorithmVersion, eraCounter);
      (seg as any)._rawMonths = [...currentEraMonths];
      segments.push(seg);
    } else if (currentEraMonths.length > 0) {
      for (const m of currentEraMonths) {
        const seg = aggregateMonths('transition', [m], cfg.algorithmVersion, undefined, 'Giai đoạn ngắn (1 tháng)');
        (seg as any)._rawMonths = [m];
        segments.push(seg);
      }
    }
    currentEraMonths = [];
  };

  const flushSeedOrPending = () => {
    if (pendingMonth) {
      // If an era was open and ended right after a pending shift month without confirmation,
      // emit the open era and mark pending as transition.
      commitCurrentEra();
      const seg = aggregateMonths('transition', [pendingMonth], cfg.algorithmVersion, undefined, 'Tháng chuyển tiếp chưa xác nhận kỷ nguyên mới');
      (seg as any)._rawMonths = [pendingMonth];
      segments.push(seg);
      pendingMonth = null;
    } else {
      commitCurrentEra();
    }
    if (seedMonths.length > 0) {
      for (const m of seedMonths) {
        const seg = aggregateMonths('transition', [m], cfg.algorithmVersion, undefined, 'Chưa đủ 2 tháng liên tiếp để lập kỷ nguyên');
        (seg as any)._rawMonths = [m];
        segments.push(seg);
      }
      seedMonths = [];
    }
  };

  let prevEligibleYm: string | null = null;

  for (const month of sorted) {
    if (month.provisional) {
      flushSeedOrPending();
      if ((month.totalPlays || 0) > 0) {
        segments.push(aggregateMonths('provisional', [month], cfg.algorithmVersion, undefined, 'Tháng hiện tại chưa kết thúc'));
      }
      prevEligibleYm = null;
      continue;
    }

    const elig = isMonthEligible(month, cfg);
    if (!elig.ok) {
      flushSeedOrPending();
      flushGap(month, elig.reason);
      prevEligibleYm = null;
      continue;
    }

    eligibleMonths += 1;

    // Calendar discontinuity breaks consecutive streak
    if (prevEligibleYm && !isNextCalendarMonth(prevEligibleYm, month.month)) {
      flushSeedOrPending();
    }
    prevEligibleYm = month.month;

    // Case 1: No active era yet — need minEraMonths consecutive eligible months
    if (currentEraMonths.length === 0) {
      seedMonths.push(month);
      if (seedMonths.length >= cfg.minEraMonths) {
        currentEraMonths = [...seedMonths];
        seedMonths = [];
      }
      continue;
    }

    // Case 2: Active era exists — compare against era reference distribution
    const refDist = buildArtistDistribution(currentEraMonths);
    const curDist = buildArtistDistribution([month]);
    const tvdToRef = totalVariationDistance(refDist, curDist);

    if (!pendingMonth) {
      if (tvdToRef >= cfg.shiftTvdThreshold) {
        pendingMonth = month;
      } else {
        currentEraMonths.push(month);
      }
    } else {
      const pendingDist = buildArtistDistribution([pendingMonth]);
      if (tvdToRef < cfg.shiftTvdThreshold) {
        // Returned to current era: merge pending + current back into current era (transient spike)
        currentEraMonths.push(pendingMonth, month);
        pendingMonth = null;
      } else {
        const tvdBetweenPendingAndCur = totalVariationDistance(pendingDist, curDist);
        if (tvdBetweenPendingAndCur <= cfg.confirmPairTvdMax) {
          // Confirmed boundary! Close old era, start new era from [pendingMonth, month]
          commitCurrentEra();
          currentEraMonths = [pendingMonth, month];
          pendingMonth = null;
        } else {
          // Two consecutive shifted months that disagree with each other: emit pending as transition, keep current as new pending
          commitCurrentEra();
          const transSeg = aggregateMonths('transition', [pendingMonth], cfg.algorithmVersion, undefined, 'Tháng chuyển tiếp');
          (transSeg as any)._rawMonths = [pendingMonth];
          segments.push(transSeg);
          pendingMonth = null;
          seedMonths = [month];
        }
      }
    }
  }

  flushSeedOrPending();

  // Post-pass: merge consecutive eras that share the same dominant #1 artist (>= 15% share),
  // including across a single 1-month transition (never across an insufficient-data gap).
  const dominantArtistOf = (seg: EraSegment): string | null => {
    const top = seg.topArtists[0];
    return top && top.sharePct >= 15 ? top.artist : null;
  };
  const mergedSegments: EraSegment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const cur = segments[i];
    const last = mergedSegments[mergedSegments.length - 1];
    const prev2 = mergedSegments[mergedSegments.length - 2];
    if (cur.kind === 'transition' && last && last.kind === 'era' && isNextCalendarMonth(last.endMonth, cur.startMonth)) {
      const curLead = cur.topArtists[0]?.artist;
      const lastLead = last.topArtists[0]?.artist;
      if (curLead && lastLead && curLead === lastLead) {
        const combinedMonths: EraMonthInput[] = [...((last as any)._rawMonths || []), ...((cur as any)._rawMonths || [])];
        const rebuilt = aggregateMonths('era', combinedMonths, cfg.algorithmVersion, last.eraNumber);
        (rebuilt as any)._rawMonths = combinedMonths;
        mergedSegments[mergedSegments.length - 1] = rebuilt;
        continue;
      }
    }
    if (cur.kind === 'era') {
      const curDom = dominantArtistOf(cur);
      if (curDom && last && last.kind === 'era' && dominantArtistOf(last) === curDom && isNextCalendarMonth(last.endMonth, cur.startMonth)) {
        const combinedMonths: EraMonthInput[] = [...((last as any)._rawMonths || []), ...((cur as any)._rawMonths || [])];
        const rebuilt = aggregateMonths('era', combinedMonths, cfg.algorithmVersion, last.eraNumber);
        (rebuilt as any)._rawMonths = combinedMonths;
        mergedSegments[mergedSegments.length - 1] = rebuilt;
        continue;
      }
      if (
        curDom &&
        last && last.kind === 'transition' && last.monthCount === 1 &&
        prev2 && prev2.kind === 'era' && dominantArtistOf(prev2) === curDom &&
        isNextCalendarMonth(prev2.endMonth, last.startMonth) &&
        isNextCalendarMonth(last.endMonth, cur.startMonth)
      ) {
        const combinedMonths: EraMonthInput[] = [
          ...((prev2 as any)._rawMonths || []),
          ...((last as any)._rawMonths || []),
          ...((cur as any)._rawMonths || []),
        ];
        const rebuilt = aggregateMonths('era', combinedMonths, cfg.algorithmVersion, prev2.eraNumber);
        (rebuilt as any)._rawMonths = combinedMonths;
        mergedSegments.pop(); // remove intervening 1-month transition
        mergedSegments[mergedSegments.length - 1] = rebuilt;
        continue;
      }
      if (
        last && last.kind === 'transition' && last.monthCount === 1 &&
        isNextCalendarMonth(last.endMonth, cur.startMonth) &&
        last.topArtists[0]?.artist && last.topArtists[0]?.artist === cur.topArtists[0]?.artist
      ) {
        const combinedMonths: EraMonthInput[] = [...((last as any)._rawMonths || []), ...((cur as any)._rawMonths || [])];
        const rebuilt = aggregateMonths('era', combinedMonths, cfg.algorithmVersion, cur.eraNumber);
        (rebuilt as any)._rawMonths = combinedMonths;
        mergedSegments[mergedSegments.length - 1] = rebuilt;
        continue;
      }
    }
    mergedSegments.push(cur);
  }

  // Re-number eras cleanly after merging and compute newArtists & returningArtists
  eraCounter = 0;
  const seenEver = new Set<string>();
  let prevEraArtists = new Set<string>();

  for (const seg of mergedSegments) {
    delete (seg as any)._rawMonths;
    if (seg.kind !== 'era') continue;
    eraCounter += 1;
    seg.eraNumber = eraCounter;
    const dominant = seg.topArtists[0];
    const rangeText = formatMonthRangeVn(seg.startMonth, seg.endMonth);
    seg.defaultLabel = dominant
      ? `${dominant.artist} · ${rangeText}`
      : `Era ${eraCounter} · ${rangeText}`;

    const currentArtists = new Set(seg.topArtists.map(a => a.artist));
    const newList: string[] = [];
    const returningList: string[] = [];
    for (const a of seg.topArtists) {
      if (!seenEver.has(a.artist)) {
        newList.push(a.artist);
      } else if (!prevEraArtists.has(a.artist)) {
        returningList.push(a.artist);
      }
    }
    seg.newArtists = newList.slice(0, 6);
    seg.returningArtists = returningList.slice(0, 6);
    for (const artist of currentArtists) seenEver.add(artist);
    prevEraArtists = currentArtists;
  }

  return {
    algorithmVersion: cfg.algorithmVersion,
    segments: mergedSegments,
    eraCount: eraCounter,
    totalMonths: sorted.length,
    eligibleMonths,
    metricLabel: 'Lượt nghe canonical',
  };
}

function parseHistoryPeriodToYm(label: string): string | null {
  const s = String(label || '').trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const m = /^T(\d{1,2})\/(\d{2,4})$/i.exec(s);
  if (!m) return null;
  const mm = m[1].padStart(2, '0');
  const yy = m[2].length === 2 ? `20${m[2]}` : m[2];
  return `${yy}-${mm}`;
}

/**
 * Derive EraMonthInput[] from /history/artists (which returns per-month rawPlays/monthPlays
 * inside row.history[] with period labels like "T01/25") + /daily active days.
 * Also supports legacy array-indexed format for tests.
 */
export function buildEraMonthsFromCumulativeArtistHistory(
  ahist: {
    periods?: string[];
    rows?: Array<{
      artist: string;
      history?: Array<{
        period?: string;
        monthPlays?: number | null;
        rawPlays?: number | null;
        rawDurationMs?: number | null;
        monthHours?: number | null;
      }>;
      rawPlays?: Array<number | null>;
      plays?: Array<number | null>;
      rawDurationMs?: Array<number | null>;
    }>;
  } | null | undefined,
  daily: { rows?: Array<{ play_date?: string; plays?: number }> } | null | undefined,
  currentMonthYm: string,
): EraMonthInput[] {
  const periods = Array.isArray(ahist?.periods) ? ahist!.periods : [];
  const rows = Array.isArray(ahist?.rows) ? ahist!.rows : [];
  if (periods.length === 0 || rows.length === 0) return [];

  const activeDaysByMonth = new Map<string, number>();
  const dailyTotalPlaysByMonth = new Map<string, number>();
  for (const d of daily?.rows || []) {
    const dt = String(d?.play_date || '');
    if (dt.length < 7) continue;
    const ym = dt.slice(0, 7);
    const p = Number(d?.plays) || 0;
    if (p > 0) {
      activeDaysByMonth.set(ym, (activeDaysByMonth.get(ym) || 0) + 1);
      dailyTotalPlaysByMonth.set(ym, (dailyTotalPlaysByMonth.get(ym) || 0) + p);
    }
  }

  // Preferred path: real /history/artists shape with row.history[{ period: "T01/25", rawPlays, monthPlays, rawDurationMs }]
  const hasPerMonthHistory = rows.some(r => Array.isArray(r.history) && r.history.length > 0);
  if (hasPerMonthHistory) {
    const monthBuckets = new Map<string, { artists: EraArtistCount[]; artistSumPlays: number; durationSeconds: number; hasNonNullData: boolean }>();
    for (const row of rows) {
      if (!Array.isArray(row.history)) continue;
      for (const h of row.history) {
        const ym = parseHistoryPeriodToYm(h?.period || '');
        if (!ym) continue;
        // Pre-LASTFM_FROM legacy rank-only snapshots have monthPlays === null; skip them (no monthly play data).
        const rawP = h?.rawPlays ?? h?.monthPlays;
        if (rawP === null || rawP === undefined) continue;
        let bucket = monthBuckets.get(ym);
        if (!bucket) {
          bucket = { artists: [], artistSumPlays: 0, durationSeconds: 0, hasNonNullData: false };
          monthBuckets.set(ym, bucket);
        }
        bucket.hasNonNullData = true;
        const plays = Number(rawP) || 0;
        if (plays > 0.001) {
          const durSec = h?.rawDurationMs != null
            ? Math.max(0, Number(h.rawDurationMs) / 1000)
            : Math.max(0, (Number(h?.monthHours) || 0) * 3600);
          bucket.artists.push({ artist: row.artist, plays, durationSeconds: durSec });
          bucket.artistSumPlays += plays;
          bucket.durationSeconds += durSec;
        }
      }
    }

    return [...monthBuckets.entries()]
      .filter(([, b]) => b.hasNonNullData)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ym, b]) => {
        const dailyPlays = dailyTotalPlaysByMonth.get(ym) || 0;
        const totalPlays = Math.max(b.artistSumPlays, dailyPlays);
        const activeDays = activeDaysByMonth.get(ym) ?? (b.artistSumPlays >= 20 ? 12 : Math.min(4, Math.ceil(b.artistSumPlays / 3)));
        return {
          month: ym,
          totalPlays,
          unknownArtistPlays: Math.max(0, dailyPlays - b.artistSumPlays),
          activeDays,
          durationSeconds: b.durationSeconds,
          artists: b.artists,
          provisional: ym === currentMonthYm,
        };
      });
  }

  // Legacy cumulative-array path (kept for unit test compatibility)
  const months: EraMonthInput[] = [];
  for (let i = 1; i < periods.length; i++) {
    const ym = parseHistoryPeriodToYm(periods[i]);
    if (!ym) continue;
    const artists: EraArtistCount[] = [];
    let artistSumPlays = 0;
    let totalDurationSeconds = 0;

    for (const row of rows) {
      const series = Array.isArray(row.rawPlays) ? row.rawPlays : row.plays;
      if (!Array.isArray(series)) continue;
      const cur = Number(series[i] ?? 0);
      const prev = Number(series[i - 1] ?? 0);
      const delta = cur - prev;
      if (delta > 0.001) {
        const durCur = Number(row.rawDurationMs?.[i] ?? 0);
        const durPrev = Number(row.rawDurationMs?.[i - 1] ?? 0);
        const durSec = Math.max(0, (durCur - durPrev) / 1000);
        artists.push({ artist: row.artist, plays: delta, durationSeconds: durSec });
        artistSumPlays += delta;
        totalDurationSeconds += durSec;
      }
    }

    const dailyPlays = dailyTotalPlaysByMonth.get(ym) || 0;
    const totalPlays = Math.max(artistSumPlays, dailyPlays);
    const activeDays = activeDaysByMonth.get(ym) ?? (artistSumPlays >= 20 ? 10 : Math.min(4, Math.ceil(artistSumPlays / 3)));

    months.push({
      month: ym,
      totalPlays,
      unknownArtistPlays: Math.max(0, dailyPlays - artistSumPlays),
      activeDays,
      durationSeconds: totalDurationSeconds,
      artists,
      provisional: ym === currentMonthYm,
    });
  }

  return months;
}

const ERA_CACHE_MAX = 8;
const eraCache = new Map<string, MusicalErasResult>();

function isAdjacentIsoWeek(prevWeek: string, nextWeek: string): boolean {
  const a = Date.parse(`${prevWeek}T00:00:00Z`);
  const b = Date.parse(`${nextWeek}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) && b - a === 7 * 86400000;
}

function buildWeeklyDistribution(weeks: EraWeekInput[]): Map<string, number> {
  const counts = new Map<string, number>();
  let total = 0;
  for (const w of weeks) {
    for (const row of w.artists) {
      const name = normArtist(row.artist);
      const weight = (row.durationSeconds && row.durationSeconds > 0) ? row.durationSeconds : row.plays;
      if (!name || !(weight > 0)) continue;
      counts.set(name, (counts.get(name) || 0) + weight);
      total += weight;
    }
  }
  const dist = new Map<string, number>();
  if (total <= 0) return dist;
  for (const [k, v] of counts) dist.set(k, v / total);
  return dist;
}

function leadArtistOfWeeks(weeks: EraWeekInput[]): string {
  const dist = buildWeeklyDistribution(weeks);
  let best = '';
  let bestVal = -1;
  for (const [k, v] of dist) {
    if (v > bestVal) { best = k; bestVal = v; }
  }
  return best;
}

function computeEraDna(
  weeks: EraWeekInput[],
  top1SharePct: number,
  totalDurationSeconds: number,
  activeDays: number,
): EraDna {
  const hourBuckets = new Array<number>(24).fill(0);
  let totalHourPlays = 0;
  const dateSet = new Set<string>();
  for (const w of weeks) {
    if (w.hours) {
      for (const [k, v] of Object.entries(w.hours)) {
        const h = Number(k);
        if (Number.isInteger(h) && h >= 0 && h < 24 && Number.isFinite(v) && v > 0) {
          hourBuckets[h] += v;
          totalHourPlays += v;
        }
      }
    }
    if (Array.isArray(w.activeDates)) {
      for (const d of w.activeDates) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) dateSet.add(d);
      }
    }
  }

  let peakWindowLabel: string | undefined;
  if (totalHourPlays >= 10) {
    let bestH = 0;
    let bestSum = -1;
    for (let h = 0; h < 24; h++) {
      const sum = hourBuckets[h] + hourBuckets[(h + 1) % 24] + hourBuckets[(h + 2) % 24];
      if (sum > bestSum) { bestSum = sum; bestH = h; }
    }
    const endH = (bestH + 3) % 24;
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const period =
      bestH >= 5 && bestH <= 10 ? 'Sáng'
      : bestH >= 11 && bestH <= 12 ? 'Trưa'
      : bestH >= 13 && bestH <= 17 ? 'Chiều'
      : bestH >= 18 && bestH <= 21 ? 'Tối'
      : bestH >= 22 || bestH === 0 ? 'Đêm'
      : 'Khuya';
    peakWindowLabel = `${period} ${pad2(bestH)}h–${pad2(endH)}h`;
  }

  let longestStreakDays = 0;
  if (dateSet.size > 0) {
    const dates = [...dateSet].sort();
    let run = 1;
    longestStreakDays = 1;
    for (let i = 1; i < dates.length; i++) {
      const prevMs = Date.parse(`${dates[i - 1]}T00:00:00Z`);
      const curMs = Date.parse(`${dates[i]}T00:00:00Z`);
      if (curMs - prevMs === 86400000) {
        run += 1;
        if (run > longestStreakDays) longestStreakDays = run;
      } else {
        run = 1;
      }
    }
  }

  const focusLabel: EraDna['focusLabel'] =
    top1SharePct >= 55 ? 'Nghe sâu' : top1SharePct >= 35 ? 'Tập trung' : 'Nghe rộng';
  const dailyAvgSeconds = activeDays > 0 ? Math.round(totalDurationSeconds / activeDays) : 0;

  return {
    peakWindowLabel,
    focusLabel,
    top1SharePct: Math.round(top1SharePct),
    dailyAvgSeconds,
    longestStreakDays,
  };
}

function aggregateWeeks(
  kind: EraSegment['kind'],
  weeks: EraWeekInput[],
  algorithmVersion: string,
  eraNumber?: number,
  reason?: string,
): EraSegment {
  const sorted = [...weeks].sort((a, b) => a.week.localeCompare(b.week));
  const startDate = sorted[0].startDate || sorted[0].week;
  const endDate = sorted[sorted.length - 1].endDate || sorted[sorted.length - 1].week;
  const startMonth = startDate.slice(0, 7);
  const endMonth = endDate.slice(0, 7);
  const boundaryKey = `${algorithmVersion}:${kind}:${startDate}..${endDate}`;

  const asMonths: EraMonthInput[] = sorted.map(w => ({
    month: w.week,
    totalPlays: w.totalPlays,
    unknownArtistPlays: w.unknownArtistPlays,
    activeDays: w.activeDays,
    durationSeconds: w.durationSeconds,
    artists: w.artists,
    albums: w.albums,
    songs: w.songs,
    provisional: w.provisional,
  }));
  const base = aggregateMonths(kind, asMonths, algorithmVersion, eraNumber, reason);
  const rangeText = sorted.some(w => w.provisional) && kind === 'era'
    ? `${Number(startDate.slice(8, 10))}/${Number(startDate.slice(5, 7))}/${startDate.slice(2, 4)}–Nay`
    : formatDateRangeVn(startDate, endDate);
  const dominant = base.topArtists[0]?.artist;
  const monthSet = [...new Set(sorted.map(w => (w.startDate || w.week).slice(0, 7)))];
  const dna = computeEraDna(sorted, base.topArtists[0]?.sharePct || 0, base.totalDurationSeconds, base.activeDays);

  return {
    ...base,
    id: `${kind}:${startDate}:${endDate}`,
    boundaryKey,
    startMonth,
    endMonth,
    startDate,
    endDate,
    ongoing: kind === 'era' && sorted.some(w => w.provisional),
    months: monthSet,
    monthCount: monthSet.length,
    weekCount: sorted.length,
    dna,
    rawWeeks: sorted,
    defaultLabel: kind === 'era'
      ? (dominant ? `${dominant} · ${rangeText}` : `Era ${eraNumber || 1} · ${rangeText}`)
      : kind === 'provisional'
        ? (dominant ? `${dominant} · ${rangeText}` : `Đang diễn ra · ${rangeText}`)
        : kind === 'transition'
          ? (dominant ? `${dominant} · ${rangeText}` : `Chuyển tiếp · ${rangeText}`)
          : `Thiếu dữ liệu · ${rangeText}`,
  };
}

/**
 * Weekly exact-date segmentation for Musical Eras.
 * Uses ISO week buckets with real MIN/MAX play dates so era boundaries track actual
 * start/end dates instead of snapping to calendar month boundaries.
 */
export function segmentWeeklyMusicalEras(weeks: EraWeekInput[]): MusicalErasResult {
  const algorithmVersion = ERA_WEEKLY_ALGORITHM_VERSION;
  const sorted = [...weeks]
    .filter(w => w && /^\d{4}-\d{2}-\d{2}$/.test(w.week))
    .sort((a, b) => a.week.localeCompare(b.week));

  if (sorted.length === 0) {
    return { algorithmVersion, segments: [], eraCount: 0, totalMonths: 0, eligibleMonths: 0, metricLabel: 'Thời lượng nghe canonical' };
  }

  const eligible = sorted.filter(w => w.totalPlays >= 5 && w.activeDays >= 1);
  if (eligible.length === 0) {
    return { algorithmVersion, segments: [], eraCount: 0, totalMonths: sorted.length, eligibleMonths: 0, metricLabel: 'Thời lượng nghe canonical' };
  }

  // Group consecutive eligible weeks into candidate runs whenever TVD against recent era
  // stays below threshold OR the lead artist remains the same.
  const runs: Array<{ weeks: EraWeekInput[]; chainIndex: number; boundaryTrace?: EraBoundaryTrace }> = [];
  let cur: EraWeekInput[] = [eligible[0]];
  let curChain = 0;
  let curTrace: EraBoundaryTrace | undefined = undefined;

  for (let i = 1; i < eligible.length; i++) {
    const w = eligible[i];
    const prev = cur[cur.length - 1];
    const gapDays = (Date.parse(`${w.week}T00:00:00Z`) - Date.parse(`${prev.week}T00:00:00Z`)) / 86400000;
    if (gapDays > 14) {
      runs.push({ weeks: cur, chainIndex: curChain, boundaryTrace: curTrace });
      curChain += 1;
      curTrace = {
        triggerWeek: w.week,
        prevLeadArtist: leadArtistOfWeeks(cur),
        nextLeadArtist: leadArtistOfWeeks([w]),
        tvdToRecent: 1,
        gapDays: Math.round(gapDays),
        reasonCode: 'gap',
        reasonLabel: `Đứt quãng ${Math.round(gapDays)} ngày (> 14 ngày) giữa hai tuần nghe`,
      };
      cur = [w];
      continue;
    }

    const recentWindow = cur.slice(-3);
    const curDist = buildWeeklyDistribution(recentWindow);
    const wDist = buildWeeklyDistribution([w]);
    const tvd = totalVariationDistance(curDist, wDist);
    const curLead = leadArtistOfWeeks(cur);
    const wLead = leadArtistOfWeeks([w]);

    if (wLead && wLead === curLead) {
      cur.push(w);
      continue;
    }

    // Confirm shift: require high TVD AND (next week agrees with the new direction, not a 1-week blip
    // or a week returning to a core artist of the current run).
    const next = eligible[i + 1];
    const nextLead0 = next ? leadArtistOfWeeks([next]) : '';
    const isHighTvd = tvd >= 0.55;
    const isLeadShiftConfirmed = !!wLead && wLead !== curLead && nextLead0 === wLead && tvd >= 0.4;
    let confirmedShift = isHighTvd || isLeadShiftConfirmed;
    if (confirmedShift) {
      const curTop2 = [...buildWeeklyDistribution(cur).entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([artist]) => artist);
      if (next) {
        const nextDist = buildWeeklyDistribution([next]);
        const nextLead = leadArtistOfWeeks([next]);
        const blipBackToOld = nextLead === curLead || totalVariationDistance(curDist, nextDist) < 0.45;
        const nextAgreesWithNew = nextLead === wLead || totalVariationDistance(wDist, nextDist) < 0.55;
        if (blipBackToOld || (!nextAgreesWithNew && curTop2.includes(wLead))) {
          confirmedShift = false;
        }
      }
    }

    if (confirmedShift) {
      runs.push({ weeks: cur, chainIndex: curChain, boundaryTrace: curTrace });
      curTrace = {
        triggerWeek: w.week,
        prevLeadArtist: curLead,
        nextLeadArtist: wLead,
        tvdToRecent: Math.round(tvd * 1000) / 1000,
        gapDays: Math.round(gapDays),
        reasonCode: isHighTvd ? 'high_tvd' : 'lead_shift_confirmed',
        reasonLabel: isHighTvd
          ? `Biến động mạnh (TVD ${tvd.toFixed(2)} ≥ 0,55) tại tuần ${w.week}`
          : `Đổi nghệ sĩ dẫn đầu sang ${wLead} (TVD ${tvd.toFixed(2)} ≥ 0,40) và được tuần kế tiếp xác nhận`,
      };
      cur = [w];
    } else {
      cur.push(w);
    }
  }
  runs.push({ weeks: cur, chainIndex: curChain, boundaryTrace: curTrace });

  // Convert runs to eras vs short transitions (minimum 15 days for an Era),
  // consolidate consecutive transitions, and merge adjacent same-lead eras.
  const spanDaysOf = (list: EraWeekInput[]) => {
    const startMs = Date.parse(`${list[0].startDate || list[0].week}T00:00:00Z`);
    const endMs = Date.parse(`${list[list.length - 1].endDate || list[list.length - 1].week}T00:00:00Z`);
    return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
      ? Math.round((endMs - startMs) / 86400000) + 1
      : list.length * 7;
  };

  const leadPlaysOf = (list: EraWeekInput[]) => {
    const lead = leadArtistOfWeeks(list);
    if (!lead) return 0;
    let sum = 0;
    for (const wk of list) {
      for (const a of wk.artists) {
        if (normArtist(a.artist) === lead) sum += a.plays;
      }
    }
    return sum;
  };
  const isDistinctMiniRun = (list: EraWeekInput[]) => spanDaysOf(list) >= 14 && leadPlaysOf(list) >= 100;

  const rawSegments: Array<{ kind: EraSegment['kind']; weeks: EraWeekInput[]; chainIndex: number; boundaryTrace?: EraBoundaryTrace }> = [];
  for (let i = 0; i < runs.length; i++) {
    const runObj = runs[i];
    const r = runObj.weeks;
    const isLast = i === runs.length - 1;
    const spanDays = spanDaysOf(r);
    const totalPlays = r.reduce((s, w) => s + w.totalPlays, 0);
    if (spanDays >= 15 && totalPlays >= 30) {
      rawSegments.push({ kind: 'era', weeks: r, chainIndex: runObj.chainIndex, boundaryTrace: runObj.boundaryTrace });
    } else if (isLast && r.some(w => w.provisional)) {
      rawSegments.push({ kind: 'provisional', weeks: r, chainIndex: runObj.chainIndex, boundaryTrace: runObj.boundaryTrace });
    } else {
      const prev = rawSegments[rawSegments.length - 1];
      const keepSeparate =
        !!prev &&
        prev.kind === 'transition' &&
        leadArtistOfWeeks(prev.weeks) !== leadArtistOfWeeks(r) &&
        isDistinctMiniRun(prev.weeks) &&
        isDistinctMiniRun(r);
      if (prev && prev.kind === 'transition' && !keepSeparate) {
        prev.weeks = [...prev.weeks, ...r];
      } else {
        rawSegments.push({ kind: 'transition', weeks: r, chainIndex: runObj.chainIndex, boundaryTrace: runObj.boundaryTrace });
      }
    }
  }

  // Merge adjacent eras with same lead artist, or absorb short (< 15 days) transition flanked by same lead
  const merged: Array<{ kind: EraSegment['kind']; weeks: EraWeekInput[]; chainIndex: number; boundaryTrace?: EraBoundaryTrace }> = [];
  for (const seg of rawSegments) {
    const last = merged[merged.length - 1];
    const prev2 = merged[merged.length - 2];
    const segLead = leadArtistOfWeeks(seg.weeks);

    if (seg.kind === 'era' && last && last.kind === 'era' && segLead && leadArtistOfWeeks(last.weeks) === segLead) {
      last.weeks = [...last.weeks, ...seg.weeks];
      continue;
    }
    if (
      seg.kind === 'era' &&
      last && last.kind === 'transition' && spanDaysOf(last.weeks) < 15 &&
      prev2 && prev2.kind === 'era' && segLead && leadArtistOfWeeks(prev2.weeks) === segLead
    ) {
      prev2.weeks = [...prev2.weeks, ...last.weeks, ...seg.weeks];
      merged.pop();
      continue;
    }
    if (
      seg.kind === 'era' &&
      last && last.kind === 'transition' && spanDaysOf(last.weeks) < 15 &&
      segLead && leadArtistOfWeeks(last.weeks) === segLead
    ) {
      merged[merged.length - 1] = {
        kind: 'era',
        weeks: [...last.weeks, ...seg.weeks],
        chainIndex: last.chainIndex,
        boundaryTrace: last.boundaryTrace,
      };
      continue;
    }
    if (
      (seg.kind === 'transition' || seg.kind === 'provisional') &&
      last && last.kind === 'era' &&
      segLead && leadArtistOfWeeks(last.weeks) === segLead &&
      isAdjacentIsoWeek(last.weeks[last.weeks.length - 1].week, seg.weeks[0].week)
    ) {
      last.weeks = [...last.weeks, ...seg.weeks];
      continue;
    }
    merged.push(seg);
  }

  let eraCounter = 0;
  const seenEver = new Set<string>();
  let prevEraArtists = new Set<string>();
  const finalSegments: EraSegment[] = [];

  for (const item of merged) {
    const num = item.kind === 'era' ? ++eraCounter : undefined;
    const seg = aggregateWeeks(item.kind, item.weeks, algorithmVersion, num);
    seg.chainIndex = item.chainIndex;
    seg.boundaryTrace = item.boundaryTrace;
    if (seg.kind === 'era') {
      const currentArtists = new Set(seg.topArtists.map(a => a.artist));
      const newList: string[] = [];
      const returningList: string[] = [];
      for (const a of seg.topArtists) {
        if (!seenEver.has(a.artist)) newList.push(a.artist);
        else if (!prevEraArtists.has(a.artist)) returningList.push(a.artist);
      }
      seg.newArtists = newList.slice(0, 6);
      seg.returningArtists = returningList.slice(0, 6);
      for (const artist of currentArtists) seenEver.add(artist);
      prevEraArtists = currentArtists;
    }
    finalSegments.push(seg);
  }

  // Derive exact v6 radar trace for F48 (Awaiting Confirmation only when v6 actually split
  // an unconfirmed provisional/short run at the very end of the timeline).
  const lastSeg = finalSegments[finalSegments.length - 1];
  const prevSeg = finalSegments.length >= 2 ? finalSegments[finalSegments.length - 2] : undefined;
  const awaitingConfirmation =
    !!lastSeg &&
    (lastSeg.kind === 'provisional' || (lastSeg.kind === 'transition' && (lastSeg.weekCount || 0) <= 2)) &&
    !!prevSeg &&
    prevSeg.kind === 'era' &&
    lastSeg.chainIndex === prevSeg.chainIndex &&
    !!lastSeg.boundaryTrace &&
    lastSeg.boundaryTrace.reasonCode !== 'gap';

  const radarTrace: EraRadarV6Trace = {
    awaitingConfirmation,
    candidateArtist: awaitingConfirmation ? lastSeg.topArtists[0]?.artist : undefined,
    candidateWeek: awaitingConfirmation ? lastSeg.boundaryTrace?.triggerWeek : undefined,
    tvdToRecent: awaitingConfirmation ? lastSeg.boundaryTrace?.tvdToRecent : undefined,
    lastEligibleWeek: eligible[eligible.length - 1]?.week,
    currentRunLead: (awaitingConfirmation ? prevSeg : lastSeg)?.topArtists[0]?.artist,
  };

  const hasTrackDetail = sorted.some(w => Array.isArray(w.songs) && w.songs.length > 0);
  const asOf = sorted[sorted.length - 1]?.endDate || sorted[sorted.length - 1]?.week;

  return {
    algorithmVersion,
    segments: finalSegments,
    eraCount: eraCounter,
    totalMonths: sorted.length,
    eligibleMonths: eligible.length,
    metricLabel: 'Thời lượng nghe canonical',
    capabilities: {
      granularity: 'weekly',
      hasFullWeeks: true,
      hasFullArtistDist: true,
      hasTrackDetail,
      asOf,
    },
    radarTrace,
  };
}

export function computeCachedWeeklyMusicalEras(
  cacheKey: string,
  weeks: EraWeekInput[],
): MusicalErasResult {
  const hit = eraCache.get(cacheKey);
  if (hit) return hit;
  const result = segmentWeeklyMusicalEras(weeks);
  if (eraCache.size >= ERA_CACHE_MAX) {
    const firstKey = eraCache.keys().next().value;
    if (firstKey !== undefined) eraCache.delete(firstKey);
  }
  eraCache.set(cacheKey, result);
  return result;
}

export function computeCachedMusicalEras(
  cacheKey: string,
  months: EraMonthInput[],
  config?: EraSegmentationConfig,
): MusicalErasResult {
  const hit = eraCache.get(cacheKey);
  if (hit) return hit;
  const result = segmentMusicalEras(months, config);
  if (eraCache.size >= ERA_CACHE_MAX) {
    const firstKey = eraCache.keys().next().value;
    if (firstKey !== undefined) eraCache.delete(firstKey);
  }
  eraCache.set(cacheKey, result);
  return result;
}

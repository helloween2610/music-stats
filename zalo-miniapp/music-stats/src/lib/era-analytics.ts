import {
  formatDateRangeVn,
  totalVariationDistance,
  type EraBoundaryTrace,
  type EraSegment,
  type EraWeekInput,
  type MusicalErasResult,
} from './musical-eras';

function normArtist(name: string): string {
  return String(name || '').normalize('NFC').trim();
}

function addDaysYmd(ymd: string, days: number): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return ymd;
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

function daysBetweenYmd(a: string, b: string): number {
  const ma = Date.parse(`${a}T00:00:00Z`);
  const mb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ma) || !Number.isFinite(mb)) return 0;
  return Math.round((mb - ma) / 86400000);
}

function chooseMetric(weeks: EraWeekInput[]): 'duration' | 'plays' {
  if (!weeks.length) return 'plays';
  const allHaveDur = weeks.every(w => {
    const d = w.artists.reduce((s, a) => s + (a.durationSeconds || 0), 0);
    return d > 0;
  });
  return allHaveDur ? 'duration' : 'plays';
}

function weekArtistDistribution(
  weeks: EraWeekInput[],
  metric: 'duration' | 'plays',
): { dist: Map<string, number>; totals: Map<string, number>; grandTotal: number } {
  const totals = new Map<string, number>();
  let grandTotal = 0;
  for (const w of weeks) {
    for (const a of w.artists) {
      const name = normArtist(a.artist);
      const val = metric === 'duration' ? (a.durationSeconds || 0) : (a.plays || 0);
      if (!name || !(val > 0)) continue;
      totals.set(name, (totals.get(name) || 0) + val);
      grandTotal += val;
    }
  }
  const dist = new Map<string, number>();
  if (grandTotal > 0) {
    for (const [k, v] of totals) dist.set(k, v / grandTotal);
  }
  return { dist, totals, grandTotal };
}

function formatShortDate(ymd: string): string {
  const [y, m, d] = ymd.split('-');
  if (!y || !m || !d) return ymd;
  return `${Number(d)}/${Number(m)}`;
}

// ---------------------------------------------------------------------------
// F33 · Era Lifecycle — Vòng đời kỷ nguyên
// ---------------------------------------------------------------------------

export interface EraLifecyclePoint {
  week: string;
  startDate: string;
  endDate: string;
  shortLabel: string;
  dateRangeLabel: string;
  missing: boolean;
  provisional: boolean;
  sharePct: number | null;
  artistPlays: number;
  artistDurationSeconds: number;
  totalPlays: number;
  totalDurationSeconds: number;
  activeDays: number;
}

export interface EraLifecyclePhases {
  insufficientForPhases: boolean;
  alreadyLeadingAtStart: boolean;
  emergenceWeek?: string;
  peakWeek?: string;
  peakSharePct?: number;
  tiedPeakCount: number;
  peakLabel: string;
  rise?: { startWeek: string; endWeek: string; gainPct: number };
  decline?: { startWeek: string; endWeek: string; dropPct: number };
}

export interface EraLifecycleSeries {
  artist: string;
  isCoHeadliner: boolean;
  points: EraLifecyclePoint[];
  phases: EraLifecyclePhases;
}

export interface EraLifecycleResult {
  available: boolean;
  unavailableReason?: string;
  metric: 'duration' | 'plays';
  metricLabel: string;
  ongoing: boolean;
  completeWeekCount: number;
  series: EraLifecycleSeries[];
}

export function detectLifecyclePhases(
  points: EraLifecyclePoint[],
  opts: { ongoing: boolean; hadZeroBeforeEra: boolean; leadAtStart: boolean },
): EraLifecyclePhases {
  // Only finalized, non-missing weeks participate in phase classification
  const completeIndices: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p.missing && !p.provisional && p.sharePct !== null) {
      completeIndices.push(i);
    }
  }

  if (completeIndices.length === 0) {
    return {
      insufficientForPhases: true,
      alreadyLeadingAtStart: opts.leadAtStart,
      tiedPeakCount: 0,
      peakLabel: 'Chưa đủ dữ liệu tuần',
    };
  }

  // Peak among complete weeks (tie → first week + count)
  let maxVal = -1;
  for (const idx of completeIndices) {
    const s = points[idx].sharePct!;
    if (s > maxVal) maxVal = s;
  }
  const peakIndices = completeIndices.filter(idx => Math.abs(points[idx].sharePct! - maxVal) < 1e-6);
  const peakIdx = peakIndices[0];
  const peakPoint = points[peakIdx];

  const insufficientForPhases = completeIndices.length < 3;
  const peakLabel = opts.ongoing
    ? 'Đỉnh tạm thời'
    : insufficientForPhases
      ? 'Cao nhất đã ghi nhận'
      : 'Đỉnh kỷ nguyên';

  if (insufficientForPhases) {
    return {
      insufficientForPhases: true,
      alreadyLeadingAtStart: opts.leadAtStart,
      peakWeek: peakPoint.week,
      peakSharePct: Math.round(maxVal * 10) / 10,
      tiedPeakCount: peakIndices.length,
      peakLabel,
    };
  }

  // Emergence: first observed week with s > 0 before Peak, ONLY if earlier evidence confirms 0 before it
  let emergenceWeek: string | undefined;
  if (!opts.leadAtStart) {
    let seenZero = opts.hadZeroBeforeEra;
    for (let i = 0; i < peakIdx; i++) {
      const p = points[i];
      if (p.missing || p.provisional || p.sharePct === null) continue;
      if (p.sharePct <= 0) {
        seenZero = true;
      } else if (seenZero) {
        emergenceWeek = p.week;
        break;
      }
    }
  }

  // Helper to get contiguous runs of complete non-missing points (missing breaks streak!)
  const contiguousRuns: number[][] = [];
  let curRun: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p.missing && !p.provisional && p.sharePct !== null) {
      curRun.push(i);
    } else if (curRun.length) {
      contiguousRuns.push(curRun);
      curRun = [];
    }
  }
  if (curRun.length) contiguousRuns.push(curRun);

  // Rise: >= 2 consecutive increasing steps ending at or before Peak, total gain >= 10 pp.
  // Pick the rise segment closest to Peak.
  let bestRise: { startIdx: number; endIdx: number; gainPct: number } | undefined;
  for (const run of contiguousRuns) {
    const clipped = run.filter(idx => idx <= peakIdx);
    if (clipped.length < 3) continue;
    let segStart = 0;
    while (segStart < clipped.length - 1) {
      let segEnd = segStart;
      while (
        segEnd + 1 < clipped.length &&
        points[clipped[segEnd + 1]].sharePct! > points[clipped[segEnd]].sharePct!
      ) {
        segEnd++;
      }
      const steps = segEnd - segStart;
      if (steps >= 2) {
        const gain = points[clipped[segEnd]].sharePct! - points[clipped[segStart]].sharePct!;
        if (gain >= 10 - 1e-6) {
          if (!bestRise || clipped[segEnd] >= bestRise.endIdx) {
            bestRise = {
              startIdx: clipped[segStart],
              endIdx: clipped[segEnd],
              gainPct: Math.round(gain * 10) / 10,
            };
          }
        }
      }
      segStart = segEnd > segStart ? segEnd : segStart + 1;
    }
  }

  // Decline: >= 2 consecutive decreasing steps starting at or after Peak, total drop >= 10 pp.
  // Pick the first decline segment after Peak.
  let firstDecline: { startIdx: number; endIdx: number; dropPct: number } | undefined;
  for (const run of contiguousRuns) {
    const clipped = run.filter(idx => idx >= peakIdx);
    if (clipped.length < 3) continue;
    let segStart = 0;
    while (segStart < clipped.length - 1) {
      let segEnd = segStart;
      while (
        segEnd + 1 < clipped.length &&
        points[clipped[segEnd + 1]].sharePct! < points[clipped[segEnd]].sharePct!
      ) {
        segEnd++;
      }
      const steps = segEnd - segStart;
      if (steps >= 2) {
        const drop = points[clipped[segStart]].sharePct! - points[clipped[segEnd]].sharePct!;
        if (drop >= 10 - 1e-6) {
          firstDecline = {
            startIdx: clipped[segStart],
            endIdx: clipped[segEnd],
            dropPct: Math.round(drop * 10) / 10,
          };
          break;
        }
      }
      segStart = segEnd > segStart ? segEnd : segStart + 1;
    }
    if (firstDecline) break;
  }

  return {
    insufficientForPhases: false,
    alreadyLeadingAtStart: opts.leadAtStart,
    emergenceWeek,
    peakWeek: peakPoint.week,
    peakSharePct: Math.round(maxVal * 10) / 10,
    tiedPeakCount: peakIndices.length,
    peakLabel,
    rise: bestRise
      ? {
          startWeek: points[bestRise.startIdx].week,
          endWeek: points[bestRise.endIdx].week,
          gainPct: bestRise.gainPct,
        }
      : undefined,
    decline: firstDecline
      ? {
          startWeek: points[firstDecline.startIdx].week,
          endWeek: points[firstDecline.endIdx].week,
          dropPct: firstDecline.dropPct,
        }
      : undefined,
  };
}

export function computeEraLifecycle(
  segment: EraSegment,
  allWeeks: EraWeekInput[],
  coHeadliner?: string,
): EraLifecycleResult {
  const segWeeks = segment.rawWeeks || [];
  if (!segWeeks.length) {
    return {
      available: false,
      unavailableReason: 'Thiếu dữ liệu tuần cho kỷ nguyên này.',
      metric: 'plays',
      metricLabel: 'Lượt phát',
      ongoing: !!segment.ongoing,
      completeWeekCount: 0,
      series: [],
    };
  }

  const headliner = segment.topArtists[0]?.artist;
  if (!headliner) {
    return {
      available: false,
      unavailableReason: 'Không xác định được nghệ sĩ dẫn đầu.',
      metric: 'plays',
      metricLabel: 'Lượt phát',
      ongoing: !!segment.ongoing,
      completeWeekCount: 0,
      series: [],
    };
  }

  const metric = chooseMetric(segWeeks);
  const weekByKey = new Map<string, EraWeekInput>();
  for (const w of segWeeks) weekByKey.set(w.week, w);

  // Build full calendar-week grid between first and last week (explicitly marking missing weeks!)
  const firstWeek = segWeeks[0].week;
  const lastWeek = segWeeks[segWeeks.length - 1].week;
  const gridWeeks: string[] = [];
  let cursor = firstWeek;
  let guard = 0;
  while (cursor <= lastWeek && guard < 260) {
    gridWeeks.push(cursor);
    cursor = addDaysYmd(cursor, 7);
    guard++;
  }

  // Check prior week in allWeeks to know if artist had 0 before Era started
  const priorWeeks = allWeeks.filter(w => w.week < firstWeek).slice(-2);

  const targets = [{ artist: headliner, isCoHeadliner: false }];
  if (coHeadliner && coHeadliner.toLowerCase() !== headliner.toLowerCase()) {
    targets.push({ artist: coHeadliner, isCoHeadliner: true });
  }

  const firstWeekDist = weekArtistDistribution([segWeeks[0]], metric).dist;
  let firstWeekLeader = '';
  let firstWeekMax = -1;
  for (const [k, v] of firstWeekDist) {
    if (v > firstWeekMax) { firstWeekMax = v; firstWeekLeader = k; }
  }

  const completeWeekCount = segWeeks.filter(w => !w.provisional).length;

  const series: EraLifecycleSeries[] = targets.map(t => {
    const key = normArtist(t.artist).toLowerCase();
    const points: EraLifecyclePoint[] = gridWeeks.map(wk => {
      const w = weekByKey.get(wk);
      if (!w) {
        const end = addDaysYmd(wk, 6);
        return {
          week: wk,
          startDate: wk,
          endDate: end,
          shortLabel: formatShortDate(wk),
          dateRangeLabel: formatDateRangeVn(wk, end),
          missing: true,
          provisional: false,
          sharePct: null,
          artistPlays: 0,
          artistDurationSeconds: 0,
          totalPlays: 0,
          totalDurationSeconds: 0,
          activeDays: 0,
        };
      }
      const { dist } = weekArtistDistribution([w], metric);
      let share = 0;
      let aPlays = 0;
      let aDur = 0;
      for (const a of w.artists) {
        if (normArtist(a.artist).toLowerCase() === key) {
          aPlays += a.plays || 0;
          aDur += a.durationSeconds || 0;
        }
      }
      for (const [k, v] of dist) {
        if (k.toLowerCase() === key) { share = v * 100; break; }
      }
      return {
        week: w.week,
        startDate: w.startDate || w.week,
        endDate: w.endDate || addDaysYmd(w.week, 6),
        shortLabel: formatShortDate(w.startDate || w.week),
        dateRangeLabel: formatDateRangeVn(w.startDate || w.week, w.endDate || w.week),
        missing: false,
        provisional: !!w.provisional,
        sharePct: Math.round(share * 10) / 10,
        artistPlays: Math.round(aPlays),
        artistDurationSeconds: Math.round(aDur),
        totalPlays: Math.round(w.totalPlays || 0),
        totalDurationSeconds: Math.round(w.durationSeconds || 0),
        activeDays: w.activeDays || 0,
      };
    });

    const hadZeroBeforeEra =
      priorWeeks.length > 0 &&
      priorWeeks.some(pw => !pw.artists.some(a => normArtist(a.artist).toLowerCase() === key && a.plays > 0));
    const leadAtStart = firstWeekLeader.toLowerCase() === key;

    const phases = detectLifecyclePhases(points, {
      ongoing: !!segment.ongoing,
      hadZeroBeforeEra,
      leadAtStart,
    });

    return {
      artist: t.artist,
      isCoHeadliner: t.isCoHeadliner,
      points,
      phases,
    };
  });

  return {
    available: true,
    metric,
    metricLabel: metric === 'duration' ? 'Thời lượng nghe' : 'Lượt phát',
    ongoing: !!segment.ongoing,
    completeWeekCount,
    series,
  };
}

// ---------------------------------------------------------------------------
// F37 · Era Transition Analysis — Giải thích chuyển giao
// ---------------------------------------------------------------------------

export interface EraTransitionArtistDelta {
  artist: string;
  prevPct: number;
  nextPct: number;
  deltaPct: number;
}

export interface EraTransitionResult {
  available: boolean;
  unavailableReason?: string;
  prevEraId: string;
  nextEraId: string;
  prevLabel: string;
  nextLabel: string;
  prevHeadliner: string;
  nextHeadliner: string;
  windowWeeks: number;
  prevWindowRange: string;
  nextWindowRange: string;
  metric: 'duration' | 'plays';
  metricLabel: string;
  tvd: number;
  v6Decision?: EraBoundaryTrace;
  interveningTransitions: Array<{
    id: string;
    artist: string;
    period: string;
    plays: number;
    activeDays: number;
  }>;
  topRisers: EraTransitionArtistDelta[];
  topFallers: EraTransitionArtistDelta[];
  retainedTop10: string[];
  firstRecordedTrack?: { title: string; artist: string; week: string };
  topAlbumInWindow?: { album: string; artist: string; valueLabel: string };
  labels: {
    speed?: 'Sudden Shift' | 'Gradual Shift';
    history?: 'Return';
    structure?: 'Expansion' | 'Replacement';
  };
}

export function findPreviousComparableEra(
  targetEra: EraSegment,
  allSegments: EraSegment[],
): EraSegment | undefined {
  const idx = allSegments.findIndex(s => s.id === targetEra.id);
  if (idx <= 0) return undefined;
  for (let i = idx - 1; i >= 0; i--) {
    const cand = allSegments[i];
    if (cand.kind === 'era') {
      if (
        targetEra.chainIndex !== undefined &&
        cand.chainIndex !== undefined &&
        cand.chainIndex !== targetEra.chainIndex
      ) {
        return undefined; // Separated by >14-day v6 gap
      }
      return cand;
    }
  }
  return undefined;
}

export function computeEraTransitionAnalysis(
  prevEra: EraSegment,
  nextEra: EraSegment,
  allSegments: EraSegment[],
): EraTransitionResult {
  const prevHeadliner = prevEra.topArtists[0]?.artist || prevEra.defaultLabel;
  const nextHeadliner = nextEra.topArtists[0]?.artist || nextEra.defaultLabel;

  const baseEmpty: EraTransitionResult = {
    available: false,
    prevEraId: prevEra.id,
    nextEraId: nextEra.id,
    prevLabel: prevEra.defaultLabel,
    nextLabel: nextEra.defaultLabel,
    prevHeadliner,
    nextHeadliner,
    windowWeeks: 0,
    prevWindowRange: '',
    nextWindowRange: '',
    metric: 'plays',
    metricLabel: 'Lượt phát',
    tvd: 0,
    interveningTransitions: [],
    topRisers: [],
    topFallers: [],
    retainedTop10: [],
    labels: {},
  };

  if (
    prevEra.chainIndex !== undefined &&
    nextEra.chainIndex !== undefined &&
    prevEra.chainIndex !== nextEra.chainIndex
  ) {
    return {
      ...baseEmpty,
      unavailableReason: 'Hai kỷ nguyên bị ngăn cách bởi khoảng trống dữ liệu (> 14 ngày), không so sánh chuyển giao trực tiếp.',
    };
  }

  const prevComplete = (prevEra.rawWeeks || []).filter(w => !w.provisional);
  const nextComplete = (nextEra.rawWeeks || []).filter(w => !w.provisional);
  const nextUsable = nextComplete.length > 0 ? nextComplete : (nextEra.rawWeeks || []);

  if (!prevComplete.length || !nextUsable.length) {
    return {
      ...baseEmpty,
      unavailableReason: 'Thiếu dữ liệu tuần để so sánh chuyển giao.',
    };
  }

  const k = Math.min(3, prevComplete.length, nextUsable.length);
  const prevWindow = prevComplete.slice(-k);
  const nextWindow = nextUsable.slice(0, k);
  const metric = chooseMetric([...prevWindow, ...nextWindow]);

  const prevAgg = weekArtistDistribution(prevWindow, metric);
  const nextAgg = weekArtistDistribution(nextWindow, metric);
  const tvd = totalVariationDistance(prevAgg.dist, nextAgg.dist);

  const allArtists = new Set<string>([...prevAgg.dist.keys(), ...nextAgg.dist.keys()]);
  const deltas: EraTransitionArtistDelta[] = [];
  for (const artist of allArtists) {
    const p = (prevAgg.dist.get(artist) || 0) * 100;
    const q = (nextAgg.dist.get(artist) || 0) * 100;
    const delta = q - p;
    deltas.push({
      artist,
      prevPct: Math.round(p * 10) / 10,
      nextPct: Math.round(q * 10) / 10,
      deltaPct: Math.round(delta * 10) / 10,
    });
  }

  const topRisers = deltas
    .filter(d => d.deltaPct > 0.4)
    .sort((a, b) => b.deltaPct - a.deltaPct)
    .slice(0, 3);
  const topFallers = deltas
    .filter(d => d.deltaPct < -0.4)
    .sort((a, b) => a.deltaPct - b.deltaPct)
    .slice(0, 3);

  const prevTop10Set = new Set(prevEra.topArtists.slice(0, 10).map(a => normArtist(a.artist)));
  const retainedTop10 = nextEra.topArtists
    .slice(0, 10)
    .map(a => normArtist(a.artist))
    .filter(a => prevTop10Set.has(a));

  // Intervening transitions between prevEra and nextEra (displayed separately, never mixed into windows)
  const prevIdx = allSegments.findIndex(s => s.id === prevEra.id);
  const nextIdx = allSegments.findIndex(s => s.id === nextEra.id);
  const interveningTransitions: EraTransitionResult['interveningTransitions'] = [];
  if (prevIdx >= 0 && nextIdx > prevIdx + 1) {
    for (let i = prevIdx + 1; i < nextIdx; i++) {
      const s = allSegments[i];
      if (s.kind === 'transition') {
        const artist = s.topArtists[0]?.artist || s.defaultLabel;
        const period = s.defaultLabel.includes(' · ')
          ? s.defaultLabel.split(' · ').slice(1).join(' · ')
          : formatDateRangeVn(s.startDate || s.startMonth, s.endDate || s.endMonth);
        interveningTransitions.push({
          id: s.id,
          artist,
          period,
          plays: Math.round(s.topArtists[0]?.plays || s.totalPlays),
          activeDays: s.activeDays,
        });
      }
    }
  }

  // First recorded track & top album of new Headliner in nextWindow (descriptive only)
  const nextHeadKey = normArtist(nextHeadliner).toLowerCase();
  let firstRecordedTrack: EraTransitionResult['firstRecordedTrack'];
  const albumScores = new Map<string, { album: string; artist: string; plays: number; durationSeconds: number }>();

  for (const w of nextWindow) {
    if (!firstRecordedTrack && Array.isArray(w.songs)) {
      const hit = w.songs.find(s => normArtist(s.artist).toLowerCase() === nextHeadKey);
      if (hit) {
        firstRecordedTrack = { title: hit.title, artist: hit.artist, week: w.week };
      }
    }
    for (const al of w.albums || []) {
      if (normArtist(al.artist).toLowerCase() !== nextHeadKey || !al.album) continue;
      const ak = al.album.trim().toLowerCase();
      const cur = albumScores.get(ak) || { album: al.album, artist: al.artist, plays: 0, durationSeconds: 0 };
      cur.plays += al.plays || 0;
      cur.durationSeconds += al.durationSeconds || 0;
      albumScores.set(ak, cur);
    }
  }

  const bestAlbum = [...albumScores.values()].sort((a, b) =>
    metric === 'duration'
      ? (b.durationSeconds - a.durationSeconds || b.plays - a.plays)
      : (b.plays - a.plays || b.durationSeconds - a.durationSeconds),
  )[0];
  const topAlbumInWindow = bestAlbum
    ? {
        album: bestAlbum.album,
        artist: bestAlbum.artist,
        valueLabel:
          metric === 'duration' && bestAlbum.durationSeconds > 0
            ? `${Math.max(1, Math.round(bestAlbum.durationSeconds / 3600))}h`
            : `${Math.round(bestAlbum.plays)}x`,
      }
    : undefined;

  // Explanatory labels (max 1 per axis)
  const labels: EraTransitionResult['labels'] = {};

  // 1) Speed axis (only when k >= 2 so there is enough context)
  if (k >= 2) {
    const lastPrevW = prevWindow[prevWindow.length - 1];
    const firstNextW = nextWindow[0];
    const boundaryGap = daysBetweenYmd(lastPrevW.week, firstNextW.week);
    const boundaryTvd = totalVariationDistance(
      weekArtistDistribution([lastPrevW], metric).dist,
      weekArtistDistribution([firstNextW], metric).dist,
    );
    if (boundaryGap <= 7 && boundaryTvd >= 0.55) {
      labels.speed = 'Sudden Shift';
    } else {
      // Check gradual shift: new Headliner share increases across >= 2 consecutive weekly steps, total >= 15 pp
      const combined = [...prevWindow, ...nextWindow];
      const shares = combined.map(w => {
        const d = weekArtistDistribution([w], metric).dist;
        for (const [artist, val] of d) {
          if (artist.toLowerCase() === nextHeadKey) return val * 100;
        }
        return 0;
      });
      let isGradual = false;
      for (let s = 0; s < shares.length - 2; s++) {
        let e = s;
        while (e + 1 < shares.length && shares[e + 1] > shares[e]) e++;
        if (e - s >= 2 && shares[e] - shares[s] >= 15 - 1e-6) {
          isGradual = true;
          break;
        }
      }
      if (isGradual) labels.speed = 'Gradual Shift';
    }
  }

  // 2) History axis: Return if new Headliner led an earlier verified Era (not prevEra)
  if (prevIdx > 0) {
    const prevEraLeadKey = normArtist(prevHeadliner).toLowerCase();
    if (nextHeadKey !== prevEraLeadKey) {
      const ledEarlier = allSegments.slice(0, prevIdx).some(s => {
        if (s.kind !== 'era') return false;
        const lead = normArtist(s.topArtists[0]?.artist || '').toLowerCase();
        const second = s.topArtists[1];
        const isCo =
          second &&
          normArtist(second.artist).toLowerCase() === nextHeadKey &&
          (s.topArtists[0]?.durationSeconds || 0) > 0 &&
          (second.durationSeconds || 0) > 0 &&
          Math.abs((s.topArtists[0].durationSeconds || 0) - (second.durationSeconds || 0)) <= 3 * 3600;
        return lead === nextHeadKey || !!isCo;
      });
      if (ledEarlier) labels.history = 'Return';
    }
  }

  // 3) Structure axis: Expansion vs Replacement
  const prevHeadKey = normArtist(prevHeadliner).toLowerCase();
  let oldInPrev = 0;
  let oldInNext = 0;
  for (const [artist, val] of prevAgg.dist) {
    if (artist.toLowerCase() === prevHeadKey) oldInPrev = val * 100;
  }
  for (const [artist, val] of nextAgg.dist) {
    if (artist.toLowerCase() === prevHeadKey) oldInNext = val * 100;
  }
  const count5Prev = [...prevAgg.dist.values()].filter(v => v >= 0.05).length;
  const count5Next = [...nextAgg.dist.values()].filter(v => v >= 0.05).length;

  if (oldInPrev - oldInNext >= 20 - 1e-6 && oldInNext < 10) {
    labels.structure = 'Replacement';
  } else if (oldInNext >= 20 && count5Next > count5Prev) {
    labels.structure = 'Expansion';
  }

  return {
    available: true,
    prevEraId: prevEra.id,
    nextEraId: nextEra.id,
    prevLabel: prevEra.defaultLabel,
    nextLabel: nextEra.defaultLabel,
    prevHeadliner,
    nextHeadliner,
    windowWeeks: k,
    prevWindowRange: formatDateRangeVn(
      prevWindow[0].startDate || prevWindow[0].week,
      prevWindow[prevWindow.length - 1].endDate || prevWindow[prevWindow.length - 1].week,
    ),
    nextWindowRange: formatDateRangeVn(
      nextWindow[0].startDate || nextWindow[0].week,
      nextWindow[nextWindow.length - 1].endDate || nextWindow[nextWindow.length - 1].week,
    ),
    metric,
    metricLabel: metric === 'duration' ? 'Thời lượng nghe' : 'Lượt phát',
    tvd: Math.round(tvd * 1000) / 1000,
    v6Decision: nextEra.boundaryTrace,
    interveningTransitions,
    topRisers,
    topFallers,
    retainedTop10,
    firstRecordedTrack,
    topAlbumInWindow,
    labels,
  };
}

// ---------------------------------------------------------------------------
// F48 · Next Era Radar — Tín hiệu thay đổi hiện tại
// ---------------------------------------------------------------------------

export type RadarStatus =
  | 'Awaiting Confirmation'
  | 'Shifting'
  | 'Challenging'
  | 'Emerging'
  | 'Stable';

export interface RadarChallenger {
  artist: string;
  latestSharePct: number;
  refSharePct: number;
  deltaPct: number;
  gapToLeaderPct: number;
  latestPlays: number;
}

export interface NextEraRadarResult {
  available: boolean;
  unavailableReason?: string;
  status: RadarStatus;
  statusLabelVi: string;
  anchorEraId?: string;
  anchorHeadliner: string;
  anchorSharePct: number;
  latestWeek: string;
  latestWeekRange: string;
  isProvisionalPreview: boolean;
  observedDays: number;
  refWeekCount: number;
  tvdToRef: number;
  metric: 'duration' | 'plays';
  challengers: RadarChallenger[];
}

const STATUS_LABELS_VI: Record<RadarStatus, string> = {
  'Awaiting Confirmation': 'Chờ xác nhận',
  Shifting: 'Dịch chuyển',
  Challenging: 'Bám sát',
  Emerging: 'Đang nổi',
  Stable: 'Ổn định',
};

export function computeNextEraRadar(
  result: MusicalErasResult,
  allWeeks: EraWeekInput[],
): NextEraRadarResult {
  const empty = (reason: string): NextEraRadarResult => ({
    available: false,
    unavailableReason: reason,
    status: 'Stable',
    statusLabelVi: STATUS_LABELS_VI.Stable,
    anchorHeadliner: '',
    anchorSharePct: 0,
    latestWeek: '',
    latestWeekRange: '',
    isProvisionalPreview: false,
    observedDays: 0,
    refWeekCount: 0,
    tvdToRef: 0,
    metric: 'plays',
    challengers: [],
  });

  if (result.capabilities && !result.capabilities.hasFullWeeks) {
    return empty('Thiếu dữ liệu tuần để theo dõi tín hiệu chuyển kỷ nguyên.');
  }

  const eligibleWeeks = [...allWeeks]
    .filter(w => w && /^\d{4}-\d{2}-\d{2}$/.test(w.week) && w.totalPlays >= 5 && w.activeDays >= 1)
    .sort((a, b) => a.week.localeCompare(b.week));

  if (eligibleWeeks.length < 2) {
    return empty('Chưa đủ tuần tham chiếu gần đây.');
  }

  // Locate the latest Era (ongoing or immediately preceding a trailing provisional/transition)
  const latestEra = [...result.segments].reverse().find(s => s.kind === 'era');
  if (!latestEra) return empty('Chưa có kỷ nguyên nào để đối chiếu.');

  const latestWeek = eligibleWeeks[eligibleWeeks.length - 1];
  const prevEligible = eligibleWeeks.slice(0, -1);

  // Reference window: up to 3 completed valid weeks immediately before latestWeek without >14d gap
  const refWeeks: EraWeekInput[] = [];
  let cursorWeek = latestWeek.week;
  for (let i = prevEligible.length - 1; i >= 0 && refWeeks.length < 3; i--) {
    const w = prevEligible[i];
    if (w.provisional) continue;
    const gap = daysBetweenYmd(w.week, cursorWeek);
    if (gap > 14) break;
    refWeeks.unshift(w);
    cursorWeek = w.week;
  }

  if (refWeeks.length === 0) {
    return empty('Thiếu tuần tham chiếu liền trước (khoảng trống > 14 ngày).');
  }

  const metric = chooseMetric([...refWeeks, latestWeek]);
  const refAgg = weekArtistDistribution(refWeeks, metric);
  const latestAgg = weekArtistDistribution([latestWeek], metric);
  const tvdToRef = totalVariationDistance(refAgg.dist, latestAgg.dist);

  const anchorHeadliner = latestEra.topArtists[0]?.artist || '';
  const anchorSecond = latestEra.topArtists[1];
  const hasCoHeadliner =
    !!anchorSecond?.artist &&
    (latestEra.topArtists[0]?.durationSeconds || 0) > 0 &&
    (anchorSecond.durationSeconds || 0) > 0 &&
    Math.abs((latestEra.topArtists[0].durationSeconds || 0) - (anchorSecond.durationSeconds || 0)) <= 3 * 3600;
  const anchorKeys = new Set<string>([normArtist(anchorHeadliner).toLowerCase()]);
  if (hasCoHeadliner && anchorSecond) anchorKeys.add(normArtist(anchorSecond.artist).toLowerCase());

  // Anchor share in latestWeek (max among headliner/co-headliner)
  let anchorSharePct = 0;
  for (const [artist, val] of latestAgg.dist) {
    if (anchorKeys.has(artist.toLowerCase())) {
      anchorSharePct = Math.max(anchorSharePct, val * 100);
    }
  }

  // Overall top artist in latestWeek
  let latestLeadArtist = '';
  let latestLeadPct = 0;
  for (const [artist, val] of latestAgg.dist) {
    if (val * 100 > latestLeadPct) {
      latestLeadPct = val * 100;
      latestLeadArtist = artist;
    }
  }

  const playsInLatest = new Map<string, number>();
  for (const a of latestWeek.artists) {
    const k = normArtist(a.artist).toLowerCase();
    playsInLatest.set(k, (playsInLatest.get(k) || 0) + (a.plays || 0));
  }

  // Challengers: up to 3 artists outside current Headliner(s)
  const challengers: RadarChallenger[] = [];
  for (const [artist, val] of latestAgg.dist) {
    const k = artist.toLowerCase();
    if (anchorKeys.has(k)) continue;
    const latestPct = val * 100;
    let refPct = 0;
    for (const [ra, rv] of refAgg.dist) {
      if (ra.toLowerCase() === k) { refPct = rv * 100; break; }
    }
    const deltaPct = latestPct - refPct;
    const gapToLeaderPct = Math.max(0, anchorSharePct - latestPct);
    challengers.push({
      artist,
      latestSharePct: Math.round(latestPct * 10) / 10,
      refSharePct: Math.round(refPct * 10) / 10,
      deltaPct: Math.round(deltaPct * 10) / 10,
      gapToLeaderPct: Math.round(gapToLeaderPct * 10) / 10,
      latestPlays: Math.round(playsInLatest.get(k) || 0),
    });
  }
  challengers.sort((a, b) => b.latestSharePct - a.latestSharePct || b.deltaPct - a.deltaPct);
  const topChallengers = challengers.slice(0, 3);

  // 5-level priority status strictly matching spec section 11
  let status: RadarStatus = 'Stable';
  if (result.radarTrace?.awaitingConfirmation) {
    status = 'Awaiting Confirmation';
  } else if (
    latestLeadArtist &&
    !anchorKeys.has(latestLeadArtist.toLowerCase()) &&
    tvdToRef >= 0.4
  ) {
    status = 'Shifting';
  } else if (
    topChallengers.some(c => c.latestSharePct >= 20 && anchorSharePct - c.latestSharePct <= 5)
  ) {
    status = 'Challenging';
  } else if (
    topChallengers.some(c => c.latestSharePct >= 15 && c.deltaPct >= 10 && c.latestPlays >= 5)
  ) {
    status = 'Emerging';
  }

  return {
    available: true,
    status,
    statusLabelVi: STATUS_LABELS_VI[status],
    anchorEraId: latestEra.id,
    anchorHeadliner: hasCoHeadliner && anchorSecond ? `${anchorHeadliner} & ${anchorSecond.artist}` : anchorHeadliner,
    anchorSharePct: Math.round(anchorSharePct * 10) / 10,
    latestWeek: latestWeek.week,
    latestWeekRange: formatDateRangeVn(latestWeek.startDate || latestWeek.week, latestWeek.endDate || latestWeek.week),
    isProvisionalPreview: !!latestWeek.provisional,
    observedDays: latestWeek.activeDays || 0,
    refWeekCount: refWeeks.length,
    tvdToRef: Math.round(tvdToRef * 1000) / 1000,
    metric,
    challengers: topChallengers,
  };
}

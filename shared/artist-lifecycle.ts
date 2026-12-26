export const ARTIST_LIFECYCLE_FORMULA_VERSION = 'f61-artist-lifecycle-v1';

export type ArtistLifecycleState =
  | 'dormant'
  | 'comeback'
  | 'dominance'
  | 'golden_age'
  | 'breakthrough'
  | 'discovery'
  | 'decline'
  | 'steady'
  | 'unclassified';

export interface ArtistTrackDayPoint {
  date: string; // YYYY-MM-DD
  trackKey: string;
  plays: number;
}

export interface GlobalDayPoint {
  date: string; // YYYY-MM-DD
  plays: number;
}

export interface ArtistLifecycleSnapshot {
  state: ArtistLifecycleState;
  label: string;
  asOf: string;
  n: number; // W30 plays
  p: number; // P30 plays
  a: number; // W30 distinct active days
  g: number; // days since last play
  distinctTracksW30: number;
  globalW30: number;
  shareW30: number; // 0..1
  firstPlayDate: string;
  lastPlayDate: string;
  maxW30UpToDate: number;
  reason: string;
  anchorDate: string;
}

export interface ArtistLifecycleInterval {
  state: ArtistLifecycleState;
  label: string;
  startDate: string;
  endDate: string;
  days: number;
  playsInInterval: number;
  endW30: number;
  endP30: number;
  endActiveDays: number;
  endDistinctTracks: number;
  endShareW30: number;
  reason: string;
  anchorDate: string;
}

export interface ArtistLifecycleTimeline {
  formulaVersion: string;
  asOf: string;
  current: ArtistLifecycleSnapshot | null;
  intervals: ArtistLifecycleInterval[];
  peakPeriodCount: number;
  firstPlayDate: string | null;
  lastPlayDate: string | null;
}

export interface ArtistLifecycleOptions {
  baselinePlays?: number;
  globalDailyPlays?: GlobalDayPoint[];
}

export const ARTIST_LIFECYCLE_META: Record<
  ArtistLifecycleState,
  { label: string; shortLabel: string; order: number; color: string }
> = {
  dominance: { label: 'Thống trị', shortLabel: 'Thống trị', order: 1, color: '#f5b841' },
  golden_age: { label: 'Hoàng kim', shortLabel: 'Hoàng kim', order: 2, color: '#f2df9b' },
  breakthrough: { label: 'Bứt phá', shortLabel: 'Bứt phá', order: 3, color: '#6ee7a8' },
  comeback: { label: 'Tái xuất', shortLabel: 'Tái xuất', order: 4, color: '#f29bc5' },
  discovery: { label: 'Khám phá', shortLabel: 'Khám phá', order: 5, color: '#7dd3fc' },
  steady: { label: 'Duy trì', shortLabel: 'Duy trì', order: 6, color: '#cbd5e1' },
  decline: { label: 'Hạ nhiệt', shortLabel: 'Hạ nhiệt', order: 7, color: '#fdba74' },
  dormant: { label: 'Ngủ đông', shortLabel: 'Ngủ đông', order: 8, color: '#94a3b8' },
  unclassified: { label: 'Chưa phân loại', shortLabel: 'Khác', order: 9, color: '#64748b' },
};

interface DayAgg {
  date: string;
  dayNum: number;
  plays: number;
  tracks: Map<string, number>;
}

interface ComebackAnchor {
  returnDate: string;
  returnDayNum: number;
  gapDays: number;
  playsBeforeGap: number;
}

function aggregateByDay(points: ArtistTrackDayPoint[], asOf: string): DayAgg[] {
  const byDate = new Map<string, DayAgg>();
  for (const pt of points) {
    if (!pt.date || pt.date > asOf || !(pt.plays > 0)) continue;
    let agg = byDate.get(pt.date);
    if (!agg) {
      agg = {
        date: pt.date,
        dayNum: Math.floor(Date.parse(`${pt.date}T00:00:00Z`) / 86_400_000),
        plays: 0,
        tracks: new Map<string, number>(),
      };
      byDate.set(pt.date, agg);
    }
    agg.plays += pt.plays;
    const tk = pt.trackKey || '__unknown__';
    agg.tracks.set(tk, (agg.tracks.get(tk) || 0) + pt.plays);
  }
  return [...byDate.values()].sort((a, b) => a.dayNum - b.dayNum);
}

function buildGlobalMap(globalDailyPlays: GlobalDayPoint[] | undefined, asOf: string): Array<{ dayNum: number; plays: number }> {
  if (!globalDailyPlays?.length) return [];
  const byDate = new Map<string, number>();
  for (const g of globalDailyPlays) {
    if (!g.date || g.date > asOf || !(g.plays > 0)) continue;
    byDate.set(g.date, (byDate.get(g.date) || 0) + g.plays);
  }
  return [...byDate.entries()]
    .map(([date, plays]) => ({
      dayNum: Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000),
      plays,
    }))
    .sort((a, b) => a.dayNum - b.dayNum);
}

function findComebackAnchors(days: DayAgg[], baselinePlays: number): ComebackAnchor[] {
  const anchors: ComebackAnchor[] = [];
  let cumBefore = Math.max(0, baselinePlays);
  for (let i = 0; i < days.length; i++) {
    if (i > 0) {
      const gap = days[i].dayNum - days[i - 1].dayNum;
      if (gap >= 90 && cumBefore >= 5) {
        anchors.push({
          returnDate: days[i].date,
          returnDayNum: days[i].dayNum,
          gapDays: gap,
          playsBeforeGap: cumBefore,
        });
      }
    }
    cumBefore += days[i].plays;
  }
  return anchors;
}

function classifyArtistDay(params: {
  dayDate: string;
  dayNum: number;
  n: number;
  p: number;
  a: number;
  g: number;
  distinctTracksW30: number;
  globalW30: number;
  firstPlayDate: string;
  firstDayNum: number;
  lastPlayDate: string;
  maxW30UpToDate: number;
  hasBaseline: boolean;
  activeComeback: ComebackAnchor | null;
}): ArtistLifecycleSnapshot {
  const {
    dayDate,
    dayNum,
    n,
    p,
    a,
    g,
    distinctTracksW30,
    globalW30,
    firstPlayDate,
    firstDayNum,
    lastPlayDate,
    maxW30UpToDate,
    hasBaseline,
    activeComeback,
  } = params;

  const shareW30 = globalW30 > 0 ? n / globalW30 : 0;
  const daysSinceFirst = dayNum - firstDayNum;

  let state: ArtistLifecycleState = 'unclassified';
  let reason = `W30: ${n} lượt (${a} ngày · ${distinctTracksW30} bài) · P30: ${p}`;
  let anchorDate = lastPlayDate;

  if (g >= 90) {
    state = 'dormant';
    reason = `Chưa nghe lại ${g} ngày (lần cuối ${lastPlayDate})`;
  } else if (activeComeback && dayNum >= activeComeback.returnDayNum && dayNum - activeComeback.returnDayNum < 14) {
    state = 'comeback';
    reason = `Tái xuất sau ${activeComeback.gapDays} ngày nghỉ (${activeComeback.playsBeforeGap} lượt trước đó)`;
    anchorDate = activeComeback.returnDate;
  } else if (globalW30 >= 30 && shareW30 >= 0.2 && a >= 5) {
    state = 'dominance';
    reason = `Chiếm ${Math.round(shareW30 * 100)}% lượt nghe W30 (${n}/${globalW30} lượt trên ${a} ngày)`;
  } else if (n >= 15 && a >= 6 && distinctTracksW30 >= 3 && n >= 0.8 * maxW30UpToDate) {
    state = 'golden_age';
    reason = `Hoàng kim: ${n} lượt (${a} ngày · ${distinctTracksW30} bài, ≥80% đỉnh W30 ${maxW30UpToDate})`;
  } else if (n >= 8 && n - p >= 5 && distinctTracksW30 >= 2) {
    state = 'breakthrough';
    reason = `Bứt phá W30 ${n} lượt (+${n - p} so với P30 ${p}, ${distinctTracksW30} bài)`;
  } else if (daysSinceFirst >= 0 && daysSinceFirst < 30) {
    state = 'discovery';
    reason = hasBaseline
      ? `Lần đầu ghi nhận chi tiết cách đây ${daysSinceFirst} ngày`
      : `Khám phá mới cách đây ${daysSinceFirst} ngày (${n} lượt · ${distinctTracksW30} bài)`;
    anchorDate = firstPlayDate;
  } else if ((p >= 8 && n <= 0.5 * p) || (g >= 45 && g < 90)) {
    state = 'decline';
    reason = g >= 45 ? `Giảm nhịp — cách lần nghe cuối ${g} ngày` : `Giảm từ ${p} (P30) xuống ${n} (W30)`;
  } else if (n >= 2 && a >= 2) {
    state = 'steady';
    reason = `Duy trì nhịp nghe W30 ${n} lượt trên ${a} ngày (${distinctTracksW30} bài)`;
  }

  return {
    state,
    label: ARTIST_LIFECYCLE_META[state].label,
    asOf: dayDate,
    n,
    p,
    a,
    g,
    distinctTracksW30,
    globalW30,
    shareW30,
    firstPlayDate,
    lastPlayDate,
    maxW30UpToDate,
    reason,
    anchorDate,
  };
}

export function evaluateArtistLifecycleAt(
  points: ArtistTrackDayPoint[],
  asOf: string,
  options: ArtistLifecycleOptions = {},
): ArtistLifecycleSnapshot | null {
  const days = aggregateByDay(points, asOf);
  if (!days.length) return null;

  const baselinePlays = Math.max(0, Number(options.baselinePlays || 0));
  const asOfDayNum = Math.floor(Date.parse(`${asOf}T00:00:00Z`) / 86_400_000);
  const w30Start = asOfDayNum - 29;
  const p30Start = asOfDayNum - 59;
  const p30End = asOfDayNum - 30;

  let n = 0;
  let a = 0;
  let p = 0;
  const tracksW30 = new Set<string>();
  let maxW30 = 0;
  let left = 0;
  let rolling = 0;

  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    rolling += d.plays;
    while (left <= i && days[left].dayNum < d.dayNum - 29) {
      rolling -= days[left].plays;
      left++;
    }
    if (rolling > maxW30) maxW30 = rolling;

    if (d.dayNum >= w30Start && d.dayNum <= asOfDayNum) {
      n += d.plays;
      a += 1;
      for (const tk of d.tracks.keys()) tracksW30.add(tk);
    } else if (d.dayNum >= p30Start && d.dayNum <= p30End) {
      p += d.plays;
    }
  }

  let globalW30 = 0;
  for (const gPt of buildGlobalMap(options.globalDailyPlays, asOf)) {
    if (gPt.dayNum >= w30Start && gPt.dayNum <= asOfDayNum) {
      globalW30 += gPt.plays;
    }
  }

  const comebacks = findComebackAnchors(days, baselinePlays);
  let activeComeback: ComebackAnchor | null = null;
  for (let i = comebacks.length - 1; i >= 0; i--) {
    if (asOfDayNum >= comebacks[i].returnDayNum && asOfDayNum - comebacks[i].returnDayNum < 14) {
      activeComeback = comebacks[i];
      break;
    }
  }

  const first = days[0];
  const last = days[days.length - 1];
  const g = Math.max(0, asOfDayNum - last.dayNum);

  return classifyArtistDay({
    dayDate: asOf,
    dayNum: asOfDayNum,
    n,
    p,
    a,
    g,
    distinctTracksW30: tracksW30.size,
    globalW30,
    firstPlayDate: first.date,
    firstDayNum: first.dayNum,
    lastPlayDate: last.date,
    maxW30UpToDate: Math.max(maxW30, n),
    hasBaseline: baselinePlays > 0,
    activeComeback,
  });
}

export function buildArtistLifecycleTimeline(
  points: ArtistTrackDayPoint[],
  asOf: string,
  options: ArtistLifecycleOptions = {},
): ArtistLifecycleTimeline {
  const days = aggregateByDay(points, asOf);
  if (!days.length) {
    return {
      formulaVersion: ARTIST_LIFECYCLE_FORMULA_VERSION,
      asOf,
      current: null,
      intervals: [],
      peakPeriodCount: 0,
      firstPlayDate: null,
      lastPlayDate: null,
    };
  }

  const baselinePlays = Math.max(0, Number(options.baselinePlays || 0));
  const globalDays = buildGlobalMap(options.globalDailyPlays, asOf);
  const first = days[0];
  const last = days[days.length - 1];
  const asOfDayNum = Math.floor(Date.parse(`${asOf}T00:00:00Z`) / 86_400_000);
  const comebacks = findComebackAnchors(days, baselinePlays);

  const playsByDayNum = new Map<number, number>();
  for (const d of days) playsByDayNum.set(d.dayNum, d.plays);

  let wEnd = 0;
  let wStart = 0;
  let pStart = 0;
  let wPlays = 0;
  let wDays = 0;
  let pPlays = 0;
  let maxW30 = 0;
  let lastSeenIdx = -1;
  let comebackPtr = 0;
  const trackCountsW30 = new Map<string, number>();

  let gEnd = 0;
  let gStart = 0;
  let gPlaysW30 = 0;

  const intervals: ArtistLifecycleInterval[] = [];
  let lastSnap: ArtistLifecycleSnapshot | null = null;

  for (let dNum = first.dayNum; dNum <= asOfDayNum; dNum++) {
    const dayDate = new Date(dNum * 86_400_000).toISOString().slice(0, 10);

    while (wEnd < days.length && days[wEnd].dayNum <= dNum) {
      const d = days[wEnd];
      wPlays += d.plays;
      wDays += 1;
      for (const [tk, cnt] of d.tracks.entries()) {
        trackCountsW30.set(tk, (trackCountsW30.get(tk) || 0) + cnt);
      }
      lastSeenIdx = wEnd;
      wEnd++;
    }
    while (wStart < wEnd && days[wStart].dayNum < dNum - 29) {
      const d = days[wStart];
      wPlays -= d.plays;
      wDays -= 1;
      pPlays += d.plays;
      for (const [tk, cnt] of d.tracks.entries()) {
        const next = (trackCountsW30.get(tk) || 0) - cnt;
        if (next <= 0) trackCountsW30.delete(tk);
        else trackCountsW30.set(tk, next);
      }
      wStart++;
    }
    while (pStart < wStart && days[pStart].dayNum < dNum - 59) {
      pPlays -= days[pStart].plays;
      pStart++;
    }
    if (wPlays > maxW30) maxW30 = wPlays;

    while (gEnd < globalDays.length && globalDays[gEnd].dayNum <= dNum) {
      gPlaysW30 += globalDays[gEnd].plays;
      gEnd++;
    }
    while (gStart < gEnd && globalDays[gStart].dayNum < dNum - 29) {
      gPlaysW30 -= globalDays[gStart].plays;
      gStart++;
    }

    while (comebackPtr < comebacks.length && comebacks[comebackPtr].returnDayNum + 13 < dNum) {
      comebackPtr++;
    }
    const activeComeback =
      comebackPtr < comebacks.length &&
      dNum >= comebacks[comebackPtr].returnDayNum &&
      dNum - comebacks[comebackPtr].returnDayNum < 14
        ? comebacks[comebackPtr]
        : null;

    const lastPt = days[Math.max(0, lastSeenIdx)];
    const g = Math.max(0, dNum - lastPt.dayNum);

    const snap = classifyArtistDay({
      dayDate,
      dayNum: dNum,
      n: wPlays,
      p: pPlays,
      a: wDays,
      g,
      distinctTracksW30: trackCountsW30.size,
      globalW30: gPlaysW30,
      firstPlayDate: first.date,
      firstDayNum: first.dayNum,
      lastPlayDate: lastPt.date,
      maxW30UpToDate: maxW30,
      hasBaseline: baselinePlays > 0,
      activeComeback,
    });

    lastSnap = snap;
    const todayPlays = playsByDayNum.get(dNum) || 0;
    const prev = intervals[intervals.length - 1];
    if (prev && prev.state === snap.state) {
      prev.endDate = dayDate;
      prev.days += 1;
      prev.playsInInterval += todayPlays;
      prev.endW30 = snap.n;
      prev.endP30 = snap.p;
      prev.endActiveDays = snap.a;
      prev.endDistinctTracks = snap.distinctTracksW30;
      prev.endShareW30 = snap.shareW30;
      prev.reason = snap.reason;
      prev.anchorDate = snap.anchorDate;
    } else {
      intervals.push({
        state: snap.state,
        label: snap.label,
        startDate: dayDate,
        endDate: dayDate,
        days: 1,
        playsInInterval: todayPlays,
        endW30: snap.n,
        endP30: snap.p,
        endActiveDays: snap.a,
        endDistinctTracks: snap.distinctTracksW30,
        endShareW30: snap.shareW30,
        reason: snap.reason,
        anchorDate: snap.anchorDate,
      });
    }
  }

  // Count contiguous Golden Age / Dominance runs as 1 peak period (per F61 spec)
  let peakPeriodCount = 0;
  let inPeakRun = false;
  for (const seg of intervals) {
    const isPeak = seg.state === 'golden_age' || seg.state === 'dominance';
    if (isPeak && !inPeakRun) {
      peakPeriodCount += 1;
      inPeakRun = true;
    } else if (!isPeak) {
      inPeakRun = false;
    }
  }

  return {
    formulaVersion: ARTIST_LIFECYCLE_FORMULA_VERSION,
    asOf,
    current: lastSnap,
    intervals,
    peakPeriodCount,
    firstPlayDate: first.date,
    lastPlayDate: last.date,
  };
}

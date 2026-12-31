const CANONICAL_PLAYS_START_DATE = '2024-04-01';

function shiftYmd(ymd: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86_400_000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export const SONG_LIFECYCLE_FORMULA_VERSION = 'f49-song-lifecycle-v1';

export type SongLifecycleState =
  | 'obsession'
  | 'dormant'
  | 'revival'
  | 'discovery'
  | 'peak'
  | 'growing'
  | 'cooling'
  | 'evergreen'
  | 'stable'
  | 'unclassified';

export interface LifecycleDailyPoint {
  date: string; // YYYY-MM-DD
  plays: number;
}

export interface SongLifecycleSnapshot {
  state: SongLifecycleState;
  label: string;
  asOf: string;
  n: number; // W30 plays
  p: number; // P30 plays
  a: number; // W30 active days
  g: number; // days since last play
  firstPlayDate: string;
  lastPlayDate: string;
  completedMonths12: number;
  maxW30UpToDate: number;
  isFirstRecordedOnly: boolean;
  reason: string;
  anchorDate: string; // best date to open in Day Replay
}

export interface SongLifecycleInterval {
  state: SongLifecycleState;
  label: string;
  startDate: string;
  endDate: string;
  days: number;
  playsInInterval: number;
  endW30: number;
  endP30: number;
  endActiveDays: number;
  reason: string;
  anchorDate: string;
}

export interface SongLifecycleTimeline {
  formulaVersion: string;
  asOf: string;
  current: SongLifecycleSnapshot | null;
  intervals: SongLifecycleInterval[];
  firstPlayDate: string | null;
  lastPlayDate: string | null;
}

export interface SongLifecycleOptions {
  baselinePlays?: number;
  earliestDataDate?: string;
}

export const SONG_LIFECYCLE_META: Record<
  SongLifecycleState,
  { label: string; shortLabel: string; order: number; color: string }
> = {
  obsession: { label: 'Mê mẩn', shortLabel: 'Mê mẩn', order: 0, color: '#c4b5fd' },
  peak: { label: 'Đỉnh cao', shortLabel: 'Đỉnh cao', order: 1, color: '#f5b841' },
  growing: { label: 'Tăng trưởng', shortLabel: 'Tăng trưởng', order: 2, color: '#6ee7a8' },
  revival: { label: 'Hồi sinh', shortLabel: 'Hồi sinh', order: 3, color: '#f29bc5' },
  discovery: { label: 'Khám phá', shortLabel: 'Khám phá', order: 4, color: '#7dd3fc' },
  evergreen: { label: 'Bền vững', shortLabel: 'Bền vững', order: 5, color: '#f2df9b' },
  stable: { label: 'Ổn định', shortLabel: 'Ổn định', order: 6, color: '#cbd5e1' },
  cooling: { label: 'Hạ nhiệt', shortLabel: 'Hạ nhiệt', order: 7, color: '#f28b8b' },
  dormant: { label: 'Ngủ đông', shortLabel: 'Ngủ đông', order: 8, color: '#94a3b8' },
  unclassified: { label: 'Chưa phân loại', shortLabel: 'Khác', order: 9, color: '#64748b' },
};

function prev12CompletedMonths(asOf: string): Set<string> {
  const y = Number(asOf.slice(0, 4)) || 2026;
  const m = Number(asOf.slice(5, 7)) || 1;
  const set = new Set<string>();
  for (let i = 1; i <= 12; i++) {
    const idx = y * 12 + (m - 1) - i;
    const ny = Math.floor(idx / 12);
    const nm = (idx % 12) + 1;
    set.add(`${ny}-${String(nm).padStart(2, '0')}`);
  }
  return set;
}

function normalizePoints(points: LifecycleDailyPoint[], asOf: string): Array<{ date: string; dayNum: number; plays: number; ym: string }> {
  const byDate = new Map<string, number>();
  for (const pt of points) {
    if (!pt.date || pt.date > asOf || !(pt.plays > 0)) continue;
    byDate.set(pt.date, (byDate.get(pt.date) || 0) + pt.plays);
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, plays]) => ({
      date,
      dayNum: Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000),
      plays,
      ym: date.slice(0, 7),
    }));
}

interface RevivalAnchor {
  returnDate: string;
  returnDayNum: number;
  gapDays: number;
  playsBeforeGap: number;
}

function findRevivalAnchors(
  pts: Array<{ date: string; dayNum: number; plays: number }>,
  baselinePlays: number,
): RevivalAnchor[] {
  const anchors: RevivalAnchor[] = [];
  let cumBefore = Math.max(0, baselinePlays);
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      const gap = pts[i].dayNum - pts[i - 1].dayNum;
      if (gap >= 90 && cumBefore >= 3) {
        anchors.push({
          returnDate: pts[i].date,
          returnDayNum: pts[i].dayNum,
          gapDays: gap,
          playsBeforeGap: cumBefore,
        });
      }
    }
    cumBefore += pts[i].plays;
  }
  return anchors;
}

function classifySingleDay(params: {
  dayDate: string;
  dayNum: number;
  n: number;
  p: number;
  a: number;
  n15: number;
  a15: number;
  g: number;
  firstPlayDate: string;
  firstDayNum: number;
  lastPlayDate: string;
  maxW30UpToDate: number;
  completedMonths12: number;
  hasBaseline: boolean;
  earliestDataDate: string;
  activeRevival: RevivalAnchor | null;
  lastBurstW30: number;
}): SongLifecycleSnapshot {
  const {
    dayDate,
    dayNum,
    n,
    p,
    a,
    n15,
    a15,
    g,
    firstPlayDate,
    firstDayNum,
    lastPlayDate,
    maxW30UpToDate,
    completedMonths12,
    hasBaseline,
    earliestDataDate,
    activeRevival,
    lastBurstW30,
  } = params;

  const silenceWindowCovered = earliestDataDate <= shiftYmd(dayDate, -89);
  const daysSinceFirst = dayNum - firstDayNum;

  let state: SongLifecycleState = 'unclassified';
  let reason = `W30: ${n} lượt (${a} ngày) · P30: ${p} lượt`;
  let anchorDate = lastPlayDate;

  if ((g >= 90 || (g >= 45 && lastBurstW30 < 4)) && silenceWindowCovered) {
    state = 'dormant';
    reason = g >= 90
      ? `Chưa nghe lại ${g} ngày (lần cuối ${lastPlayDate})`
      : `Tạm lắng ${g} ngày sau lượt nghe ngắn (${lastBurstW30} lượt)`;
  } else if (activeRevival && dayNum >= activeRevival.returnDayNum && dayNum - activeRevival.returnDayNum < 14) {
    state = 'revival';
    reason = `Trở lại sau ${activeRevival.gapDays} ngày nghỉ (${activeRevival.playsBeforeGap} lượt trước đó)`;
    anchorDate = activeRevival.returnDate;
  } else if (
    !hasBaseline &&
    daysSinceFirst >= 0 &&
    daysSinceFirst < 14 &&
    n >= 3 &&
    a >= 2 &&
    !(daysSinceFirst >= 10 && n15 >= 15 && a15 >= 7 && g <= 1)
  ) {
    state = 'discovery';
    reason = `Bài mới trong 14 ngày (${n} lượt trên ${a} ngày, từ ${firstPlayDate})`;
    anchorDate = firstPlayDate;
  } else if (n15 >= 15 && a15 >= 7 && g <= 1) {
    state = 'obsession';
    reason = `Nghe dồn W15 (${n15} lượt trên ${a15} ngày, nghe ${g === 0 ? 'hôm nay' : 'hôm qua'})`;
  } else if (n >= 15 && a >= 7 && n >= maxW30UpToDate && n > p) {
    state = 'peak';
    reason = `Đạt cực đại W30 (${n} lượt trên ${a} ngày, so với P30: ${p})`;
  } else if (n >= 4 && a >= 2 && n - p >= 3 && n >= 1.5 * p) {
    state = 'growing';
    reason = `Tăng mạnh W30 ${n} lượt (+${n - p} so với P30: ${p})`;
  } else if ((p >= 4 && n <= 0.5 * p) || (g >= 45 && g < 90 && lastBurstW30 >= 4)) {
    state = 'cooling';
    reason = g >= 45 ? `Giảm nhịp — cách lần nghe cuối ${g} ngày` : `Giảm từ ${p} (P30) xuống ${n} (W30)`;
  } else if (completedMonths12 >= 9 && n >= 1) {
    state = 'evergreen';
    reason = `Độ bền 12 tháng: nghe ${completedMonths12}/12 tháng hoàn tất gần nhất`;
  } else if (n >= 2 && a >= 2 && p >= 1 && n > 0.5 * p && n < 1.5 * p) {
    state = 'stable';
    reason = `Giữ nhịp đều W30 ${n} lượt (${a} ngày) so với P30 ${p}`;
  }

  return {
    state,
    label: SONG_LIFECYCLE_META[state].label,
    asOf: dayDate,
    n,
    p,
    a,
    g,
    firstPlayDate,
    lastPlayDate,
    completedMonths12,
    maxW30UpToDate,
    isFirstRecordedOnly: hasBaseline,
    reason,
    anchorDate,
  };
}

/**
 * Computes the track's exact Song Lifecycle state at `asOf` (O(K) where K = distinct active play days <= asOf).
 * Strictly ignores plays after `asOf`.
 */
export function evaluateSongLifecycleAt(
  dailyPlays: LifecycleDailyPoint[],
  asOf: string,
  options: SongLifecycleOptions = {},
): SongLifecycleSnapshot | null {
  const pts = normalizePoints(dailyPlays, asOf);
  if (!pts.length) return null;

  const baselinePlays = Math.max(0, Number(options.baselinePlays || 0));
  const earliestDataDate = options.earliestDataDate || CANONICAL_PLAYS_START_DATE;
  const asOfDayNum = Math.floor(Date.parse(`${asOf}T00:00:00Z`) / 86_400_000);
  const w15StartNum = asOfDayNum - 14;
  const w30StartNum = asOfDayNum - 29;
  const p30StartNum = asOfDayNum - 59;
  const p30EndNum = asOfDayNum - 30;

  let n = 0;
  let a = 0;
  let n15 = 0;
  let a15 = 0;
  let p = 0;
  const activeMonths = new Set<string>();
  const targetMonths = prev12CompletedMonths(asOf);

  // Also compute max W30 achieved on any play day <= asOf using O(K) two-pointer sliding window
  let maxW30 = 0;
  let left = 0;
  let rolling = 0;
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    rolling += pt.plays;
    while (left <= i && pts[left].dayNum < pt.dayNum - 29) {
      rolling -= pts[left].plays;
      left++;
    }
    if (rolling > maxW30) maxW30 = rolling;

    if (pt.dayNum >= w30StartNum && pt.dayNum <= asOfDayNum) {
      n += pt.plays;
      a += 1;
      if (pt.dayNum >= w15StartNum) {
        n15 += pt.plays;
        a15 += 1;
      }
    } else if (pt.dayNum >= p30StartNum && pt.dayNum <= p30EndNum) {
      p += pt.plays;
    }
    if (targetMonths.has(pt.ym)) {
      activeMonths.add(pt.ym);
    }
  }

  const revivals = findRevivalAnchors(pts, baselinePlays);
  let activeRevival: RevivalAnchor | null = null;
  for (let i = revivals.length - 1; i >= 0; i--) {
    if (asOfDayNum >= revivals[i].returnDayNum && asOfDayNum - revivals[i].returnDayNum < 14) {
      activeRevival = revivals[i];
      break;
    }
  }

  const first = pts[0];
  const last = pts[pts.length - 1];
  const g = Math.max(0, asOfDayNum - last.dayNum);

  return classifySingleDay({
    dayDate: asOf,
    dayNum: asOfDayNum,
    n,
    p,
    a,
    n15,
    a15,
    g,
    firstPlayDate: first.date,
    firstDayNum: first.dayNum,
    lastPlayDate: last.date,
    maxW30UpToDate: Math.max(maxW30, n),
    completedMonths12: activeMonths.size,
    hasBaseline: baselinePlays > 0,
    earliestDataDate,
    activeRevival,
    lastBurstW30: rolling,
  });
}

/**
 * Builds the full merged lifecycle interval timeline for a single track from its first recorded play up to `asOf`.
 * Runs on-demand in O(D_span) using sliding pointers.
 */
export function buildSongLifecycleTimeline(
  dailyPlays: LifecycleDailyPoint[],
  asOf: string,
  options: SongLifecycleOptions = {},
): SongLifecycleTimeline {
  const pts = normalizePoints(dailyPlays, asOf);
  if (!pts.length) {
    return {
      formulaVersion: SONG_LIFECYCLE_FORMULA_VERSION,
      asOf,
      current: null,
      intervals: [],
      firstPlayDate: null,
      lastPlayDate: null,
    };
  }

  const baselinePlays = Math.max(0, Number(options.baselinePlays || 0));
  const earliestDataDate = options.earliestDataDate || CANONICAL_PLAYS_START_DATE;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const asOfDayNum = Math.floor(Date.parse(`${asOf}T00:00:00Z`) / 86_400_000);
  const revivals = findRevivalAnchors(pts, baselinePlays);

  // Map YYYY-MM -> total plays for fast 12-month evergreen check
  const activeMonthSet = new Set<string>();
  const playsByDayNum = new Map<number, number>();
  for (const pt of pts) {
    activeMonthSet.add(pt.ym);
    playsByDayNum.set(pt.dayNum, pt.plays);
  }

  let wEnd = 0; // first index > dayNum
  let w15Start = 0; // first index >= dayNum - 14
  let wStart = 0; // first index >= dayNum - 29
  let pStart = 0; // first index >= dayNum - 59
  let w15Plays = 0;
  let w15Days = 0;
  let wPlays = 0;
  let wDays = 0;
  let pPlays = 0;
  let maxW30 = 0;
  let lastSeenIdx = -1;
  let burstLeft = 0;
  let burstRolling = 0;
  let revivalPtr = 0;

  let cachedMonthKey = '';
  let cachedCompleted12 = 0;

  const intervals: SongLifecycleInterval[] = [];
  let lastSnap: SongLifecycleSnapshot | null = null;

  for (let dNum = first.dayNum; dNum <= asOfDayNum; dNum++) {
    const dayDate = new Date(dNum * 86_400_000).toISOString().slice(0, 10);

    while (wEnd < pts.length && pts[wEnd].dayNum <= dNum) {
      w15Plays += pts[wEnd].plays;
      w15Days += 1;
      wPlays += pts[wEnd].plays;
      wDays += 1;
      lastSeenIdx = wEnd;
      burstRolling += pts[wEnd].plays;
      while (burstLeft <= wEnd && pts[burstLeft].dayNum < pts[wEnd].dayNum - 29) {
        burstRolling -= pts[burstLeft].plays;
        burstLeft++;
      }
      wEnd++;
    }
    while (w15Start < wEnd && pts[w15Start].dayNum < dNum - 14) {
      w15Plays -= pts[w15Start].plays;
      w15Days -= 1;
      w15Start++;
    }
    while (wStart < wEnd && pts[wStart].dayNum < dNum - 29) {
      wPlays -= pts[wStart].plays;
      wDays -= 1;
      pPlays += pts[wStart].plays;
      wStart++;
    }
    while (pStart < wStart && pts[pStart].dayNum < dNum - 59) {
      pPlays -= pts[pStart].plays;
      pStart++;
    }
    if (wPlays > maxW30) maxW30 = wPlays;

    while (revivalPtr < revivals.length && revivals[revivalPtr].returnDayNum + 13 < dNum) {
      revivalPtr++;
    }
    const activeRevival =
      revivalPtr < revivals.length &&
      dNum >= revivals[revivalPtr].returnDayNum &&
      dNum - revivals[revivalPtr].returnDayNum < 14
        ? revivals[revivalPtr]
        : null;

    const ymKey = dayDate.slice(0, 7);
    if (ymKey !== cachedMonthKey) {
      cachedMonthKey = ymKey;
      const target12 = prev12CompletedMonths(dayDate);
      let cnt = 0;
      for (const m of target12) {
        if (activeMonthSet.has(m)) cnt++;
      }
      cachedCompleted12 = cnt;
    }

    const lastPt = pts[Math.max(0, lastSeenIdx)];
    const g = Math.max(0, dNum - lastPt.dayNum);

    const snap = classifySingleDay({
      dayDate,
      dayNum: dNum,
      n: wPlays,
      p: pPlays,
      a: wDays,
      n15: w15Plays,
      a15: w15Days,
      g,
      firstPlayDate: first.date,
      firstDayNum: first.dayNum,
      lastPlayDate: lastPt.date,
      maxW30UpToDate: maxW30,
      completedMonths12: cachedCompleted12,
      hasBaseline: baselinePlays > 0,
      earliestDataDate,
      activeRevival,
      lastBurstW30: burstRolling,
    });

    lastSnap = snap;
    const todayPlays = playsByDayNum.get(dNum) || 0;
    const prevInterval = intervals[intervals.length - 1];
    if (prevInterval && prevInterval.state === snap.state) {
      prevInterval.endDate = dayDate;
      prevInterval.days += 1;
      prevInterval.playsInInterval += todayPlays;
      prevInterval.endW30 = snap.n;
      prevInterval.endP30 = snap.p;
      prevInterval.endActiveDays = snap.a;
      prevInterval.reason = snap.reason;
      prevInterval.anchorDate = snap.anchorDate;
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
        reason: snap.reason,
        anchorDate: snap.anchorDate,
      });
    }
  }

  return {
    formulaVersion: SONG_LIFECYCLE_FORMULA_VERSION,
    asOf,
    current: lastSnap,
    intervals,
    firstPlayDate: first.date,
    lastPlayDate: last.date,
  };
}

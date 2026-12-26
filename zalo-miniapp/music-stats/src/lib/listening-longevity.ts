export type LongevityWindow = 12 | 24 | 'all';
export type LongevityMonthState = 'active' | 'zero' | 'unknown' | 'current';
export type LongevityLabelId = 'Rediscovered' | 'Evergreen' | 'Obsession' | 'Seasonal' | 'Faded';
export type LongevityLabelStatus = 'met' | 'not_met' | 'insufficient_evidence';

export const LONGEVITY_CONFIG = {
  algorithmVersion: 'longevity-v2' as const,
  evergreenMinKnownMonths: 12,
  evergreenMinCoverage: 0.8,
  evergreenMinActiveRatio: 0.75,
  evergreenRecentMonths: 3,
  obsessionMinKnownMonths: 12,
  obsessionMinCoverage: 0.8,
  obsessionWindowDays: 90,
  obsessionMinPlays: 20,
  obsessionMinShare: 0.7,
  obsessionProvisionalMinDays: 90,
  rediscoveredRecentMonths: 2,
  rediscoveredZeroGapMonths: 6,
  seasonalMinVerifiedMonths: 24,
  seasonalSeasonMonths: 3,
  seasonalMinYearPlays: 10,
  seasonalMinShare: 0.6,
  fadedPeriodDays: 90,
  fadedMinPeakPlays: 20,
  fadedMaxRecentRatio: 0.2,
  priorityOrder: [
    'Rediscovered',
    'Evergreen',
    'Obsession',
    'Seasonal',
    'Faded',
  ] as readonly LongevityLabelId[],
};

export interface LongevityLabelMeta {
  id: LongevityLabelId;
  icon: string;
  provisionalIcon?: string;
  displayName: string;
  provisionalDisplayName?: string;
  viShort: string;
}

export const LONGEVITY_LABEL_META: Record<LongevityLabelId, LongevityLabelMeta> = {
  Rediscovered: {
    id: 'Rediscovered',
    icon: '↺',
    displayName: 'Hồi sinh',
    viShort: 'Quay lại sau thời gian dài',
  },
  Evergreen: {
    id: 'Evergreen',
    icon: '∞',
    displayName: 'Bền vững',
    viShort: 'Nghe đều lâu dài',
  },
  Obsession: {
    id: 'Obsession',
    icon: '✦',
    provisionalIcon: '✧',
    displayName: 'Mê mẩn',
    provisionalDisplayName: 'Mê mẩn · Tạm thời',
    viShort: 'Nghe tập trung ngắn hạn',
  },
  Seasonal: {
    id: 'Seasonal',
    icon: '❖',
    displayName: 'Theo mùa',
    viShort: 'Nghe theo mùa',
  },
  Faded: {
    id: 'Faded',
    icon: '↘',
    displayName: 'Phai nhạt',
    viShort: 'Giảm mạnh so với đỉnh',
  },
};

export interface LongevityMonthInput {
  month: string; // YYYY-MM (VN)
  plays: number; // raw canonical plays (including Sleep/Read, unweighted, no bonus)
}

export interface LongevityDayInput {
  day: string; // YYYY-MM-DD (VN)
  plays: number; // raw canonical plays
}

export interface LongevityMonthCell {
  month: string;
  label: string;
  plays: number;
  state: LongevityMonthState;
  stateLabel: string;
}

export interface LongevityLabelEvaluation {
  id: LongevityLabelId;
  icon: string;
  displayName: string;
  status: LongevityLabelStatus;
  provisional?: boolean;
  windowLabel: string;
  reason: string;
}

export interface LongevityResult {
  algorithmVersion: typeof LONGEVITY_CONFIG.algorithmVersion;
  window: LongevityWindow;
  firstDatedMonth: string | null;
  currentMonth: string;
  currentMonthPlays: number;
  cells: LongevityMonthCell[];
  activeMonths: number;
  zeroMonths: number;
  unknownMonths: number;
  calendarMonths: number;
  activeRatio: number | null;
  coverage: number;
  longestActiveStreak: number;
  topMonth: { month: string; label: string; plays: number } | null;
  totalWindowPlays: number;
  labels: LongevityLabelEvaluation[];
  matchedLabels: LongevityLabelEvaluation[];
  primaryLabel: LongevityLabelEvaluation | null;
  summaryText: string;
  hasDailyData: boolean;
}

const MS_PER_DAY = 86_400_000;

/**
 * Convert a UTC timestamp (ms) to Vietnam local YYYY-MM-DD (Asia/Ho_Chi_Minh, UTC+7).
 * Example: 2026-01-31T17:00:00Z -> "2026-02-01".
 */
export function vnDateOfUtcMs(utcMs: number): string {
  const d = new Date(utcMs + 7 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Convert a UTC timestamp (ms) to Vietnam local YYYY-MM (Asia/Ho_Chi_Minh, UTC+7).
 */
export function vnMonthOfUtcMs(utcMs: number): string {
  return vnDateOfUtcMs(utcMs).slice(0, 7);
}

export function ymdToEpochDay(ymd: string): number {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  const d = Number(ymd.slice(8, 10));
  return Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

export function epochDayToYmd(epochDay: number): string {
  const d = new Date(epochDay * MS_PER_DAY);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatYmdShort(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  return `${Number(ymd.slice(8, 10))}/${Number(ymd.slice(5, 7))}/${ymd.slice(2, 4)}`;
}

export function shiftYm(ym: string, deltaMonths: number): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  const d = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function listMonthsInclusive(fromYm: string, toYm: string): string[] {
  if (!fromYm || !toYm || fromYm > toYm) return [];
  const out: string[] = [];
  let cur = fromYm;
  let guard = 0;
  while (cur <= toYm && guard++ < 600) {
    out.push(cur);
    cur = shiftYm(cur, 1);
  }
  return out;
}

export function formatYmShort(ym: string): string {
  return `T${Number(ym.slice(5, 7))}/${ym.slice(2, 4)}`;
}

/**
 * Default verified coverage months from earliest full collection month (2024-12)
 * through last completed month before `currentMonth`.
 */
export function defaultCoveredMonths(currentMonth: string, coverageStart = '2024-12'): Set<string> {
  const lastCompleted = shiftYm(currentMonth, -1);
  return new Set(listMonthsInclusive(coverageStart, lastCompleted));
}

function monthsIntersectingDayRange(startEpochDay: number, endEpochDayExclusive: number): string[] {
  if (endEpochDayExclusive <= startEpochDay) return [];
  const startYm = epochDayToYmd(startEpochDay).slice(0, 7);
  const endYm = epochDayToYmd(endEpochDayExclusive - 1).slice(0, 7);
  return listMonthsInclusive(startYm, endYm);
}

/**
 * O(N) two-pointer scan for the maximum play count inside any half-open
 * [d, d + windowDays) interval lying wholly within [rangeStartDay, rangeEndDayExclusive).
 * Ties break toward the most recent window.
 */
function findBestSlidingDayWindow(
  sortedDays: ReadonlyArray<{ epochDay: number; plays: number }>,
  rangeStartDay: number,
  rangeEndDayExclusive: number,
  windowDays: number,
): { maxPlays: number; startDay: number; endDayInclusive: number } | null {
  if (rangeEndDayExclusive - rangeStartDay < windowDays) return null;
  const inRange = sortedDays.filter(
    d => d.epochDay >= rangeStartDay && d.epochDay < rangeEndDayExclusive && d.plays > 0,
  );
  if (inRange.length === 0) {
    return {
      maxPlays: 0,
      startDay: rangeEndDayExclusive - windowDays,
      endDayInclusive: rangeEndDayExclusive - 1,
    };
  }

  let left = 0;
  let sum = 0;
  let bestPlays = 0;
  let bestStart = inRange[0].epochDay;
  let bestEnd = inRange[0].epochDay;

  for (let right = 0; right < inRange.length; right++) {
    sum += inRange[right].plays;
    while (inRange[right].epochDay - inRange[left].epochDay >= windowDays) {
      sum -= inRange[left].plays;
      left++;
    }
    const candStart = inRange[left].epochDay;
    const candEnd = inRange[right].epochDay;
    if (sum > bestPlays || (sum === bestPlays && candEnd >= bestEnd)) {
      bestPlays = sum;
      bestStart = candStart;
      bestEnd = candEnd;
    }
  }

  return { maxPlays: bestPlays, startDay: bestStart, endDayInclusive: bestEnd };
}

function normalizeAddedYmd(addedAt?: string | null): string | null {
  if (!addedAt) return null;
  const s = String(addedAt).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed) && parsed > 0) return vnDateOfUtcMs(parsed);
  return null;
}

export interface ComputeLongevityInput {
  /** Monthly canonical plays (fallback if `days` is not provided). */
  months?: LongevityMonthInput[];
  /** Daily canonical plays in VN YYYY-MM-DD (preferred; aggregated once for both monthly & 90-day windows). */
  days?: LongevityDayInput[];
  /** Current calendar month YYYY-MM in Vietnam time. */
  currentMonth: string;
  /** Set of verified fully-collected YYYY-MM months. */
  coveredMonths?: Set<string>;
  /** Chart/descriptive display window (does NOT affect the 5 labels). */
  window?: LongevityWindow;
  /** Reliable date the song was added to library (for Obsession · Tạm thời). */
  addedAt?: string | null;
  /** Pre-cutover baseline plays (plays_to_12_2024); positive value disqualifies Obsession · Tạm thời. */
  baselinePlays?: number | null;
}

export function computeListeningLongevity(input: ComputeLongevityInput): LongevityResult {
  const window = input.window ?? 24;
  const currentMonth = input.currentMonth;
  const lastCompleted = shiftYm(currentMonth, -1);
  const covered = input.coveredMonths ?? defaultCoveredMonths(currentMonth);
  const currentMonthStartDay = ymdToEpochDay(`${currentMonth}-01`);

  // Aggregate daily plays once
  const hasDailyData = Array.isArray(input.days) && input.days.length > 0;
  const playsByDayMap = new Map<number, number>();
  const playsByMonth = new Map<string, number>();

  if (hasDailyData) {
    for (const row of input.days!) {
      if (!row?.day || !/^\d{4}-\d{2}-\d{2}$/.test(row.day)) continue;
      const p = Math.max(0, Math.round(Number(row.plays) || 0));
      if (p <= 0) continue;
      const ep = ymdToEpochDay(row.day);
      playsByDayMap.set(ep, (playsByDayMap.get(ep) || 0) + p);
      const ym = row.day.slice(0, 7);
      playsByMonth.set(ym, (playsByMonth.get(ym) || 0) + p);
    }
  } else {
    for (const row of input.months || []) {
      if (!row?.month || !/^\d{4}-\d{2}$/.test(row.month)) continue;
      const p = Math.max(0, Math.round(Number(row.plays) || 0));
      if (p <= 0) continue;
      playsByMonth.set(row.month, (playsByMonth.get(row.month) || 0) + p);
    }
  }

  const sortedDays = [...playsByDayMap.entries()]
    .map(([epochDay, plays]) => ({ epochDay, plays }))
    .sort((a, b) => a.epochDay - b.epochDay);

  const allActiveMonths = [...playsByMonth.entries()]
    .filter(([, p]) => p > 0)
    .map(([m]) => m)
    .sort();
  const firstDatedMonth = allActiveMonths[0] ?? null;
  const currentMonthPlays = playsByMonth.get(currentMonth) || 0;

  const buildCells = (fromYm: string, toYm: string): LongevityMonthCell[] =>
    listMonthsInclusive(fromYm, toYm).map(month => {
      const plays = playsByMonth.get(month) || 0;
      if (plays > 0) {
        return { month, label: formatYmShort(month), plays, state: 'active', stateLabel: 'Có nghe' };
      }
      if (covered.has(month)) {
        return { month, label: formatYmShort(month), plays: 0, state: 'zero', stateLabel: 'Không nghe (0)' };
      }
      return { month, label: formatYmShort(month), plays: 0, state: 'unknown', stateLabel: 'Chưa rõ dữ liệu' };
    });

  // 1) Descriptive window cells (controlled by 12 / 24 / 'all')
  let cells: LongevityMonthCell[] = [];
  if (firstDatedMonth && firstDatedMonth <= lastCompleted) {
    let windowStart = firstDatedMonth;
    if (window !== 'all') {
      const lookbackStart = shiftYm(lastCompleted, -(window - 1));
      if (lookbackStart > windowStart) windowStart = lookbackStart;
    }
    cells = buildCells(windowStart, lastCompleted);
  }

  const activeMonths = cells.filter(c => c.state === 'active').length;
  const zeroMonths = cells.filter(c => c.state === 'zero').length;
  const unknownMonths = cells.filter(c => c.state === 'unknown').length;
  const calendarMonths = cells.length;
  const knownMonths = activeMonths + zeroMonths;
  const activeRatio = knownMonths > 0 ? activeMonths / knownMonths : null;
  const coverage = calendarMonths > 0 ? knownMonths / calendarMonths : 0;

  let longestActiveStreak = 0;
  let curStreak = 0;
  for (const c of cells) {
    if (c.state === 'active') {
      curStreak++;
      if (curStreak > longestActiveStreak) longestActiveStreak = curStreak;
    } else {
      curStreak = 0;
    }
  }

  const activeCells = cells.filter(c => c.state === 'active').sort((a, b) => b.plays - a.plays || a.month.localeCompare(b.month));
  const topMonth = activeCells[0] ? { month: activeCells[0].month, label: activeCells[0].label, plays: activeCells[0].plays } : null;
  const totalWindowPlays = activeCells.reduce((s, c) => s + c.plays, 0);

  // 2) Fixed 24-month evaluation window for Evergreen & Obsession (independent of UI filter)
  let eval24Cells: LongevityMonthCell[] = [];
  let eval24StartYm: string | null = null;
  if (firstDatedMonth && firstDatedMonth <= lastCompleted) {
    const lookback24 = shiftYm(lastCompleted, -23);
    eval24StartYm = lookback24 > firstDatedMonth ? lookback24 : firstDatedMonth;
    eval24Cells = buildCells(eval24StartYm, lastCompleted);
  }
  const e24Active = eval24Cells.filter(c => c.state === 'active').length;
  const e24Zero = eval24Cells.filter(c => c.state === 'zero').length;
  const e24Known = e24Active + e24Zero;
  const e24Cal = eval24Cells.length;
  const e24Cov = e24Cal > 0 ? e24Known / e24Cal : 0;
  const e24Ratio = e24Known > 0 ? e24Active / e24Known : 0;
  const e24WindowLabel = eval24StartYm ? `${formatYmShort(eval24StartYm)}–${formatYmShort(lastCompleted)}` : '24 tháng gần nhất';

  // Full history cells (for Rediscovered & Seasonal)
  const fullCells = firstDatedMonth && firstDatedMonth <= lastCompleted
    ? buildCells(firstDatedMonth, lastCompleted)
    : [];

  // ── Label 1: Evergreen ──────────────────────────────────────────────
  let evergreenEval: LongevityLabelEvaluation;
  {
    const meta = LONGEVITY_LABEL_META.Evergreen;
    if (e24Known < LONGEVITY_CONFIG.evergreenMinKnownMonths || e24Cov < LONGEVITY_CONFIG.evergreenMinCoverage) {
      evergreenEval = {
        id: 'Evergreen',
        icon: meta.icon,
        displayName: meta.displayName,
        status: 'insufficient_evidence',
        windowLabel: e24WindowLabel,
        reason: `Cần ít nhất 12 tháng xác định và độ phủ ≥ 80% (hiện ${e24Known} tháng · ${Math.round(e24Cov * 100)}%).`,
      };
    } else {
      const recent3Active = eval24Cells.slice(-LONGEVITY_CONFIG.evergreenRecentMonths).some(c => c.state === 'active');
      const met = e24Ratio >= LONGEVITY_CONFIG.evergreenMinActiveRatio && recent3Active;
      evergreenEval = {
        id: 'Evergreen',
        icon: meta.icon,
        displayName: meta.displayName,
        status: met ? 'met' : 'not_met',
        windowLabel: e24WindowLabel,
        reason: met
          ? `Có nghe ở ${e24Active}/${e24Known} tháng xác định (${Math.round(e24Ratio * 100)}%) và vẫn nghe trong 3 tháng gần nhất.`
          : !recent3Active
            ? `Không có lượt nghe trong 3 tháng vừa kết thúc (${e24Active}/${e24Known} tháng).`
            : `Tỷ lệ tháng có nghe ${e24Active}/${e24Known} (${Math.round(e24Ratio * 100)}%) < 75%.`,
      };
    }
  }

  // ── Label 2: Obsession (+ Obsession · Tạm thời) ─────────────────────
  let obsessionEval: LongevityLabelEvaluation;
  {
    const meta = LONGEVITY_LABEL_META.Obsession;
    if (!hasDailyData || !eval24StartYm) {
      obsessionEval = {
        id: 'Obsession',
        icon: meta.icon,
        displayName: meta.displayName,
        status: 'insufficient_evidence',
        windowLabel: e24WindowLabel,
        reason: 'Chưa có dữ liệu theo ngày để kiểm tra cửa sổ 90 ngày liên tiếp.',
      };
    } else {
      const obsStartDay = ymdToEpochDay(`${eval24StartYm}-01`);
      const totalInRange = sortedDays
        .filter(d => d.epochDay >= obsStartDay && d.epochDay < currentMonthStartDay)
        .reduce((s, d) => s + d.plays, 0);
      const best90 = findBestSlidingDayWindow(
        sortedDays,
        obsStartDay,
        currentMonthStartDay,
        LONGEVITY_CONFIG.obsessionWindowDays,
      );

      if (e24Known >= LONGEVITY_CONFIG.obsessionMinKnownMonths && e24Cov >= LONGEVITY_CONFIG.obsessionMinCoverage) {
        const bestPlays = best90?.maxPlays ?? 0;
        const share = totalInRange > 0 ? bestPlays / totalInRange : 0;
        const met = totalInRange >= LONGEVITY_CONFIG.obsessionMinPlays && share >= LONGEVITY_CONFIG.obsessionMinShare;
        const span = best90 ? `${formatYmdShort(epochDayToYmd(best90.startDay))}–${formatYmdShort(epochDayToYmd(best90.endDayInclusive))}` : '';
        obsessionEval = {
          id: 'Obsession',
          icon: meta.icon,
          displayName: meta.displayName,
          status: met ? 'met' : 'not_met',
          windowLabel: e24WindowLabel,
          reason: met
            ? `${bestPlays}/${totalInRange} lượt trong 90 ngày liên tiếp · ${Math.round(share * 100)}% (${span}).`
            : `Tối đa ${bestPlays}/${totalInRange} lượt trong 90 ngày liên tiếp (${Math.round(share * 100)}%).`,
        };
      } else {
        // Check provisional Obsession · Tạm thời for genuinely new songs
        const addedYmd = normalizeAddedYmd(input.addedAt);
        const baseline = Number(input.baselinePlays || 0);
        const addedDay = addedYmd ? ymdToEpochDay(addedYmd) : null;
        const addedYm = addedYmd ? addedYmd.slice(0, 7) : null;
        const monthsSinceAdded = addedYm ? listMonthsInclusive(addedYm, lastCompleted).length : 0;
        const daysObserved = addedDay !== null ? currentMonthStartDay - addedDay : 0;
        const hasPlayBeforeAdded = addedDay !== null && sortedDays.some(d => d.epochDay < addedDay);

        const provisionalEligible =
          addedDay !== null &&
          baseline <= 0 &&
          !hasPlayBeforeAdded &&
          monthsSinceAdded < LONGEVITY_CONFIG.obsessionMinKnownMonths &&
          daysObserved >= LONGEVITY_CONFIG.obsessionProvisionalMinDays &&
          e24Cov >= LONGEVITY_CONFIG.obsessionMinCoverage;

        if (provisionalEligible && best90) {
          const share = totalInRange > 0 ? best90.maxPlays / totalInRange : 0;
          const met = totalInRange >= LONGEVITY_CONFIG.obsessionMinPlays && share >= LONGEVITY_CONFIG.obsessionMinShare;
          const span = `${formatYmdShort(epochDayToYmd(best90.startDay))}–${formatYmdShort(epochDayToYmd(best90.endDayInclusive))}`;
          obsessionEval = {
            id: 'Obsession',
            icon: meta.provisionalIcon || meta.icon,
            displayName: meta.provisionalDisplayName || meta.displayName,
            status: met ? 'met' : 'not_met',
            provisional: met,
            windowLabel: `${formatYmdShort(addedYmd!)}–${formatYmShort(lastCompleted)}`,
            reason: met
              ? `${best90.maxPlays}/${totalInRange} lượt trong 90 ngày liên tiếp · ${Math.round(share * 100)}% (${span}) · đánh giá lại khi đủ 12 tháng.`
              : `Bài mới: tối đa ${best90.maxPlays}/${totalInRange} lượt trong 90 ngày (${Math.round(share * 100)}%).`,
          };
        } else {
          obsessionEval = {
            id: 'Obsession',
            icon: meta.icon,
            displayName: meta.displayName,
            status: 'insufficient_evidence',
            windowLabel: e24WindowLabel,
            reason: `Cần ít nhất 12 tháng xác định (độ phủ ≥ 80%) hoặc bài mới ≥ 90 ngày quan sát.`,
          };
        }
      }
    }
  }

  // ── Label 3: Rediscovered ───────────────────────────────────────────
  let rediscoveredEval: LongevityLabelEvaluation;
  {
    const meta = LONGEVITY_LABEL_META.Rediscovered;
    const recent2 = fullCells.slice(-LONGEVITY_CONFIG.rediscoveredRecentMonths);
    const recentStartIdx = Math.max(0, fullCells.length - LONGEVITY_CONFIG.rediscoveredRecentMonths);
    const firstRecentActiveOffset = recent2.findIndex(c => c.state === 'active');
    const winLabel = recent2.length ? `${recent2[0].label}–${recent2[recent2.length - 1].label}` : '2 tháng gần nhất';

    if (firstRecentActiveOffset < 0) {
      rediscoveredEval = {
        id: 'Rediscovered',
        icon: meta.icon,
        displayName: meta.displayName,
        status: 'not_met',
        windowLabel: winLabel,
        reason: 'Không có lượt nghe trở lại trong 2 tháng vừa kết thúc.',
      };
    } else {
      const comebackIdx = recentStartIdx + firstRecentActiveOffset;
      let ptr = comebackIdx - 1;
      let zeroGap = 0;
      while (ptr >= 0 && fullCells[ptr].state === 'zero') {
        zeroGap++;
        ptr--;
      }
      const blockedByUnknown = ptr >= 0 && fullCells[ptr].state === 'unknown';
      const hadPlayBeforeGap = ptr >= 0 && fullCells.slice(0, ptr + 1).some(c => c.state === 'active');

      if (zeroGap >= LONGEVITY_CONFIG.rediscoveredZeroGapMonths && hadPlayBeforeGap) {
        const gapStart = fullCells[comebackIdx - zeroGap].label;
        const gapEnd = fullCells[comebackIdx - 1].label;
        rediscoveredEval = {
          id: 'Rediscovered',
          icon: meta.icon,
          displayName: meta.displayName,
          status: 'met',
          windowLabel: `Toàn bộ lịch sử → ${fullCells[comebackIdx].label}`,
          reason: `Quay lại ở ${fullCells[comebackIdx].label} sau ${zeroGap} tháng liền xác nhận 0 lượt (${gapStart}–${gapEnd}).`,
        };
      } else if (blockedByUnknown && hadPlayBeforeGap) {
        rediscoveredEval = {
          id: 'Rediscovered',
          icon: meta.icon,
          displayName: meta.displayName,
          status: 'insufficient_evidence',
          windowLabel: `Toàn bộ lịch sử → ${fullCells[comebackIdx].label}`,
          reason: `Khoảng nghỉ trước ${fullCells[comebackIdx].label} bị cắt bởi tháng chưa rõ dữ liệu (${fullCells[ptr].label}).`,
        };
      } else {
        rediscoveredEval = {
          id: 'Rediscovered',
          icon: meta.icon,
          displayName: meta.displayName,
          status: 'not_met',
          windowLabel: winLabel,
          reason: zeroGap > 0
            ? `Khoảng nghỉ trước ${fullCells[comebackIdx].label} chỉ có ${zeroGap} tháng xác nhận 0 (cần ≥ 6).`
            : 'Chưa có khoảng nghỉ ≥ 6 tháng liên tục trước đó.',
        };
      }
    }
  }

  // ── Label 4: Seasonal ───────────────────────────────────────────────
  let seasonalEval: LongevityLabelEvaluation;
  {
    const meta = LONGEVITY_LABEL_META.Seasonal;
    const lastY = Number(lastCompleted.slice(0, 4));
    const lastM = Number(lastCompleted.slice(5, 7));

    interface SeasonalHit {
      startMonth: number;
      endMonth: number;
      share1: number;
      share2: number;
      minShare: number;
      totalSeasonPlays: number;
      year1Label: string;
      year2Label: string;
    }

    let anyVerifiablePair = false;
    const hits: SeasonalHit[] = [];

    for (let startMonth = 1; startMonth <= 12; startMonth++) {
      const endMonth = ((startMonth + 1) % 12) + 1; // 3-month season: start, start+1, start+2
      // Most recent completed occurrence ending <= lastCompleted
      const endYear2 = endMonth <= lastM ? lastY : lastY - 1;
      const endYm2 = `${endYear2}-${String(endMonth).padStart(2, '0')}`;
      const endYm1 = shiftYm(endYm2, -12);

      const year2Months = listMonthsInclusive(shiftYm(endYm2, -11), endYm2);
      const year1Months = listMonthsInclusive(shiftYm(endYm1, -11), endYm1);

      const allCovered =
        year2Months.length === 12 &&
        year1Months.length === 12 &&
        year2Months.every(m => covered.has(m)) &&
        year1Months.every(m => covered.has(m));
      if (!allCovered) continue;

      anyVerifiablePair = true;
      const season2Months = year2Months.slice(-3);
      const season1Months = year1Months.slice(-3);

      const year1Plays = year1Months.reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      const year2Plays = year2Months.reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      if (year1Plays < LONGEVITY_CONFIG.seasonalMinYearPlays || year2Plays < LONGEVITY_CONFIG.seasonalMinYearPlays) {
        continue;
      }

      const season1Plays = season1Months.reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      const season2Plays = season2Months.reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      const share1 = season1Plays / year1Plays;
      const share2 = season2Plays / year2Plays;

      if (share1 >= LONGEVITY_CONFIG.seasonalMinShare && share2 >= LONGEVITY_CONFIG.seasonalMinShare) {
        hits.push({
          startMonth,
          endMonth,
          share1,
          share2,
          minShare: Math.min(share1, share2),
          totalSeasonPlays: season1Plays + season2Plays,
          year1Label: `${formatYmShort(year1Months[0])}–${formatYmShort(endYm1)}`,
          year2Label: `${formatYmShort(year2Months[0])}–${formatYmShort(endYm2)}`,
        });
      }
    }

    if (!anyVerifiablePair) {
      seasonalEval = {
        id: 'Seasonal',
        icon: meta.icon,
        displayName: meta.displayName,
        status: 'insufficient_evidence',
        windowLabel: '24 tháng kiểm chứng',
        reason: 'Cần ít nhất 2 năm (24 tháng) có độ phủ đầy đủ để kiểm tra tính theo mùa.',
      };
    } else if (hits.length > 0) {
      hits.sort(
        (a, b) =>
          b.minShare - a.minShare ||
          b.totalSeasonPlays - a.totalSeasonPlays ||
          a.startMonth - b.startMonth,
      );
      const best = hits[0];
      seasonalEval = {
        id: 'Seasonal',
        icon: meta.icon,
        displayName: meta.displayName,
        status: 'met',
        windowLabel: `${best.year1Label} & ${best.year2Label}`,
        reason: `Tháng ${best.startMonth}–${best.endMonth} · ${Math.round(best.share1 * 100)}% và ${Math.round(best.share2 * 100)}%.`,
      };
    } else {
      seasonalEval = {
        id: 'Seasonal',
        icon: meta.icon,
        displayName: meta.displayName,
        status: 'not_met',
        windowLabel: '24 tháng gần nhất',
        reason: 'Không có mùa 3 tháng nào đạt ≥ 60% lượt nghe ở cả 2 năm liên tiếp.',
      };
    }
  }

  // ── Label 5: Faded ──────────────────────────────────────────────────
  let fadedEval: LongevityLabelEvaluation;
  {
    const meta = LONGEVITY_LABEL_META.Faded;
    const r2Start = currentMonthStartDay - LONGEVITY_CONFIG.fadedPeriodDays;
    const r1Start = currentMonthStartDay - 2 * LONGEVITY_CONFIG.fadedPeriodDays;
    const winLabel = `${formatYmdShort(epochDayToYmd(r1Start))}–${formatYmdShort(epochDayToYmd(currentMonthStartDay - 1))}`;

    const recentMonthsRequired = monthsIntersectingDayRange(r1Start, currentMonthStartDay);
    const recentCovered = recentMonthsRequired.length > 0 && recentMonthsRequired.every(m => covered.has(m));

    if (!hasDailyData || !recentCovered) {
      fadedEval = {
        id: 'Faded',
        icon: meta.icon,
        displayName: meta.displayName,
        status: 'insufficient_evidence',
        windowLabel: winLabel,
        reason: 'Thiếu dữ liệu ngày hoặc chưa xác minh đủ độ phủ cho 2 kỳ 90 ngày gần nhất.',
      };
    } else {
      const earliestDay = sortedDays[0]?.epochDay ?? r1Start;
      // Peak 90-day window ending <= r1Start
      const peakStartFloor = Math.min(earliestDay, r1Start - LONGEVITY_CONFIG.fadedPeriodDays);
      const peak = findBestSlidingDayWindow(
        sortedDays,
        peakStartFloor,
        r1Start,
        LONGEVITY_CONFIG.fadedPeriodDays,
      );

      if (!peak || sortedDays.length === 0 || earliestDay >= r1Start) {
        fadedEval = {
          id: 'Faded',
          icon: meta.icon,
          displayName: meta.displayName,
          status: 'insufficient_evidence',
          windowLabel: winLabel,
          reason: 'Chưa có lịch sử trước 180 ngày để xác định đỉnh 90 ngày.',
        };
      } else {
        const peakMonths = monthsIntersectingDayRange(peak.startDay, peak.endDayInclusive + 1);
        const peakCovered = peakMonths.every(m => covered.has(m));
        if (!peakCovered) {
          fadedEval = {
            id: 'Faded',
            icon: meta.icon,
            displayName: meta.displayName,
            status: 'insufficient_evidence',
            windowLabel: winLabel,
            reason: 'Chưa xác minh được độ phủ cho kỳ đỉnh lịch sử.',
          };
        } else {
          const r1 = sortedDays
            .filter(d => d.epochDay >= r1Start && d.epochDay < r2Start)
            .reduce((s, d) => s + d.plays, 0);
          const r2 = sortedDays
            .filter(d => d.epochDay >= r2Start && d.epochDay < currentMonthStartDay)
            .reduce((s, d) => s + d.plays, 0);
          const p = peak.maxPlays;
          const met =
            p >= LONGEVITY_CONFIG.fadedMinPeakPlays &&
            r1 <= LONGEVITY_CONFIG.fadedMaxRecentRatio * p &&
            r2 <= LONGEVITY_CONFIG.fadedMaxRecentRatio * p;
          fadedEval = {
            id: 'Faded',
            icon: meta.icon,
            displayName: meta.displayName,
            status: met ? 'met' : 'not_met',
            windowLabel: winLabel,
            reason: met
              ? `Đỉnh ${p} lượt/90 ngày · Hai kỳ gần nhất ${r1} và ${r2} lượt.`
              : `Đỉnh ${p} lượt/90 ngày · Hai kỳ gần nhất ${r1} và ${r2} lượt (chưa giảm ≥ 80%).`,
          };
        }
      }
    }
  }

  // Order labels according to spec priority (putting provisional Obsession at the end)
  const allLabels = [rediscoveredEval, evergreenEval, obsessionEval, seasonalEval, fadedEval];
  const matchedOfficial = LONGEVITY_CONFIG.priorityOrder
    .map(id => allLabels.find(l => l.id === id && l.status === 'met' && !l.provisional))
    .filter((l): l is LongevityLabelEvaluation => !!l);
  const matchedProvisional = allLabels.filter(l => l.status === 'met' && l.provisional);
  const matchedLabels = [...matchedOfficial, ...matchedProvisional];
  const primaryLabel = matchedLabels[0] ?? null;

  let summaryText: string;
  if (calendarMonths === 0) {
    summaryText =
      currentMonthPlays > 0
        ? `Mới ghi nhận trong tháng hiện tại (${currentMonthPlays} lượt)`
        : 'Chưa đủ dữ liệu theo tháng';
  } else if (unknownMonths > 0) {
    summaryText = `Có nghe ở ${activeMonths} trong ${calendarMonths} tháng lịch · ${unknownMonths} tháng chưa rõ`;
  } else {
    const pct = Math.round((activeRatio || 0) * 100);
    summaryText = `Đã nghe trong ${activeMonths}/${knownMonths} tháng có dữ liệu · ${pct}%`;
  }

  return {
    algorithmVersion: LONGEVITY_CONFIG.algorithmVersion,
    window,
    firstDatedMonth,
    currentMonth,
    currentMonthPlays,
    cells,
    activeMonths,
    zeroMonths,
    unknownMonths,
    calendarMonths,
    activeRatio,
    coverage,
    longestActiveStreak,
    topMonth,
    totalWindowPlays,
    labels: allLabels,
    matchedLabels,
    primaryLabel,
    summaryText,
    hasDailyData,
  };
}

// Bounded versioned cache keyed by trackId + window + currentMonth + version + revision
const longevityCache = new Map<string, LongevityResult>();
const LONGEVITY_CACHE_MAX = 120;

export function clearListeningLongevityCache(): void {
  longevityCache.clear();
}

export function computeCachedListeningLongevity(
  keyParts: { trackId: string; window: LongevityWindow; currentMonth: string; revision: string },
  input: ComputeLongevityInput,
): LongevityResult {
  const key = `${LONGEVITY_CONFIG.algorithmVersion}|${keyParts.trackId}|${keyParts.window}|${keyParts.currentMonth}|${keyParts.revision}`;
  const hit = longevityCache.get(key);
  if (hit) return hit;
  const result = computeListeningLongevity(input);
  if (longevityCache.size >= LONGEVITY_CACHE_MAX) {
    const oldest = longevityCache.keys().next().value;
    if (oldest) longevityCache.delete(oldest);
  }
  longevityCache.set(key, result);
  return result;
}

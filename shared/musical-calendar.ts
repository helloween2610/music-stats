export const CALENDAR_FORMULA_VERSION = 'f83-calendar-v1';
export const DETAILED_HISTORY_START = '2024-04-01';

export type CalendarMetric = 'plays' | 'minutes';
export type CalendarCellState = 'future' | 'no-data' | 'empty' | 'active';
export type CalendarHeatLevel = 0 | 1 | 2 | 3 | 4;

export interface CalendarDayStat {
  date: string; // YYYY-MM-DD
  plays: number;
  durationSeconds: number;
  distinctTracks: number;
  topTrackId?: string | null;
  topTitle?: string | null;
  topArtist?: string | null;
}

export interface CalendarDayCell {
  date: string;
  day: number;
  inMonth: boolean;
  state: CalendarCellState;
  level: CalendarHeatLevel;
  plays: number;
  minutes: number;
  durationSeconds: number;
  distinctTracks: number;
  topTrackId?: string | null;
  topTitle?: string | null;
  topArtist?: string | null;
}

export interface CalendarMonthGrid {
  year: number;
  month: number; // 1..12
  ym: string;
  daysInMonth: number;
  cells: CalendarDayCell[]; // Always multiple of 7 (Monday..Sunday)
  totalPlays: number;
  totalDurationSeconds: number;
  activeDays: number;
}

export interface CalendarYearSummary {
  year: number;
  months: CalendarMonthGrid[];
  totalPlays: number;
  totalDurationSeconds: number;
  activeDays: number;
  longestStreak: number;
  peakDay: CalendarDayStat | null;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Monday = 0, Tuesday = 1, ..., Sunday = 6 */
export function mondayFirstDow(year: number, month: number, day: number): number {
  const jsDow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return jsDow === 0 ? 6 : jsDow - 1;
}

export function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Compute 5-level intensity scale per F83 spec:
 * - minutes: 0 -> 0, (0,30] -> 1, (30,60] -> 2, (60,120] -> 3, >120 -> 4
 * - plays:   0 -> 0, 1..5 -> 1, 6..10 -> 2, 11..20 -> 3, >20 -> 4
 */
export function calendarHeatLevel(metric: CalendarMetric, value: number): CalendarHeatLevel {
  if (!(value > 0)) return 0;
  if (metric === 'minutes') {
    if (value <= 30) return 1;
    if (value <= 60) return 2;
    if (value <= 120) return 3;
    return 4;
  }
  if (value <= 5) return 1;
  if (value <= 10) return 2;
  if (value <= 20) return 3;
  return 4;
}

export function buildMonthGrid(
  year: number,
  month: number,
  dayMap: Map<string, CalendarDayStat>,
  today: string,
  metric: CalendarMetric,
): CalendarMonthGrid {
  const daysInMonth = daysInCalendarMonth(year, month);
  const leading = mondayFirstDow(year, month, 1);
  const cells: CalendarDayCell[] = [];

  for (let i = 0; i < leading; i++) {
    cells.push({
      date: '',
      day: 0,
      inMonth: false,
      state: 'no-data',
      level: 0,
      plays: 0,
      minutes: 0,
      durationSeconds: 0,
      distinctTracks: 0,
    });
  }

  let totalPlays = 0;
  let totalDurationSeconds = 0;
  let activeDays = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const date = formatYmd(year, month, d);
    const stat = dayMap.get(date);
    const plays = stat?.plays || 0;
    const durationSeconds = stat?.durationSeconds || 0;
    const minutes = durationSeconds > 0 ? Math.round(durationSeconds / 60) : 0;
    const distinctTracks = stat?.distinctTracks || 0;

    let state: CalendarCellState;
    let level: CalendarHeatLevel = 0;

    if (date > today) {
      state = 'future';
    } else if (plays > 0) {
      state = 'active';
      level = calendarHeatLevel(metric, metric === 'minutes' ? minutes : plays);
      totalPlays += plays;
      totalDurationSeconds += durationSeconds;
      activeDays += 1;
    } else if (date < DETAILED_HISTORY_START) {
      state = 'no-data';
    } else {
      state = 'empty';
    }

    cells.push({
      date,
      day: d,
      inMonth: true,
      state,
      level,
      plays,
      minutes,
      durationSeconds,
      distinctTracks,
      topTrackId: stat?.topTrackId ?? null,
      topTitle: stat?.topTitle ?? null,
      topArtist: stat?.topArtist ?? null,
    });
  }

  while (cells.length % 7 !== 0) {
    cells.push({
      date: '',
      day: 0,
      inMonth: false,
      state: 'no-data',
      level: 0,
      plays: 0,
      minutes: 0,
      durationSeconds: 0,
      distinctTracks: 0,
    });
  }

  return {
    year,
    month,
    ym: `${year}-${String(month).padStart(2, '0')}`,
    daysInMonth,
    cells,
    totalPlays,
    totalDurationSeconds,
    activeDays,
  };
}

export function buildYearCalendar(
  year: number,
  days: CalendarDayStat[],
  today: string,
  metric: CalendarMetric,
): CalendarYearSummary {
  const dayMap = new Map<string, CalendarDayStat>();
  for (const d of days || []) {
    if (d?.date) dayMap.set(d.date, d);
  }

  const months: CalendarMonthGrid[] = [];
  let totalPlays = 0;
  let totalDurationSeconds = 0;
  let activeDays = 0;
  let longestStreak = 0;
  let currentStreak = 0;
  let peakDay: CalendarDayStat | null = null;

  for (let m = 1; m <= 12; m++) {
    const grid = buildMonthGrid(year, m, dayMap, today, metric);
    months.push(grid);
    totalPlays += grid.totalPlays;
    totalDurationSeconds += grid.totalDurationSeconds;
    activeDays += grid.activeDays;

    for (const cell of grid.cells) {
      if (!cell.inMonth) continue;
      if (cell.state === 'active') {
        currentStreak += 1;
        if (currentStreak > longestStreak) longestStreak = currentStreak;
        const stat = dayMap.get(cell.date);
        if (
          stat &&
          (!peakDay ||
            (metric === 'minutes'
              ? stat.durationSeconds > peakDay.durationSeconds
              : stat.plays > peakDay.plays))
        ) {
          peakDay = stat;
        }
      } else if (cell.state !== 'future') {
        currentStreak = 0;
      }
    }
  }

  return {
    year,
    months,
    totalPlays,
    totalDurationSeconds,
    activeDays,
    longestStreak,
    peakDay,
  };
}

export const ON_THIS_DAY_FORMULA_VERSION = 'f82-on-this-day-v1';
export const DETAILED_HISTORY_START = '2024-04-01';

export interface OnThisDayRawPlay {
  id: string | number;
  trackId?: string | null;
  title: string;
  artist: string;
  album?: string | null;
  persistentId?: string | null;
  durationSeconds?: number | null;
  playedAt?: number | null;
  completedAt?: number | null;
  playDate: string;
  firstPlayDate?: string | null;
  baselinePlays?: number | null;
}

export interface OnThisDayOrderedPlay {
  occurrenceKey: string;
  playId: string;
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  durationSeconds: number;
  timestampSeconds: number | null;
  playable: boolean;
}

export interface OnThisDayTopTrack {
  trackKey: string;
  trackId: string | null;
  title: string;
  artist: string;
  playCount: number;
  durationSeconds: number;
  firstTag: 'first-listen' | 'first-recorded' | null;
}

export interface OnThisDayYearCard {
  kind: 'week' | 'month' | 'year';
  label: string;
  year: number;
  yearsAgo: number;
  date: string; // YYYY-MM-DD
  playCount: number;
  distinctTracks: number;
  totalDurationSeconds: number;
  topArtist: { name: string; playCount: number; durationSeconds: number } | null;
  topTracks: OnThisDayTopTrack[];
  orderedPlays: OnThisDayOrderedPlay[];
  playableCount: number;
  unplayableCount: number;
  missingTimeCount: number;
}

export interface OnThisDayResult {
  formulaVersion: string;
  anchorDate: string;
  targetDates: string[];
  years: OnThisDayYearCard[];
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function normalizeEpochSeconds(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
}

function shiftYmdDays(ymd: string, deltaDays: number): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return ymd;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

function shiftYmdMonths(ymd: string, deltaMonths: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1 + deltaMonths;
  const day = Number(m[3]);
  const targetYear = year + Math.floor(month / 12);
  const targetMonth = ((month % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export interface OnThisDayTargetEntry {
  date: string;
  kind: 'week' | 'month' | 'year';
  label: string;
  yearsAgo: number;
}

export function onThisDayTargetEntries(
  anchorDate: string,
  minDate: string = DETAILED_HISTORY_START,
  options: { includeRecent?: boolean } = {},
): OnThisDayTargetEntry[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(anchorDate);
  if (!m) return [];
  const anchorYear = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const minYear = Number(minDate.slice(0, 4)) || 2024;

  const out: OnThisDayTargetEntry[] = [];
  const seen = new Set<string>();

  if (options.includeRecent) {
    const weekAgo = shiftYmdDays(anchorDate, -7);
    if (weekAgo >= minDate && weekAgo < anchorDate && !seen.has(weekAgo)) {
      seen.add(weekAgo);
      out.push({ date: weekAgo, kind: 'week', label: '1 tuần trước', yearsAgo: 0 });
    }
    const monthAgo = shiftYmdMonths(anchorDate, -1);
    if (monthAgo >= minDate && monthAgo < anchorDate && !seen.has(monthAgo)) {
      seen.add(monthAgo);
      out.push({ date: monthAgo, kind: 'month', label: '1 tháng trước', yearsAgo: 0 });
    }
  }

  for (let y = anchorYear - 1; y >= minYear; y--) {
    if (month === 2 && day === 29 && !isLeapYear(y)) continue;
    const candidate = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (candidate < minDate || seen.has(candidate)) continue;
    seen.add(candidate);
    const diff = Math.max(1, anchorYear - y);
    out.push({ date: candidate, kind: 'year', label: `${diff} năm trước`, yearsAgo: diff });
  }
  return out;
}

/**
 * Compute exact ISO previous-year dates matching month & day of `anchorDate`,
 * bounded by `minDate` (default 2024-04-01).
 * - Feb 29 matches ONLY leap years (never substituted with Feb 28).
 * - Sorted most recent year first.
 */
export function onThisDayTargetDates(
  anchorDate: string,
  minDate: string = DETAILED_HISTORY_START,
  options: { includeRecent?: boolean } = {},
): string[] {
  return onThisDayTargetEntries(anchorDate, minDate, options).map(e => e.date);
}

export function buildOnThisDay(
  anchorDate: string,
  rawPlays: OnThisDayRawPlay[],
  options: { minDate?: string; includeRecent?: boolean } = {},
): OnThisDayResult {
  const minDate = options.minDate ?? DETAILED_HISTORY_START;
  const targetEntries = onThisDayTargetEntries(anchorDate, minDate, { includeRecent: options.includeRecent });
  const targetDates = targetEntries.map(e => e.date);
  const targetSet = new Set(targetDates);

  const byDate = new Map<string, OnThisDayRawPlay[]>();
  for (const raw of rawPlays || []) {
    if (!raw?.playDate || !targetSet.has(raw.playDate)) continue;
    const list = byDate.get(raw.playDate) || [];
    list.push(raw);
    byDate.set(raw.playDate, list);
  }

  const years: OnThisDayYearCard[] = [];

  for (const entry of targetEntries) {
    const date = entry.date;
    const list = byDate.get(date);
    if (!list || list.length === 0) continue;

    const year = Number(date.slice(0, 4));
    let totalDurationSeconds = 0;
    let missingTimeCount = 0;

    const orderedPlays: OnThisDayOrderedPlay[] = [];
    const artistMap = new Map<string, { name: string; playCount: number; durationSeconds: number }>();
    const trackMap = new Map<string, {
      trackKey: string;
      trackId: string | null;
      title: string;
      artist: string;
      playCount: number;
      durationSeconds: number;
      firstTag: 'first-listen' | 'first-recorded' | null;
    }>();

    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      const title = String(raw.title || 'Chưa rõ tên bài');
      const artist = String(raw.artist || 'Chưa rõ nghệ sĩ');
      const trackId = raw.trackId ? String(raw.trackId) : null;
      const trackKey = trackId || `${artist.toLocaleLowerCase()}\u001f${title.toLocaleLowerCase()}`;
      const dur = Number.isFinite(raw.durationSeconds) && Number(raw.durationSeconds) > 0
        ? Math.round(Number(raw.durationSeconds))
        : 0;
      totalDurationSeconds += dur;

      const ts = normalizeEpochSeconds(raw.playedAt) ?? normalizeEpochSeconds(raw.completedAt);
      if (ts === null) missingTimeCount += 1;

      const pid = raw.persistentId ? String(raw.persistentId).trim() : '';
      orderedPlays.push({
        occurrenceKey: `${raw.id ?? i}:${i}`,
        playId: String(raw.id ?? i),
        trackId,
        title,
        artist,
        album: raw.album ? String(raw.album) : undefined,
        persistentId: pid || undefined,
        durationSeconds: dur,
        timestampSeconds: ts,
        playable: !!pid,
      });

      const ar = artistMap.get(artist);
      if (ar) {
        ar.playCount += 1;
        ar.durationSeconds += dur;
      } else {
        artistMap.set(artist, { name: artist, playCount: 1, durationSeconds: dur });
      }

      const isFirstOnThisDate = raw.firstPlayDate === date;
      const firstTag: 'first-listen' | 'first-recorded' | null = !isFirstOnThisDate
        ? null
        : raw.baselinePlays === 0
          ? 'first-listen'
          : 'first-recorded';

      const tr = trackMap.get(trackKey);
      if (tr) {
        tr.playCount += 1;
        tr.durationSeconds += dur;
      } else {
        trackMap.set(trackKey, {
          trackKey,
          trackId,
          title,
          artist,
          playCount: 1,
          durationSeconds: dur,
          firstTag,
        });
      }
    }

    // Sort orderedPlays chronologically (timed plays first, then untimed in original order)
    orderedPlays.sort((a, b) => {
      if (a.timestampSeconds !== null && b.timestampSeconds !== null) {
        return a.timestampSeconds - b.timestampSeconds;
      }
      if (a.timestampSeconds !== null) return -1;
      if (b.timestampSeconds !== null) return 1;
      return 0;
    });

    const topArtist = [...artistMap.values()].sort(
      (a, b) => b.playCount - a.playCount || b.durationSeconds - a.durationSeconds || a.name.localeCompare(b.name),
    )[0] ?? null;

    const topTracks = [...trackMap.values()]
      .sort(
        (a, b) =>
          b.playCount - a.playCount ||
          b.durationSeconds - a.durationSeconds ||
          (a.trackId || a.title).localeCompare(b.trackId || b.title),
      )
      .slice(0, 3);

    const playableCount = orderedPlays.filter(p => p.playable).length;

    years.push({
      kind: entry.kind,
      label: entry.label,
      year,
      yearsAgo: entry.yearsAgo,
      date,
      playCount: list.length,
      distinctTracks: trackMap.size,
      totalDurationSeconds,
      topArtist,
      topTracks,
      orderedPlays,
      playableCount,
      unplayableCount: orderedPlays.length - playableCount,
      missingTimeCount,
    });
  }

  return {
    formulaVersion: ON_THIS_DAY_FORMULA_VERSION,
    anchorDate,
    targetDates,
    years,
  };
}

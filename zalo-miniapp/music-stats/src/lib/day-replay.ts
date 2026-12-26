export type DayReplayContext = 'normal' | 'sleep' | 'read' | 'work' | 'unknown';

export interface DayReplayRawPlay {
  id: string | number;
  trackId?: string | null;
  title: string;
  artist: string;
  album?: string | null;
  persistentId?: string | null;
  durationSeconds?: number | null;
  /** Unix timestamp in seconds (or ms) when play started, if known. */
  playedAt?: number | null;
  /** Unix timestamp in seconds (or ms) when play completed, if known. */
  completedAt?: number | null;
  /** Local VN date YYYY-MM-DD. */
  playDate?: string | null;
  hour?: number | null;
  minute?: number | null;
  source?: string | null;
  context?: DayReplayContext | null;
  sessionId?: string | null;
}

export interface DayReplayFilters {
  includeNormal: boolean;
  includeSleep: boolean;
  includeRead: boolean;
  includeWork: boolean;
  includeUnknown: boolean;
}

export const DEFAULT_DAY_REPLAY_FILTERS: DayReplayFilters = {
  includeNormal: true,
  includeSleep: true,
  includeRead: true,
  includeWork: true,
  includeUnknown: true,
};

export interface DayReplayOccurrence {
  occurrenceKey: string;
  playId: string;
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  durationSeconds: number;
  timestampSeconds: number | null;
  timestampKind: 'start' | 'completed' | 'none';
  localTimeLabel: string;
  source: string;
  context: DayReplayContext;
  timestampTie: boolean;
  playable: boolean;
  sessionId?: string;
}

export interface DayReplaySessionGroup {
  id: string;
  label: string;
  isTimeInferred: boolean;
  startLabel: string;
  items: DayReplayOccurrence[];
}

export interface DayReplayResult {
  date: string;
  filters: DayReplayFilters;
  ordered: DayReplayOccurrence[];
  sessions: DayReplaySessionGroup[];
  unordered: DayReplayOccurrence[];
  summary: {
    totalPlays: number;
    orderedPlays: number;
    unorderedPlays: number;
    distinctTracks: number;
    repeatCount: number;
    totalDurationSeconds: number;
    playableOrderedCount: number;
    unplayableOrderedCount: number;
    orderCoveragePct: number;
    hasTimestampTies: boolean;
  };
}

const SESSION_GAP_SECONDS = 30 * 60; // 30 minutes visual grouping gap

function normalizeEpochSeconds(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
}

/** Format Unix seconds in Vietnam local time (UTC+7) as HH:mm. */
export function formatVnTime(epochSeconds: number | null): string {
  if (epochSeconds == null || !Number.isFinite(epochSeconds) || epochSeconds <= 0) return '—';
  const d = new Date((epochSeconds + 7 * 3600) * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function shiftDateYmd(date: string, deltaDays: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(ms)) return date;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

export function shiftDateMonths(date: string, deltaMonths: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1 + deltaMonths;
  const day = Number(m[3]);
  const targetYear = year + Math.floor(month / 12);
  const targetMonth = ((month % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function formatVnDateShort(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  return `${Number(m[3])}/${Number(m[2])}/${m[1]}`;
}

function normalizeContext(raw: DayReplayRawPlay): DayReplayContext {
  if (raw.context === 'sleep' || raw.context === 'read' || raw.context === 'work' || raw.context === 'normal' || raw.context === 'unknown') {
    return raw.context;
  }
  return 'unknown';
}

function passesFilter(context: DayReplayContext, filters: DayReplayFilters): boolean {
  if (context === 'sleep') return filters.includeSleep;
  if (context === 'read') return filters.includeRead;
  if (context === 'work') return filters.includeWork;
  if (context === 'unknown') return filters.includeUnknown;
  return filters.includeNormal;
}

export function buildDayReplay(
  date: string,
  rawPlays: DayReplayRawPlay[],
  filters: DayReplayFilters = DEFAULT_DAY_REPLAY_FILTERS,
): DayReplayResult {
  const ordered: DayReplayOccurrence[] = [];
  const unordered: DayReplayOccurrence[] = [];

  for (let i = 0; i < (rawPlays || []).length; i++) {
    const raw = rawPlays[i];
    if (!raw) continue;
    if (raw.playDate && raw.playDate !== date) continue;
    const context = normalizeContext(raw);
    if (!passesFilter(context, filters)) continue;

    const startTs = normalizeEpochSeconds(raw.playedAt);
    const completedTs = normalizeEpochSeconds(raw.completedAt);
    const ts = startTs ?? completedTs;
    const timestampKind: DayReplayOccurrence['timestampKind'] =
      startTs !== null ? 'start' : completedTs !== null ? 'completed' : 'none';
    const pid = raw.persistentId ? String(raw.persistentId).trim() : '';
    const dur = Number.isFinite(raw.durationSeconds) && Number(raw.durationSeconds) > 0 ? Number(raw.durationSeconds) : 0;

    const item: DayReplayOccurrence = {
      occurrenceKey: `${raw.id ?? i}:${i}`,
      playId: String(raw.id ?? i),
      trackId: raw.trackId ? String(raw.trackId) : null,
      title: String(raw.title || 'Chưa rõ tên bài'),
      artist: String(raw.artist || 'Chưa rõ nghệ sĩ'),
      album: raw.album ? String(raw.album) : undefined,
      persistentId: pid || undefined,
      durationSeconds: dur,
      timestampSeconds: ts,
      timestampKind,
      localTimeLabel: ts !== null ? formatVnTime(ts) : '—',
      source: String(raw.source || 'unknown'),
      context,
      timestampTie: false,
      playable: !!pid,
      sessionId: raw.sessionId ? String(raw.sessionId) : undefined,
    };

    if (ts !== null) ordered.push(item);
    else unordered.push(item);
  }

  // Chronological ascending order; preserve original relative order on ties without claiming chronology
  ordered.sort((a, b) => (a.timestampSeconds! - b.timestampSeconds!));

  // Mark exact timestamp ties (when no distinct sequence/session guarantees order)
  let hasTimestampTies = false;
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].timestampSeconds === ordered[i - 1].timestampSeconds) {
      ordered[i].timestampTie = true;
      ordered[i - 1].timestampTie = true;
      hasTimestampTies = true;
    }
  }

  // Build visual session groups (true sessionId if present, else gap >= 30 min labeled "Nhóm theo thời gian")
  const sessions: DayReplaySessionGroup[] = [];
  for (const item of ordered) {
    const prevGroup = sessions[sessions.length - 1];
    const prevItem = prevGroup ? prevGroup.items[prevGroup.items.length - 1] : null;
    const sameTrueSession = !!(item.sessionId && prevItem?.sessionId && item.sessionId === prevItem.sessionId);
    const withinGap = !!(
      prevItem
      && !item.sessionId
      && !prevItem.sessionId
      && item.timestampSeconds !== null
      && prevItem.timestampSeconds !== null
      && item.timestampSeconds - prevItem.timestampSeconds < SESSION_GAP_SECONDS
    );
    if (prevGroup && (sameTrueSession || withinGap)) {
      prevGroup.items.push(item);
    } else {
      const idx = sessions.length + 1;
      sessions.push({
        id: item.sessionId || `time-group-${idx}`,
        label: item.sessionId ? `Phiên nghe #${idx}` : `Nhóm theo thời gian · ${item.localTimeLabel}`,
        isTimeInferred: !item.sessionId,
        startLabel: item.localTimeLabel,
        items: [item],
      });
    }
  }

  // Summary across all filtered occurrences
  const allFiltered = [...ordered, ...unordered];
  const distinctKeys = new Set<string>();
  let totalDurationSeconds = 0;
  for (const item of allFiltered) {
    distinctKeys.add(item.trackId || `${item.artist.toLocaleLowerCase()}\u001f${item.title.toLocaleLowerCase()}`);
    totalDurationSeconds += item.durationSeconds;
  }
  const playableOrderedCount = ordered.filter(i => i.playable).length;
  const totalPlays = allFiltered.length;
  const orderCoveragePct = totalPlays > 0 ? Math.round((ordered.length / totalPlays) * 100) : 0;

  return {
    date,
    filters,
    ordered,
    sessions,
    unordered,
    summary: {
      totalPlays,
      orderedPlays: ordered.length,
      unorderedPlays: unordered.length,
      distinctTracks: distinctKeys.size,
      repeatCount: Math.max(0, totalPlays - distinctKeys.size),
      totalDurationSeconds,
      playableOrderedCount,
      unplayableOrderedCount: ordered.length - playableOrderedCount,
      orderCoveragePct,
      hasTimestampTies,
    },
  };
}

/**
 * Build the ordered replay tail starting from `startIndex`.
 * - Always excludes non-playable / outside-library rows.
 * - When `dedupe` is true (e.g. Play From Here), keeps only the first occurrence of each track from `startIndex` onward.
 */
export function buildReplayQueueSlice(
  ordered: DayReplayOccurrence[],
  startIndex = 0,
  options: { dedupe?: boolean } = {},
): { playable: DayReplayOccurrence[]; skippedCount: number } {
  const slice = ordered.slice(Math.max(0, startIndex));
  const seen = new Set<string>();
  const playable: DayReplayOccurrence[] = [];
  let skippedCount = 0;
  for (const item of slice) {
    if (!item.playable) {
      skippedCount++;
      continue;
    }
    if (options.dedupe) {
      const key = item.trackId || item.persistentId || `${item.artist.toLocaleLowerCase()}\u001f${item.title.toLocaleLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    playable.push(item);
  }
  return { playable, skippedCount };
}

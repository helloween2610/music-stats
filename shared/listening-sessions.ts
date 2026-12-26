export const SESSIONS_FORMULA_VERSION = 'f73-sessions-v1';
export const SESSION_GAP_SECONDS = 30 * 60; // 30 minutes
export const OVERLAP_TOLERANCE_SECONDS = 5;

export type ListeningMode = 'normal' | 'sleep' | 'read' | 'work' | 'unknown';

export interface SessionRawPlay {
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
  context?: ListeningMode | string | null;
  device?: string | null;
  sessionId?: string | null;
}

export interface SessionPlayItem {
  occurrenceKey: string;
  playId: string;
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  durationSeconds: number;
  hasValidDuration: boolean;
  startSeconds: number;
  endSeconds: number;
  startEstimated: boolean;
  endEstimated: boolean;
  playDate: string;
  localTimeLabel: string;
  source: string;
  mode: ListeningMode;
  device?: string;
  playable: boolean;
  gapFromPreviousSeconds: number | null;
  overlapsPrevious: boolean;
}

export interface UnassignedPlayItem {
  occurrenceKey: string;
  playId: string;
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  durationSeconds: number;
  hasValidDuration: boolean;
  playDate: string;
  source: string;
  mode: ListeningMode;
  playable: boolean;
}

export interface ListeningSession {
  id: string;
  startDate: string;
  endDate: string;
  startSeconds: number;
  endSeconds: number;
  startTimeLabel: string;
  endTimeLabel: string;
  crossesMidnight: boolean;
  continuedFromPreviousDay: boolean;
  playCount: number;
  distinctTracks: number;
  distinctArtists: number;
  repeatCount: number;
  nominalDurationSeconds: number;
  spanDurationSeconds: number;
  missingDurationCount: number;
  hasEstimatedTiming: boolean;
  hasOverlap: boolean;
  modes: Record<ListeningMode, number>;
  topArtists: string[];
  items: SessionPlayItem[];
}

export interface ListeningSessionsSummary {
  sessionCount: number;
  totalPlays: number;
  assignedPlays: number;
  unassignedPlays: number;
  totalNominalDurationSeconds: number;
  medianNominalSeconds: number;
  avgNominalSeconds: number;
  medianSpanSeconds: number;
  avgSpanSeconds: number;
  longestSessionId: string | null;
  longestNominalSeconds: number;
  longestSpanSeconds: number;
  missingDurationCount: number;
  overlapSessionCount: number;
}

export interface ListeningSessionsResult {
  formulaVersion: string;
  range: { from: string; to: string };
  sessions: ListeningSession[];
  unassigned: UnassignedPlayItem[];
  summary: ListeningSessionsSummary;
}

function normalizeEpochSeconds(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
}

export function vnDateFromEpoch(epochSeconds: number): string {
  return new Date((epochSeconds + 7 * 3600) * 1000).toISOString().slice(0, 10);
}

export function formatVnTimeHHMM(epochSeconds: number): string {
  const d = new Date((epochSeconds + 7 * 3600) * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function normalizeListeningMode(value: unknown): ListeningMode {
  if (value === 'normal' || value === 'sleep' || value === 'read' || value === 'work' || value === 'unknown') {
    return value;
  }
  return 'unknown';
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function comparePlayId(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return a.localeCompare(b);
}

/**
 * Group canonical plays into listening sessions using the F73 contract:
 * - Sort timed plays by (startSeconds ASC, playId ASC).
 * - Keep in same session while next.startSeconds - sessionMaxEndSeconds <= 30 min (1800s).
 * - Do NOT split on mode change, device change, or midnight crossing.
 * - Plays without valid start/completed timestamps go to `unassigned`.
 * - Sessions belong to `startDate` when counting in `[from, to]`.
 * - When `includeOverlappingRange` is true (e.g. Day Replay for a single day),
 *   sessions that started on an earlier day and cross into `[from, to]` are also included
 *   with `continuedFromPreviousDay = true`.
 */
export function buildListeningSessions(
  rawPlays: SessionRawPlay[],
  range: { from: string; to: string },
  options: { includeOverlappingRange?: boolean; gapSeconds?: number } = {},
): ListeningSessionsResult {
  const gapSeconds = options.gapSeconds ?? SESSION_GAP_SECONDS;
  const includeOverlapping = !!options.includeOverlappingRange;

  const timed: SessionPlayItem[] = [];
  const unassignedAll: UnassignedPlayItem[] = [];

  for (let i = 0; i < (rawPlays || []).length; i++) {
    const raw = rawPlays[i];
    if (!raw) continue;

    const playedTs = normalizeEpochSeconds(raw.playedAt);
    const completedTs = normalizeEpochSeconds(raw.completedAt);
    const dur = Number.isFinite(raw.durationSeconds) && Number(raw.durationSeconds) > 0
      ? Math.round(Number(raw.durationSeconds))
      : 0;
    const hasValidDuration = dur > 0;
    const mode = normalizeListeningMode(raw.context);
    const playId = String(raw.id ?? i);
    const pid = raw.persistentId ? String(raw.persistentId).trim() : '';

    if (playedTs === null && completedTs === null) {
      const playDate = raw.playDate && /^\d{4}-\d{2}-\d{2}$/.test(raw.playDate) ? raw.playDate : '';
      if (playDate && playDate >= range.from && playDate <= range.to) {
        unassignedAll.push({
          occurrenceKey: `${playId}:${i}`,
          playId,
          trackId: raw.trackId ? String(raw.trackId) : null,
          title: String(raw.title || 'Chưa rõ tên bài'),
          artist: String(raw.artist || 'Chưa rõ nghệ sĩ'),
          album: raw.album ? String(raw.album) : undefined,
          persistentId: pid || undefined,
          durationSeconds: dur,
          hasValidDuration,
          playDate,
          source: String(raw.source || 'unknown'),
          mode,
          playable: !!pid,
        });
      }
      continue;
    }

    let startSeconds: number;
    let startEstimated = false;
    let endSeconds: number;
    let endEstimated = false;

    if (playedTs !== null && completedTs !== null && completedTs > playedTs) {
      // Both distinct start and completion timestamps exist
      startSeconds = playedTs;
      endSeconds = completedTs;
    } else if (completedTs !== null && (playedTs === null || completedTs === playedTs)) {
      // Only a completion timestamp (or played_at === completed_at, as in native/Last.fm rows):
      // estimate start by subtracting track duration when available.
      endSeconds = completedTs;
      if (hasValidDuration) {
        startSeconds = Math.max(1, completedTs - dur);
        startEstimated = true;
      } else {
        startSeconds = completedTs;
        startEstimated = true;
      }
    } else {
      // Only playedAt is known (or completedTs < playedTs)
      startSeconds = playedTs!;
      if (hasValidDuration) {
        endSeconds = startSeconds + dur;
        endEstimated = true;
      } else {
        endSeconds = startSeconds;
        endEstimated = true;
      }
    }

    const playDate = raw.playDate && /^\d{4}-\d{2}-\d{2}$/.test(raw.playDate)
      ? raw.playDate
      : vnDateFromEpoch(startSeconds);

    timed.push({
      occurrenceKey: `${playId}:${i}`,
      playId,
      trackId: raw.trackId ? String(raw.trackId) : null,
      title: String(raw.title || 'Chưa rõ tên bài'),
      artist: String(raw.artist || 'Chưa rõ nghệ sĩ'),
      album: raw.album ? String(raw.album) : undefined,
      persistentId: pid || undefined,
      durationSeconds: dur,
      hasValidDuration,
      startSeconds,
      endSeconds,
      startEstimated,
      endEstimated,
      playDate,
      localTimeLabel: formatVnTimeHHMM(startSeconds),
      source: String(raw.source || 'unknown'),
      mode,
      device: raw.device ? String(raw.device) : undefined,
      playable: !!pid,
      gapFromPreviousSeconds: null,
      overlapsPrevious: false,
    });
  }

  timed.sort((a, b) => (a.startSeconds - b.startSeconds) || comparePlayId(a.playId, b.playId));

  // Cluster into sessions using maxEndSeconds of the active session
  const rawGroups: Array<{ items: SessionPlayItem[]; maxEndSeconds: number }> = [];
  for (const item of timed) {
    const active = rawGroups[rawGroups.length - 1];
    if (!active) {
      rawGroups.push({ items: [item], maxEndSeconds: item.endSeconds });
      continue;
    }
    const gap = item.startSeconds - active.maxEndSeconds;
    if (gap <= gapSeconds) {
      item.gapFromPreviousSeconds = Math.max(0, gap);
      item.overlapsPrevious = gap < -OVERLAP_TOLERANCE_SECONDS;
      active.items.push(item);
      if (item.endSeconds > active.maxEndSeconds) active.maxEndSeconds = item.endSeconds;
    } else {
      rawGroups.push({ items: [item], maxEndSeconds: item.endSeconds });
    }
  }

  const sessions: ListeningSession[] = [];
  for (const group of rawGroups) {
    const first = group.items[0];
    const last = group.items[group.items.length - 1];
    const startDate = vnDateFromEpoch(first.startSeconds);
    const endDate = vnDateFromEpoch(group.maxEndSeconds);

    const startsInRange = startDate >= range.from && startDate <= range.to;
    const overlapsRange = endDate >= range.from && startDate <= range.to;
    if (!startsInRange && !(includeOverlapping && overlapsRange)) continue;

    const distinctTrackSet = new Set<string>();
    const artistCounts = new Map<string, number>();
    const modes: Record<ListeningMode, number> = { normal: 0, sleep: 0, read: 0, work: 0, unknown: 0 };
    let nominalDurationSeconds = 0;
    let missingDurationCount = 0;
    let hasEstimatedTiming = false;
    let hasOverlap = false;

    for (const it of group.items) {
      const tk = it.trackId || `${it.artist.toLocaleLowerCase()}\u001f${it.title.toLocaleLowerCase()}`;
      distinctTrackSet.add(tk);
      if (it.artist) artistCounts.set(it.artist, (artistCounts.get(it.artist) || 0) + 1);
      modes[it.mode] += 1;
      if (it.hasValidDuration) nominalDurationSeconds += it.durationSeconds;
      else missingDurationCount += 1;
      if (it.startEstimated || it.endEstimated) hasEstimatedTiming = true;
      if (it.overlapsPrevious) hasOverlap = true;
    }

    const topArtists = [...artistCounts.entries()]
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([name]) => name);

    const spanDurationSeconds = Math.max(0, group.maxEndSeconds - first.startSeconds);

    sessions.push({
      id: `session:${first.startSeconds}:${first.playId}`,
      startDate,
      endDate,
      startSeconds: first.startSeconds,
      endSeconds: group.maxEndSeconds,
      startTimeLabel: formatVnTimeHHMM(first.startSeconds),
      endTimeLabel: formatVnTimeHHMM(group.maxEndSeconds),
      crossesMidnight: startDate !== endDate,
      continuedFromPreviousDay: startDate < range.from && endDate >= range.from,
      playCount: group.items.length,
      distinctTracks: distinctTrackSet.size,
      distinctArtists: artistCounts.size,
      repeatCount: Math.max(0, group.items.length - distinctTrackSet.size),
      nominalDurationSeconds,
      spanDurationSeconds,
      missingDurationCount,
      hasEstimatedTiming,
      hasOverlap,
      modes,
      topArtists,
      items: group.items,
    });
  }

  // Summary counts only sessions starting in [from, to] (per spec: "Phiên thuộc ngày bắt đầu khi đếm số phiên")
  const countedSessions = sessions.filter(s => s.startDate >= range.from && s.startDate <= range.to);
  const nominalList = countedSessions.map(s => s.nominalDurationSeconds);
  const spanList = countedSessions.map(s => s.spanDurationSeconds);
  const totalNominalDurationSeconds = nominalList.reduce((acc, v) => acc + v, 0);
  const assignedPlays = countedSessions.reduce((acc, s) => acc + s.playCount, 0);
  const missingDurationCount =
    countedSessions.reduce((acc, s) => acc + s.missingDurationCount, 0) +
    unassignedAll.filter(u => !u.hasValidDuration).length;
  const overlapSessionCount = countedSessions.filter(s => s.hasOverlap).length;

  let longest: ListeningSession | null = null;
  for (const s of countedSessions) {
    if (
      !longest ||
      s.nominalDurationSeconds > longest.nominalDurationSeconds ||
      (s.nominalDurationSeconds === longest.nominalDurationSeconds && s.spanDurationSeconds > longest.spanDurationSeconds)
    ) {
      longest = s;
    }
  }

  return {
    formulaVersion: SESSIONS_FORMULA_VERSION,
    range,
    sessions,
    unassigned: unassignedAll,
    summary: {
      sessionCount: countedSessions.length,
      totalPlays: assignedPlays + unassignedAll.length,
      assignedPlays,
      unassignedPlays: unassignedAll.length,
      totalNominalDurationSeconds,
      medianNominalSeconds: median(nominalList),
      avgNominalSeconds: countedSessions.length ? Math.round(totalNominalDurationSeconds / countedSessions.length) : 0,
      medianSpanSeconds: median(spanList),
      avgSpanSeconds: countedSessions.length ? Math.round(spanList.reduce((a, b) => a + b, 0) / countedSessions.length) : 0,
      longestSessionId: longest?.id ?? null,
      longestNominalSeconds: longest?.nominalDurationSeconds ?? 0,
      longestSpanSeconds: longest?.spanDurationSeconds ?? 0,
      missingDurationCount,
      overlapSessionCount,
    },
  };
}

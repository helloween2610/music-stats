import {
  buildListeningSessions,
  normalizeListeningMode,
  vnDateFromEpoch,
  type ListeningMode,
  type ListeningSession,
  type SessionRawPlay,
} from './listening-sessions.ts';

export const MODES_FORMULA_VERSION = 'f76-modes-v1';

export const ALL_LISTENING_MODES: readonly ListeningMode[] = [
  'normal',
  'work',
  'read',
  'sleep',
  'unknown',
] as const;

export const CONFIRMED_LISTENING_MODES: readonly ListeningMode[] = [
  'normal',
  'work',
  'read',
  'sleep',
] as const;

export interface ModeRawPlay extends SessionRawPlay {
  hasIntent?: boolean | null;
}

export interface ModeTopTrack {
  trackKey: string;
  trackId: string | null;
  title: string;
  artist: string;
  playCount: number;
  nominalDurationSeconds: number;
}

export interface ModeTopArtist {
  artist: string;
  playCount: number;
  distinctTracks: number;
  nominalDurationSeconds: number;
}

export interface ModeBucketStats {
  mode: ListeningMode;
  playCount: number;
  nominalDurationSeconds: number;
  sharePct: number;
  activeDays: number;
  sessionCount: number;
  topTracks: ModeTopTrack[];
  topArtists: ModeTopArtist[];
}

export interface BehaviorTrackInsight {
  trackKey: string;
  trackId: string | null;
  title: string;
  artist: string;
  totalPlays: number;
  modes: Record<ListeningMode, number>;
  evidence: string;
}

export interface ListeningModesResult {
  formulaVersion: string;
  range: { from: string; to: string };
  totalPlays: number;
  totalNominalDurationSeconds: number;
  totalSessions: number;
  buckets: ModeBucketStats[];
  sessionsByMode: Record<ListeningMode, ListeningSession[]>;
  behaviors: {
    readOnly: BehaviorTrackInsight[];
    multiMode: BehaviorTrackInsight[];
    backgroundToIntentional: BehaviorTrackInsight[];
  };
}

function normalizeEpochSeconds(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
}

function emptyModeCounts(): Record<ListeningMode, number> {
  return { normal: 0, work: 0, read: 0, sleep: 0, unknown: 0 };
}

/**
 * Compute F76 Listening Mode Analytics at the play level (never collapsing a session
 * into its first play's mode, and never applying ranking coefficients to reported duration).
 */
export function buildListeningModes(
  rawPlays: ModeRawPlay[],
  range: { from: string; to: string },
): ListeningModesResult {
  // Reuse F73 session clustering so session counts & drilldown match F73 exactly.
  const sessionRes = buildListeningSessions(rawPlays, range, { includeOverlappingRange: false });

  // Index sessions by each mode they contain (a session with multiple modes appears in each,
  // and `totalSessions` is the true distinct session count — never the horizontal sum).
  const sessionsByMode: Record<ListeningMode, ListeningSession[]> = {
    normal: [],
    work: [],
    read: [],
    sleep: [],
    unknown: [],
  };
  const descSessions = [...sessionRes.sessions].sort((a, b) => b.startSeconds - a.startSeconds);
  for (const s of descSessions) {
    for (const mode of ALL_LISTENING_MODES) {
      if (s.modes[mode] > 0) sessionsByMode[mode].push(s);
    }
  }

  // Filter plays belonging to [range.from, range.to] at play_date level.
  type NormalizedPlay = {
    trackKey: string;
    trackId: string | null;
    title: string;
    artist: string;
    playDate: string;
    sortTs: number;
    durationSeconds: number;
    mode: ListeningMode;
    hasIntent: boolean;
  };

  const inRangePlays: NormalizedPlay[] = [];
  for (let i = 0; i < (rawPlays || []).length; i++) {
    const raw = rawPlays[i];
    if (!raw) continue;
    const ts = normalizeEpochSeconds(raw.playedAt) ?? normalizeEpochSeconds(raw.completedAt);
    const playDate =
      raw.playDate && /^\d{4}-\d{2}-\d{2}$/.test(raw.playDate)
        ? raw.playDate
        : ts !== null
          ? vnDateFromEpoch(ts)
          : '';
    if (!playDate || playDate < range.from || playDate > range.to) continue;

    const title = String(raw.title || 'Chưa rõ tên bài');
    const artist = String(raw.artist || 'Chưa rõ nghệ sĩ');
    const trackId = raw.trackId ? String(raw.trackId) : null;
    const trackKey = trackId || `${artist.toLocaleLowerCase()}\u001f${title.toLocaleLowerCase()}`;
    const durationSeconds =
      Number.isFinite(raw.durationSeconds) && Number(raw.durationSeconds) > 0
        ? Math.round(Number(raw.durationSeconds))
        : 0;
    const mode = normalizeListeningMode(raw.context);

    inRangePlays.push({
      trackKey,
      trackId,
      title,
      artist,
      playDate,
      sortTs: ts ?? Date.parse(`${playDate}T00:00:00Z`) / 1000,
      durationSeconds,
      mode,
      hasIntent: raw.hasIntent === true,
    });
  }

  inRangePlays.sort((a, b) => a.sortTs - b.sortTs);

  const totalPlays = inRangePlays.length;
  let totalNominalDurationSeconds = 0;

  // Per-mode accumulators
  const bucketAcc = new Map<
    ListeningMode,
    {
      playCount: number;
      nominalDurationSeconds: number;
      days: Set<string>;
      tracks: Map<string, ModeTopTrack>;
      artists: Map<string, { artist: string; playCount: number; tracks: Set<string>; nominalDurationSeconds: number }>;
    }
  >();
  for (const mode of ALL_LISTENING_MODES) {
    bucketAcc.set(mode, {
      playCount: 0,
      nominalDurationSeconds: 0,
      days: new Set(),
      tracks: new Map(),
      artists: new Map(),
    });
  }

  // Per-track accumulators for behavioral insights
  const trackHistory = new Map<
    string,
    {
      trackKey: string;
      trackId: string | null;
      title: string;
      artist: string;
      modes: Record<ListeningMode, number>;
      plays: NormalizedPlay[];
    }
  >();

  for (const p of inRangePlays) {
    totalNominalDurationSeconds += p.durationSeconds;
    const acc = bucketAcc.get(p.mode)!;
    acc.playCount += 1;
    acc.nominalDurationSeconds += p.durationSeconds;
    acc.days.add(p.playDate);

    const tr = acc.tracks.get(p.trackKey);
    if (tr) {
      tr.playCount += 1;
      tr.nominalDurationSeconds += p.durationSeconds;
    } else {
      acc.tracks.set(p.trackKey, {
        trackKey: p.trackKey,
        trackId: p.trackId,
        title: p.title,
        artist: p.artist,
        playCount: 1,
        nominalDurationSeconds: p.durationSeconds,
      });
    }

    const ar = acc.artists.get(p.artist);
    if (ar) {
      ar.playCount += 1;
      ar.nominalDurationSeconds += p.durationSeconds;
      ar.tracks.add(p.trackKey);
    } else {
      acc.artists.set(p.artist, {
        artist: p.artist,
        playCount: 1,
        nominalDurationSeconds: p.durationSeconds,
        tracks: new Set([p.trackKey]),
      });
    }

    let th = trackHistory.get(p.trackKey);
    if (!th) {
      th = {
        trackKey: p.trackKey,
        trackId: p.trackId,
        title: p.title,
        artist: p.artist,
        modes: emptyModeCounts(),
        plays: [],
      };
      trackHistory.set(p.trackKey, th);
    }
    th.modes[p.mode] += 1;
    th.plays.push(p);
  }

  const buckets: ModeBucketStats[] = ALL_LISTENING_MODES.map(mode => {
    const acc = bucketAcc.get(mode)!;
    const topTracks = [...acc.tracks.values()]
      .sort((a, b) => b.playCount - a.playCount || b.nominalDurationSeconds - a.nominalDurationSeconds || a.title.localeCompare(b.title))
      .slice(0, 10);
    const topArtists: ModeTopArtist[] = [...acc.artists.values()]
      .sort((a, b) => b.playCount - a.playCount || b.nominalDurationSeconds - a.nominalDurationSeconds || a.artist.localeCompare(b.artist))
      .slice(0, 10)
      .map(a => ({
        artist: a.artist,
        playCount: a.playCount,
        distinctTracks: a.tracks.size,
        nominalDurationSeconds: a.nominalDurationSeconds,
      }));
    return {
      mode,
      playCount: acc.playCount,
      nominalDurationSeconds: acc.nominalDurationSeconds,
      sharePct: totalPlays > 0 ? Math.round((acc.playCount / totalPlays) * 1000) / 10 : 0,
      activeDays: acc.days.size,
      sessionCount: sessionsByMode[mode].length,
      topTracks,
      topArtists,
    };
  });

  // Behavioral insights
  const readOnly: BehaviorTrackInsight[] = [];
  const multiMode: BehaviorTrackInsight[] = [];
  const backgroundToIntentional: BehaviorTrackInsight[] = [];

  for (const th of trackHistory.values()) {
    const total = th.plays.length;

    // 1. "Chỉ nghe khi đọc": >= 3 plays, 100% Read, 0 Unknown (and 0 other modes)
    if (total >= 3 && th.modes.read === total && th.modes.unknown === 0) {
      readOnly.push({
        trackKey: th.trackKey,
        trackId: th.trackId,
        title: th.title,
        artist: th.artist,
        totalPlays: total,
        modes: th.modes,
        evidence: `${th.modes.read} lượt Đọc (100%)`,
      });
    }

    // 2. "Nhiều chế độ": >= 2 confirmed modes (normal / work / read / sleep)
    const confirmedActive = CONFIRMED_LISTENING_MODES.filter(m => th.modes[m] > 0);
    if (confirmedActive.length >= 2) {
      multiMode.push({
        trackKey: th.trackKey,
        trackId: th.trackId,
        title: th.title,
        artist: th.artist,
        totalPlays: total,
        modes: th.modes,
        evidence: `${confirmedActive.length} chế độ · ${total} lượt`,
      });
    }

    // 3. "Từ nghe kèm sang chủ động": >= 2 background plays (sleep/read/work) BEFORE
    //    >= 2 intentional Normal plays across >= 2 distinct VN days.
    let bgCount = 0;
    let secondBgTs: number | null = null;
    for (const p of th.plays) {
      if (p.mode === 'sleep' || p.mode === 'read' || p.mode === 'work') {
        bgCount += 1;
        if (bgCount === 2) {
          secondBgTs = p.sortTs;
          break;
        }
      }
    }
    if (secondBgTs !== null) {
      const laterIntentional = th.plays.filter(
        p => p.mode === 'normal' && p.hasIntent && p.sortTs > secondBgTs!,
      );
      const distinctIntentDays = new Set(laterIntentional.map(p => p.playDate));
      if (laterIntentional.length >= 2 && distinctIntentDays.size >= 2) {
        const bgTotal = th.modes.sleep + th.modes.read + th.modes.work;
        backgroundToIntentional.push({
          trackKey: th.trackKey,
          trackId: th.trackId,
          title: th.title,
          artist: th.artist,
          totalPlays: total,
          modes: th.modes,
          evidence: `${bgTotal} nền → ${laterIntentional.length} chủ động (${distinctIntentDays.size} ngày)`,
        });
      }
    }
  }

  readOnly.sort((a, b) => b.totalPlays - a.totalPlays || a.title.localeCompare(b.title));
  multiMode.sort((a, b) => b.totalPlays - a.totalPlays || a.title.localeCompare(b.title));
  backgroundToIntentional.sort((a, b) => b.totalPlays - a.totalPlays || a.title.localeCompare(b.title));

  return {
    formulaVersion: MODES_FORMULA_VERSION,
    range,
    totalPlays,
    totalNominalDurationSeconds,
    totalSessions: sessionRes.summary.sessionCount,
    buckets,
    sessionsByMode,
    behaviors: {
      readOnly: readOnly.slice(0, 20),
      multiMode: multiMode.slice(0, 20),
      backgroundToIntentional: backgroundToIntentional.slice(0, 20),
    },
  };
}

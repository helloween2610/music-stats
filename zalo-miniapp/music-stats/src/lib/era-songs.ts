import { selectExactFitDuration } from './exact-fit-duration';
import { isDislikedSong } from './song-visibility';
import type { NativeQueueItem } from './ios-bridge';
import type { EraSegment, EraWeekInput } from './musical-eras';

function normText(v: unknown): string {
  return String(v ?? '').normalize('NFC').trim();
}

function daysBetweenYmd(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toYmd.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  return Math.round((b - a) / 86400000);
}

function parseYmd(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 1e8) {
    const ms = value > 1e12 ? value : value * 1000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = String(value ?? '').trim();
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : null;
}

function fmtYmdVn(ymd: string): string {
  const [y, m, d] = ymd.split('-');
  if (!y || !m || !d) return ymd;
  return `${Number(d)}/${Number(m)}/${y.slice(-2)}`;
}

function toQueueItem(row: any): NativeQueueItem | null {
  const artist = String(row?.artist || row?.albumArtist || row?.album_artist || '').trim();
  const title = String(row?.title || '').trim();
  if (!artist || !title) return null;
  const persistentId = String(row?.persistentId || row?.apple_pid || row?.applePid || '').trim() || undefined;
  const storeId = String(row?.storeId || row?.catalog_id || '').trim() || undefined;
  const catalogUrl = String(row?.catalogUrl || '').trim() || undefined;
  const album = String(row?.album || '').trim() || undefined;
  const duration = Number(row?.duration ?? row?.duration_s) || undefined;
  return { persistentId, storeId, catalogUrl, artist, title, album, duration };
}

function stableSongKey(trackId?: string, artist?: string, title?: string): string {
  const id = normText(trackId);
  if (id) return `id:${id}`;
  return `name:${normText(artist).toLowerCase()}\u001f${normText(title).toLowerCase()}`;
}

function buildLibraryIndex(library: readonly any[]) {
  const byId = new Map<string, any>();
  for (const row of Array.isArray(library) ? library : []) {
    if (!row) continue;
    const id = normText(row.id || row.tid);
    if (id && !byId.has(id)) byId.set(id, row);
  }
  return { byId };
}

// ---------------------------------------------------------------------------
// F35 · Era Signature Songs — Bài hát đại diện
// ---------------------------------------------------------------------------

export interface EraSignatureSong {
  stableKey: string;
  trackId?: string;
  title: string;
  artist: string;
  eraPlays: number;
  totalTrackedPlays: number;
  weeksActive: number;
  eraWeeks: number;
  rawScore: number;
  score: number;
  reason: string;
  playable: boolean;
  disliked: boolean;
  queueItem?: NativeQueueItem;
}

export interface EraSignatureSongsResult {
  available: boolean;
  unavailableReason?: string;
  isProvisional: boolean;
  trackedRangeLabel: string;
  songs: EraSignatureSong[];
}

export function computeEraSignatureSongs(
  segment: EraSegment,
  allWeeks: EraWeekInput[],
  library: readonly any[] = [],
): EraSignatureSongsResult {
  const segWeeks = (segment.rawWeeks || []).filter(w => w.totalPlays >= 5 && w.activeDays >= 1);
  if (!segWeeks.length || !allWeeks.length) {
    return {
      available: false,
      unavailableReason: 'Thiếu dữ liệu bài hát theo tuần để tính điểm đại diện.',
      isProvisional: !!segment.ongoing,
      trackedRangeLabel: '',
      songs: [],
    };
  }

  const hasSongs = segWeeks.some(w => Array.isArray(w.songs) && w.songs.length > 0);
  if (!hasSongs) {
    return {
      available: false,
      unavailableReason: 'Chỉ có dữ liệu nghệ sĩ, thiếu chi tiết bài hát theo tuần.',
      isProvisional: !!segment.ongoing,
      trackedRangeLabel: '',
      songs: [],
    };
  }

  const W = segWeeks.length;
  const eraMap = new Map<
    string,
    { trackId?: string; title: string; artist: string; n: number; weekSet: Set<string> }
  >();

  for (const wk of segWeeks) {
    for (const s of wk.songs || []) {
      const plays = Number(s.plays) || 0;
      if (!(plays > 0)) continue;
      const key = stableSongKey(s.trackId, s.artist, s.title);
      let cur = eraMap.get(key);
      if (!cur) {
        cur = {
          trackId: s.trackId ? normText(s.trackId) : undefined,
          title: normText(s.title),
          artist: normText(s.artist),
          n: 0,
          weekSet: new Set<string>(),
        };
        eraMap.set(key, cur);
      }
      cur.n += plays;
      cur.weekSet.add(wk.week);
    }
  }

  // Max plays of a single track inside this Era
  let m = 0;
  for (const cur of eraMap.values()) {
    if (cur.n > m) m = cur.n;
  }
  if (!(m > 0)) {
    return {
      available: false,
      unavailableReason: 'Chưa có bài hát ghi nhận trong kỷ nguyên này.',
      isProvisional: !!segment.ongoing,
      trackedRangeLabel: '',
      songs: [],
    };
  }

  // Total dated plays T across ALL tracked weeks up to asOf (same canonical aggregation, never undated baseline)
  const totalMap = new Map<string, number>();
  for (const wk of allWeeks) {
    for (const s of wk.songs || []) {
      const plays = Number(s.plays) || 0;
      if (!(plays > 0)) continue;
      const key = stableSongKey(s.trackId, s.artist, s.title);
      totalMap.set(key, (totalMap.get(key) || 0) + plays);
    }
  }

  const { byId } = buildLibraryIndex(library);
  const songs: EraSignatureSong[] = [];

  for (const [key, cur] of eraMap) {
    if (cur.n < 5) continue; // Minimum 5 plays in Era
    const T = Math.max(cur.n, totalMap.get(key) || cur.n);
    const w = cur.weekSet.size;
    const rawScore = 100 * (0.4 * (cur.n / m) + 0.4 * (cur.n / T) + 0.2 * (w / W));
    const libRow = cur.trackId ? byId.get(cur.trackId) : undefined;
    const disliked = libRow ? isDislikedSong(libRow) : false;
    const queueItem = libRow && !disliked ? toQueueItem(libRow) || undefined : undefined;

    songs.push({
      stableKey: key,
      trackId: cur.trackId,
      title: cur.title,
      artist: cur.artist,
      eraPlays: Math.round(cur.n),
      totalTrackedPlays: Math.round(T),
      weeksActive: w,
      eraWeeks: W,
      rawScore,
      score: Math.round(rawScore),
      reason: `${Math.round(cur.n)}/${Math.round(T)} lượt ở Era · ${w}/${W} tuần`,
      playable: !!queueItem,
      disliked,
      queueItem,
    });
  }

  // Deterministic tie-breaking: unrounded rawScore DESC -> n DESC -> w DESC -> stableKey ASC
  songs.sort(
    (a, b) =>
      b.rawScore - a.rawScore ||
      b.eraPlays - a.eraPlays ||
      b.weeksActive - a.weeksActive ||
      a.stableKey.localeCompare(b.stableKey),
  );

  const firstDate = allWeeks[0]?.startDate || allWeeks[0]?.week || '';
  const lastDate = allWeeks[allWeeks.length - 1]?.endDate || allWeeks[allWeeks.length - 1]?.week || '';
  const trackedRangeLabel =
    firstDate && lastDate
      ? `Dữ liệu có ngày ${fmtYmdVn(firstDate)}–${fmtYmdVn(lastDate)}`
      : 'Dữ liệu có ngày';

  return {
    available: true,
    isProvisional: !!segment.ongoing,
    trackedRangeLabel,
    songs,
  };
}

// ---------------------------------------------------------------------------
// F42 · Forgotten Gems — Bài từng nổi bật đã lâu chưa nghe
// ---------------------------------------------------------------------------

export interface ForgottenGemSong {
  stableKey: string;
  trackId?: string;
  title: string;
  artist: string;
  eraRank: number;
  eraPlays: number;
  eraSharePct: number;
  lastPlayedYmd: string;
  lastPlayedLabel: string;
  daysSince: number;
  playable: boolean;
  disliked: boolean;
  inLibrary: boolean;
  queueItem?: NativeQueueItem;
}

export interface ForgottenGemsResult {
  available: boolean;
  unavailableReason?: string;
  asOfYmd: string;
  gems: ForgottenGemSong[];
}

export function computeEraForgottenGems(
  segment: EraSegment,
  allWeeks: EraWeekInput[],
  library: readonly any[],
  asOfYmd: string,
): ForgottenGemsResult {
  const segWeeks = segment.rawWeeks || [];
  if (!segWeeks.length || !asOfYmd) {
    return {
      available: false,
      unavailableReason: 'Thiếu dữ liệu bài hát theo tuần của kỷ nguyên.',
      asOfYmd,
      gems: [],
    };
  }

  // Verify recent 180-day history coverage exists
  const hasRecentCoverage = allWeeks.some(w => {
    const end = w.endDate || w.week;
    const diff = daysBetweenYmd(end, asOfYmd);
    return Number.isFinite(diff) && diff >= 0 && diff <= 180;
  });
  if (!hasRecentCoverage) {
    return {
      available: false,
      unavailableReason: 'Thiếu dữ liệu lịch sử 180 ngày gần nhất để xác định bài lâu chưa nghe.',
      asOfYmd,
      gems: [],
    };
  }

  // Aggregate all tracks in this Era to determine rank & share
  const eraTracks = new Map<
    string,
    { trackId?: string; title: string; artist: string; plays: number; lastEraYmd: string }
  >();
  for (const wk of segWeeks) {
    const endYmd = wk.endDate || wk.week;
    for (const s of wk.songs || []) {
      const plays = Number(s.plays) || 0;
      if (!(plays > 0)) continue;
      const key = stableSongKey(s.trackId, s.artist, s.title);
      let cur = eraTracks.get(key);
      if (!cur) {
        cur = {
          trackId: s.trackId ? normText(s.trackId) : undefined,
          title: normText(s.title),
          artist: normText(s.artist),
          plays: 0,
          lastEraYmd: endYmd,
        };
        eraTracks.set(key, cur);
      }
      cur.plays += plays;
      if (endYmd > cur.lastEraYmd) cur.lastEraYmd = endYmd;
    }
  }

  if (eraTracks.size === 0) {
    return {
      available: false,
      unavailableReason: 'Không có chi tiết bài hát trong kỷ nguyên này.',
      asOfYmd,
      gems: [],
    };
  }

  // Latest dated play across all weeks for every track
  const latestWeekPlayByKey = new Map<string, string>();
  for (const wk of allWeeks) {
    const endYmd = wk.endDate || wk.week;
    for (const s of wk.songs || []) {
      if (!((Number(s.plays) || 0) > 0)) continue;
      const key = stableSongKey(s.trackId, s.artist, s.title);
      const prev = latestWeekPlayByKey.get(key);
      if (!prev || endYmd > prev) latestWeekPlayByKey.set(key, endYmd);
    }
  }

  const rankedEraTracks = [...eraTracks.entries()].sort(
    ([ka, a], [kb, b]) => b.plays - a.plays || ka.localeCompare(kb),
  );
  const eraTotalPlays = Math.max(1, segment.totalPlays || 0);
  const { byId } = buildLibraryIndex(library);
  const gems: ForgottenGemSong[] = [];

  rankedEraTracks.forEach(([key, tr], idx) => {
    const eraRank = idx + 1;
    const eraShare = tr.plays / eraTotalPlays;
    if (tr.plays < 10) return;
    if (eraRank > 10 && eraShare < 0.05) return;

    const libRow = tr.trackId ? byId.get(tr.trackId) : undefined;
    const libLastYmd = libRow ? parseYmd(libRow.last_played ?? libRow.lastPlayed) : null;
    const weekLastYmd = latestWeekPlayByKey.get(key) || tr.lastEraYmd;

    // Take the most recent known date across all canonical sources (library includes Sleep/Read/all playlists)
    let lastPlayedYmd = weekLastYmd;
    if (libLastYmd && (!lastPlayedYmd || libLastYmd > lastPlayedYmd)) {
      lastPlayedYmd = libLastYmd;
    }
    if (!lastPlayedYmd) return;

    const daysSince = daysBetweenYmd(lastPlayedYmd, asOfYmd);
    if (!Number.isFinite(daysSince) || daysSince < 180) return;

    const disliked = libRow ? isDislikedSong(libRow) : false;
    const queueItem = libRow && !disliked ? toQueueItem(libRow) || undefined : undefined;

    gems.push({
      stableKey: key,
      trackId: tr.trackId,
      title: tr.title,
      artist: tr.artist,
      eraRank,
      eraPlays: Math.round(tr.plays),
      eraSharePct: Math.round(eraShare * 1000) / 10,
      lastPlayedYmd,
      lastPlayedLabel: fmtYmdVn(lastPlayedYmd),
      daysSince,
      playable: !!queueItem,
      disliked,
      inLibrary: !!libRow,
      queueItem,
    });
  });

  // Order: eraRank ASC -> daysSince DESC -> stableKey ASC
  gems.sort(
    (a, b) =>
      a.eraRank - b.eraRank ||
      b.daysSince - a.daysSince ||
      a.stableKey.localeCompare(b.stableKey),
  );

  return {
    available: true,
    asOfYmd,
    gems,
  };
}

export function buildForgottenGemsQueue(
  gems: readonly ForgottenGemSong[],
  targetMinutes = 45,
): NativeQueueItem[] {
  const playable = gems
    .filter(g => g.playable && !g.disliked && g.queueItem)
    .map(g => g.queueItem!);
  if (!playable.length) return [];

  const targetSeconds = Math.round(targetMinutes * 60);
  const fitted = selectExactFitDuration(
    playable,
    targetSeconds,
    item => Number(item.duration) || 0,
    { pinFirst: false, maxOvershootSeconds: 30 },
  );
  if (fitted.length > 0) return fitted;

  // If all individual tracks exceed 45m, return the top track so user can still play it
  return [playable[0]];
}

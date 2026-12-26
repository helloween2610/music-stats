import { effectiveListeningHours, effectivePlayCount } from '@/lib/effective-metrics';

export interface ThroneReign {
  id: string;
  kind: 'song' | 'artist';
  title: string;
  subtitle?: string;
  startPeriod: string;
  endPeriod: string;
  periodCount: number;
  isCurrent: boolean;
  currentRank?: number;
}

export interface CloseRacePair {
  id: string;
  kind: 'song' | 'artist' | 'album';
  defenderRank: number;
  defenderName: string;
  defenderSubtitle?: string;
  challengerId: string;
  challengerRank: number;
  challengerName: string;
  challengerSubtitle?: string;
  challengerArtist: string;
  challengerAlbum?: string;
  gapPlays?: number;
  gapMinutes?: number;
  gapLabel: string;
  /** Numeric sort score (lower = tighter race). */
  tightness: number;
}

/**
 * Parses period labels like "T04/24", "2024-04", or "Hiện tại" into a sortable integer.
 */
export function parsePeriodOrder(period: string): number {
  const clean = String(period || '').trim();
  if (clean === 'Hiện tại') return Number.MAX_SAFE_INTEGER;
  const vnMatch = /^T(\d{1,2})\/(\d{2})$/.exec(clean);
  if (vnMatch) return (2000 + Number(vnMatch[2])) * 12 + Number(vnMatch[1]);
  const isoMatch = /^(\d{4})-(\d{2})$/.exec(clean);
  if (isoMatch) return Number(isoMatch[1]) * 12 + Number(isoMatch[2]);
  return 0;
}

export function formatPeriodLabel(period: string): string {
  const clean = String(period || '').trim();
  const isoMatch = /^(\d{4})-(\d{2})$/.exec(clean);
  if (isoMatch) return `T${isoMatch[2]}/${isoMatch[1].slice(2)}`;
  return clean;
}

/**
 * Reconstructs chronological #1 reigns from `holdersByRank['1']` (songs)
 * or from `/history/artists` rows (artists). Returns newest reign first.
 */
export function buildSongThroneTimeline(
  holdersAtRankOne: ReadonlyArray<{
    trackId: string;
    title: string;
    artist: string;
    currentRank: number;
    periods: string[];
  }>,
): ThroneReign[] {
  const timelinePoints: Array<{
    period: string;
    order: number;
    id: string;
    title: string;
    subtitle: string;
    currentRank: number;
  }> = [];

  for (const h of holdersAtRankOne || []) {
    for (const p of h.periods || []) {
      const order = parsePeriodOrder(p);
      if (!order) continue;
      timelinePoints.push({
        period: formatPeriodLabel(p),
        order,
        id: h.trackId,
        title: h.title,
        subtitle: h.artist,
        currentRank: h.currentRank,
      });
    }
  }

  return mergeThronePoints(timelinePoints, 'song');
}

export function buildArtistThroneTimeline(
  historyRows: ReadonlyArray<{
    artist: string;
    rank?: number;
    history?: ReadonlyArray<{ period: string; rank?: number | null }>;
  }>,
): ThroneReign[] {
  const timelinePoints: Array<{
    period: string;
    order: number;
    id: string;
    title: string;
    subtitle?: string;
    currentRank?: number;
  }> = [];

  for (const row of historyRows || []) {
    const artist = String(row?.artist || '').trim();
    if (!artist) continue;
    const currentRank = Number(row?.rank) || undefined;
    if (currentRank === 1) {
      timelinePoints.push({
        period: 'Hiện tại',
        order: Number.MAX_SAFE_INTEGER,
        id: artist,
        title: artist,
        currentRank: 1,
      });
    }
    for (const pt of row?.history || []) {
      if (Number(pt?.rank) !== 1 || !pt?.period) continue;
      const order = parsePeriodOrder(pt.period);
      if (!order) continue;
      timelinePoints.push({
        period: formatPeriodLabel(pt.period),
        order,
        id: artist,
        title: artist,
        currentRank,
      });
    }
  }

  return mergeThronePoints(timelinePoints, 'artist');
}

function mergeThronePoints(
  points: Array<{
    period: string;
    order: number;
    id: string;
    title: string;
    subtitle?: string;
    currentRank?: number;
  }>,
  kind: 'song' | 'artist',
): ThroneReign[] {
  if (!points.length) return [];
  // Deduplicate by period (keep first if tied, prefer currentRank=1)
  const byPeriod = new Map<number, (typeof points)[number]>();
  for (const pt of points) {
    const prev = byPeriod.get(pt.order);
    if (!prev || (pt.currentRank === 1 && prev.currentRank !== 1)) {
      byPeriod.set(pt.order, pt);
    }
  }

  const ordered = [...byPeriod.values()].sort((a, b) => a.order - b.order);
  const reigns: ThroneReign[] = [];
  for (const pt of ordered) {
    const last = reigns[reigns.length - 1];
    if (last && last.id === pt.id) {
      last.endPeriod = pt.period;
      last.periodCount += 1;
      if (pt.period === 'Hiện tại') last.isCurrent = true;
    } else {
      reigns.push({
        id: pt.id,
        kind,
        title: pt.title,
        subtitle: pt.subtitle,
        startPeriod: pt.period,
        endPeriod: pt.period,
        periodCount: 1,
        isCurrent: pt.period === 'Hiện tại',
        currentRank: pt.currentRank,
      });
    }
  }

  return reigns.reverse();
}

function formatGapMinutes(minutes: number): string {
  const total = Math.round(minutes);
  if (total < 1) return '<1 phút';
  if (total < 60) return `${total} phút`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function songRankingHours(row: any): number {
  const raw = Number(row?.rankingDurationMs);
  if (Number.isFinite(raw) && raw > 0) return raw / 3_600_000;
  const weight = Number(row?.rank_weight);
  const w = Number.isFinite(weight) && weight > 0 ? weight : 1;
  return effectiveListeningHours(row) * w;
}

function albumFactor(row: any): number {
  const tracks = Number(row?.tracks);
  if (!Number.isFinite(tracks) || tracks <= 0) return 1;
  return Math.sqrt(Math.min(tracks, 12) / 12);
}

/**
 * Finds the tightest adjacent rank battles in Songs (Top 100), Artists (Top 24), or Albums (Top 21).
 */
export function computeCloseRaces(
  kind: 'song' | 'artist' | 'album',
  rows: ReadonlyArray<any>,
  options: { limit?: number; topScope?: number } = {},
): CloseRacePair[] {
  const limit = options.limit ?? 5;
  const topScope = options.topScope ?? (kind === 'song' ? 100 : kind === 'artist' ? 24 : 21);
  const scoped = (Array.isArray(rows) ? rows : [])
    .slice(0, topScope)
    .filter(r => r && Number(r.rank) > 0);

  if (scoped.length < 2) return [];

  const pairs: CloseRacePair[] = [];
  for (let i = 0; i < scoped.length - 1; i++) {
    const upper = scoped[i];
    const lower = scoped[i + 1];
    const upperRank = Number(upper.rank) || i + 1;
    const lowerRank = Number(lower.rank) || i + 2;
    if (lowerRank !== upperRank + 1) continue;

    if (kind === 'song') {
      const upperHours = songRankingHours(upper);
      const lowerHours = songRankingHours(lower);
      const lowerWeight = Number(lower?.rank_weight);
      const w = Number.isFinite(lowerWeight) && lowerWeight > 0 ? lowerWeight : 1;
      const neededMinutes = upperHours > 0 || lowerHours > 0
        ? Math.max(0, ((upperHours - lowerHours) / w) * 60)
        : 0;
      const upperPlays = effectivePlayCount(upper);
      const lowerPlays = effectivePlayCount(lower);
      const gapPlays = Math.max(0, Math.round((upperPlays - lowerPlays) * 10) / 10);

      const useHours = upperHours > 0 && lowerHours > 0;
      if (useHours && neededMinutes > 30) continue;
      if (!useHours && gapPlays > 3) continue;

      const gapLabel = useHours
        ? `−${formatGapMinutes(neededMinutes)}`
        : gapPlays > 0
          ? `−${Number.isInteger(gapPlays) ? gapPlays : gapPlays.toFixed(1)}x`
          : 'Bằng nhau';

      const challengerId = String(lower.track_id || lower.id || lower.tid || '');
      if (!challengerId) continue;
      pairs.push({
        id: `song:${upperRank}:${lowerRank}:${challengerId}`,
        kind: 'song',
        defenderRank: upperRank,
        defenderName: String(upper.title || ''),
        defenderSubtitle: String(upper.artist || ''),
        challengerId,
        challengerRank: lowerRank,
        challengerName: String(lower.title || ''),
        challengerSubtitle: String(lower.artist || ''),
        challengerArtist: String(lower.artist || ''),
        challengerAlbum: String(lower.album || '') || undefined,
        gapPlays,
        gapMinutes: Math.round(neededMinutes),
        gapLabel,
        tightness: (useHours ? neededMinutes : gapPlays * 5) + upperRank * 0.001,
      });
    } else if (kind === 'artist') {
      const upperHours = effectiveListeningHours(upper);
      const lowerHours = effectiveListeningHours(lower);
      const gapMinutes = Math.max(0, (upperHours - lowerHours) * 60);
      if (gapMinutes > 60) continue;
      const artist = String(lower.artist || '').trim();
      if (!artist) continue;
      pairs.push({
        id: `artist:${upperRank}:${lowerRank}:${artist}`,
        kind: 'artist',
        defenderRank: upperRank,
        defenderName: String(upper.artist || ''),
        challengerId: artist,
        challengerRank: lowerRank,
        challengerName: artist,
        challengerArtist: artist,
        gapMinutes: Math.round(gapMinutes),
        gapLabel: `−${formatGapMinutes(gapMinutes)}`,
        tightness: gapMinutes + upperRank * 0.001,
      });
    } else {
      const upperScore = effectiveListeningHours(upper) * albumFactor(upper);
      const lowerFac = albumFactor(lower);
      const lowerScore = effectiveListeningHours(lower) * lowerFac;
      const gapMinutes = Math.max(0, ((upperScore - lowerScore) / Math.max(0.1, lowerFac)) * 60);
      if (gapMinutes > 60) continue;
      const artist = String(lower.artist || lower.album_artist || '').trim();
      const album = String(lower.album || '').trim();
      if (!artist || !album) continue;
      pairs.push({
        id: `album:${upperRank}:${lowerRank}:${artist}:${album}`,
        kind: 'album',
        defenderRank: upperRank,
        defenderName: String(upper.album || ''),
        defenderSubtitle: String(upper.artist || upper.album_artist || ''),
        challengerId: `${artist}\u001f${album}`,
        challengerRank: lowerRank,
        challengerName: album,
        challengerSubtitle: artist,
        challengerArtist: artist,
        challengerAlbum: album,
        gapMinutes: Math.round(gapMinutes),
        gapLabel: `−${formatGapMinutes(gapMinutes)}`,
        tightness: gapMinutes + upperRank * 0.001,
      });
    }
  }

  return pairs.sort((a, b) => a.tightness - b.tightness).slice(0, limit);
}

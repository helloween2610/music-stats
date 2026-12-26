type RankPoint = { period?: string; rank?: number };
type RankRow = {
  track_id?: string;
  title?: string;
  artist?: string;
  rank?: number;
  lastPlayedAt?: string | number | null;
  history?: RankPoint[];
};

export type RankHolder = {
  trackId: string;
  title: string;
  artist: string;
  currentRank: number;
  bestRank?: number;
  bestPeriod?: string;
  periods: string[];
  lastPlayedAt?: string | number | null;
};

export type RankDrop = RankHolder & {
  bestRank: number;
  bestPeriod?: string;
  drop: number;
};

export type RankClimb = RankHolder & {
  from: number;
  to: number;
  gain: number;
};

export type RankAnalytics = {
  rankedSongs: number;
  recordedPeriods: number;
  maxRecordedRank: number;
  worstCurrent?: RankHolder & { rank: number };
  mostVisited?: { rank: number; count: number };
  biggestClimb?: RankHolder & { from: number; to: number; gain: number };
  rankClimbs: RankClimb[];
  rankDrops: RankDrop[];
  holdersByRank: Record<string, RankHolder[]>;
};

const positiveRank = (value: unknown) => {
  const rank = Number(value);
  return Number.isInteger(rank) && rank > 0 ? rank : 0;
};

const periodOrder = (period: string) => {
  if (period === 'Hiện tại') return Number.MAX_SAFE_INTEGER;
  const match = /^T(\d{2})\/(\d{2})$/.exec(period);
  return match ? (2000 + Number(match[2])) * 12 + Number(match[1]) : 0;
};

export function analyzeSongRanks(rows: RankRow[]): RankAnalytics {
  const currentRows = (rows || []).filter(row => positiveRank(row.rank));
  const holders = new Map<number, Map<string, RankHolder & { periodSet: Set<string> }>>();
  const allPeriods = new Set<string>();
  let worstCurrent: RankAnalytics['worstCurrent'];
  let biggestClimb: RankAnalytics['biggestClimb'];
  const rankClimbs: RankClimb[] = [];
  const rankDrops: RankDrop[] = [];
  const bestPreviousByTrack = new Map<string, { rank: number; period: string }>();

  for (const row of currentRows) {
    const currentRank = positiveRank(row.rank);
    const trackId = String(row.track_id || `${row.artist || ''}\u001f${row.title || ''}`);
    const base = {
      trackId,
      title: String(row.title || 'Chưa rõ tên bài'),
      artist: String(row.artist || 'Chưa rõ nghệ sĩ'),
      currentRank,
      lastPlayedAt: row.lastPlayedAt,
    };
    if (!worstCurrent || currentRank > worstCurrent.rank) worstCurrent = { ...base, rank: currentRank, periods: [] };

    let bestRank: number | undefined;
    let bestPeriod = '';
    const points = [...(Array.isArray(row.history) ? row.history : []), { period: 'Hiện tại', rank: currentRank }]
      .map(point => ({ period: String(point.period || 'Hiện tại'), rank: positiveRank(point.rank) }))
      .filter(point => point.rank > 0)
      .sort((a, b) => periodOrder(a.period) - periodOrder(b.period));
    let largestSingleClimb: { from: number; to: number; gain: number } | undefined;
    for (const point of points) {
      const rank = positiveRank(point.rank);
      if (!rank) continue;
      const period = String(point.period || 'Hiện tại');
      if (period !== 'Hiện tại') allPeriods.add(period);
      if (rank !== currentRank && (bestRank == null || rank < bestRank)) {
        bestRank = rank;
        bestPeriod = period;
      }
      if (!holders.has(rank)) holders.set(rank, new Map());
      const bySong = holders.get(rank)!;
      const holder = bySong.get(trackId) || { ...base, periodSet: new Set<string>(), periods: [] };
      holder.periodSet.add(period);
      bySong.set(trackId, holder);
    }

    for (let index = 1; index < points.length; index++) {
      const previous = points[index - 1].rank, current = points[index].rank;
      if (previous > current) {
        const gain = previous - current;
        if (!largestSingleClimb || gain > largestSingleClimb.gain) largestSingleClimb = { from: previous, to: current, gain };
      }
    }
    const gain = largestSingleClimb?.gain || 0;
    if (bestRank != null) bestPreviousByTrack.set(trackId, { rank: bestRank, period: bestPeriod });
    if (largestSingleClimb) rankClimbs.push({ ...base, periods: [], ...(bestRank != null ? { bestRank, bestPeriod } : {}), ...largestSingleClimb });
    if (largestSingleClimb && (!biggestClimb || gain > biggestClimb.gain)) {
      biggestClimb = { ...base, periods: [], from: largestSingleClimb.from, to: largestSingleClimb.to, gain };
    }
    const drop = bestRank == null ? 0 : currentRank - bestRank;
    if (drop > 0 && bestRank != null && bestRank <= 50) rankDrops.push({ ...base, periods: [], bestRank, bestPeriod, drop });
  }

  for (const bySong of holders.values()) for (const holder of bySong.values()) {
    const best = bestPreviousByTrack.get(holder.trackId);
    if (best) { holder.bestRank = best.rank; holder.bestPeriod = best.period; }
  }

  const holdersByRank: Record<string, RankHolder[]> = {};
  let mostVisited: RankAnalytics['mostVisited'];
  let maxRecordedRank = 0;
  for (const [rank, bySong] of holders) {
    maxRecordedRank = Math.max(maxRecordedRank, rank);
    const ranked = [...bySong.values()].map(({ periodSet, ...holder }) => ({ ...holder, periods: [...periodSet] }))
      .sort((a, b) => a.currentRank - b.currentRank || a.title.localeCompare(b.title, 'vi'));
    holdersByRank[String(rank)] = ranked;
    if (!mostVisited || ranked.length > mostVisited.count || (ranked.length === mostVisited.count && rank < mostVisited.rank)) {
      mostVisited = { rank, count: ranked.length };
    }
  }

  return {
    rankedSongs: currentRows.length,
    recordedPeriods: allPeriods.size,
    maxRecordedRank,
    worstCurrent,
    mostVisited,
    biggestClimb,
    rankClimbs: rankClimbs.sort((a, b) => b.gain - a.gain || b.currentRank - a.currentRank || a.title.localeCompare(b.title, 'vi')),
    rankDrops: rankDrops.sort((a, b) => b.drop - a.drop || b.currentRank - a.currentRank || a.title.localeCompare(b.title, 'vi')),
    holdersByRank,
  };
}

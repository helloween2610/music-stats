import {rankPeriodMonth} from './rank-badge-period';

export function nativeArtworkRank(statsLine?: string, detail?: any, comparison?: string) {
  const match = String(statsLine || "").match(/#?(\d+)\s*(?:(▲|\+|▼|-)\s*(\d+))?/);
  const amount = match?.[3] ? Number(match[3]) : undefined;
  const parsed = match ? {
    rank: Number(match[1]),
    change: amount == null ? undefined : (match[2] === "▼" || match[2] === "-" ? -amount : amount),
    comparison,
  } : null;
  const currentRank = Number(detail?.allTime?.rank);
  const historicalRanks = (Array.isArray(detail?.rankHistory) ? detail.rankHistory : [])
    .map((point: any) => ({rank:Number(point?.rank), period:point?.period as string | undefined}))
    .filter((point: {rank:number}) => Number.isInteger(point.rank) && point.rank > 0 && point.rank !== currentRank);
  if (Number.isInteger(currentRank) && currentRank > 0) {
    const best = historicalRanks.sort((a:{rank:number;period?:string},b:{rank:number;period?:string}) => a.rank-b.rank || (rankPeriodMonth(b.period) ?? -1)-(rankPeriodMonth(a.period) ?? -1))[0];
    return { rank: currentRank, change: best == null ? parsed?.change : best.rank - currentRank, comparison:best ? best.period : parsed?.comparison };
  }
  return parsed;
}


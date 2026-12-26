import type { PlaylistRankRow } from '@/lib/playlists';

export function PlaylistRankBadge({ rank }: { rank: PlaylistRankRow }) {
  if(!Number.isInteger(rank.rank)||rank.rank<1)return null;
  const hasChange = Number.isInteger(rank.change) && rank.change !== 0 && Number.isInteger(rank.bestRank);
  return <span className={'playlist-rank-badge num' + (hasChange ? ' with-change' : '')}
    aria-description={`Hạng All time #${rank.rank}`} aria-hidden="true">
    {hasChange && rank.change! < 0
      ? <><span className="playlist-rank-change down"><strong>{rank.bestRank}</strong></span><span>{rank.rank}</span></>
      : <><span>{rank.rank}</span>{hasChange && <span className="playlist-rank-change up"><strong>{rank.bestRank}</strong></span>}</>
    }
  </span>;
}

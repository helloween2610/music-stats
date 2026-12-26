import { useMemo, useState, useSyncExternalStore } from 'react';
import { vn } from '@/lib/fmt';
import { fixedPlaylistTile, playlistCoverSnapshot, subscribePlaylistCovers } from '@/lib/playlist-cover-artwork';
import { listDisplayStyle, useListDisplayPreference } from '@/lib/list-display';
import { isPlaylistHidden, playlistTileToneStyle, type Playlist, type PlaylistMetaRow, type PlaylistRankRow, type PlaylistSnapshot, type PlaylistTrack } from '@/lib/playlists';
import { computePlaylistOverlap, getCachedPlaylistOverlap, type OverlapTrackEntry } from '@/lib/playlist-overlap';
import { elapsedAgeLabel, lastPlayedColor, type MetaItem } from '@/lib/metadata';
import { persistentIdKey } from '@/lib/song-visibility';
import { MAC_DESKTOP } from '@/config';
import { MusicMetadata } from './music-metadata';
import { PlaylistMenuTarget } from './playlist-menu-target';
import { PlaylistModeMarks, PlaylistName } from './playlist-name';
import { PlaylistRankBadge } from './playlist-rank-badge';
import type { Ctx } from '@/vm';

type PairTab = 'common' | 'onlyHere' | 'onlyThere';

const fmtPct = (value: number | null) =>
  value === null ? 'N/A' : `${value.toLocaleString('vi-VN', { maximumFractionDigits: value >= 10 ? 0 : 1 })}%`;

function OverlapTrackList({ tracks, c, emptyText }: { tracks: OverlapTrackEntry[]; c: Ctx; emptyText: string }) {
  const [showAll, setShowAll] = useState(false);
  if (!tracks.length) return <div className="playlist-overlap-empty t3">{emptyText}</div>;
  const limit = 20;
  const visible = showAll ? tracks : tracks.slice(0, limit);
  return <div className="playlist-overlap-tracks">
    {visible.map(track => {
      const canOpen = !!track.trackId;
      return canOpen ? (
        <button key={track.key} type="button" className="playlist-overlap-track-row" onClick={() => c.go('song', track.trackId!)}>
          <span className="ell playlist-overlap-track-title">{track.title}</span>
          {track.artist && <span className="ell playlist-overlap-track-artist t3">{track.artist}</span>}
        </button>
      ) : (
        <div key={track.key} className="playlist-overlap-track-row is-static">
          <span className="ell playlist-overlap-track-title">{track.title}</span>
          {track.artist && <span className="ell playlist-overlap-track-artist t3">{track.artist}</span>}
        </div>
      );
    })}
    {tracks.length > limit && !showAll && (
      <button type="button" className="playlist-overlap-more" onClick={() => setShowAll(true)}>
        Xem thêm {vn(tracks.length - limit)} bài
      </button>
    )}
  </div>;
}

function buildRowMetadata(playlist: Playlist, rank?: PlaylistRankRow, meta?: PlaylistMetaRow): MetaItem[] {
  const scoreParts: MetaItem[] = rank && Number.isFinite(rank.contentContribution) && Number.isFinite(rank.usageContribution)
    ? ([
      { title: 'Điểm Content', text: rank.contentContribution!.toLocaleString('vi-VN', { maximumFractionDigits: 1 }), tone: 'gold' as const, color: 'var(--meta-gold)' },
      { title: 'Điểm Usage', text: rank.usageContribution!.toLocaleString('vi-VN', { maximumFractionDigits: 1 }), tone: 'sage' as const, color: 'var(--meta-sage)' },
    ] as MetaItem[]).filter(item => item.title !== 'Điểm Usage' || (rank.usageContribution || 0) > 0)
    : (meta?.metadata.filter(item => /Điểm/.test(item.title || '')) || []);
  const lpMs = rank?.lastPlayedMs || meta?.lastPlayedMs || 0;
  return [
    { title: 'Số bài', text: `${vn(playlist.items.length)}♪`, tone: 'gray' },
    ...scoreParts,
    {
      title: 'Lần nghe cuối',
      text: Number.isFinite(lpMs) && lpMs > 0 ? '▷' + elapsedAgeLabel(lpMs / 1000) : '-',
      tone: 'gray',
      color: Number.isFinite(lpMs) && lpMs > 0 ? lastPlayedColor(lpMs / 1000) : undefined,
    },
  ];
}

export function PlaylistOverlapSection({
  playlist,
  data,
  rankRows,
  metaRows,
  findTrack,
  excludeTrack,
  library,
  artwork,
  c,
  style,
}: {
  playlist: Playlist;
  data: PlaylistSnapshot;
  rankRows: PlaylistRankRow[];
  metaRows: PlaylistMetaRow[];
  findTrack: (track: PlaylistTrack) => any;
  excludeTrack?: (track: PlaylistTrack) => boolean;
  library?: any[];
  artwork?: Record<string, string>;
  c: Ctx;
  style?: React.CSSProperties;
}) {
  useSyncExternalStore(subscribePlaylistCovers, playlistCoverSnapshot, playlistCoverSnapshot);
  const listPreference = useListDisplayPreference('playlist');
  const [selectedOtherId, setSelectedOtherId] = useState<string | null>(null);
  const [pairTab, setPairTab] = useState<PairTab>('common');

  const rankById = useMemo(() => new Map(rankRows.map(r => [r.id, r])), [rankRows]);
  const metaById = useMemo(() => new Map(metaRows.map(r => [r.id, r])), [metaRows]);
  const libraryCount = library?.length || 0;

  const summary = useMemo(() => {
    const cacheKey = `${playlist.id}|all|${data.exportedAt || ''}|${data.playlists.length}|${playlist.items.length}|${libraryCount}`;
    return getCachedPlaylistOverlap(cacheKey, () => computePlaylistOverlap(playlist, data, {
      scope: 'all',
      limit: MAC_DESKTOP ? 8 : 9,
      eligible: p => !isPlaylistHidden(p),
      excludeTrack,
      resolveIdentity: (track, itemId) => {
        const matched = track ? findTrack(track) : undefined;
        if (matched?.id) return { key: `tr:${matched.id}`, trackId: String(matched.id), verified: true };
        const pid = persistentIdKey(track?.persistentId);
        if (pid) return { key: `pid:${pid}`, verified: false };
        return { key: `raw:${itemId}`, verified: false };
      },
    }));
  }, [playlist, data, findTrack, excludeTrack, libraryCount]);

  const selectedMatch = summary.topMatches.find(m => m.playlist.id === selectedOtherId) || null;
  const pairDetail = selectedMatch ? summary.getPairDetail(selectedMatch.playlist.id) : null;

  return <section className="interface-detail-section playlist-overlap-section" style={style} aria-label="Playlist Overlap">
    <div className="playlist-overlap-mac-heading"><span className="sec">Playlist Overlap</span></div>
    <div className="card playlist-overlap-card">

      {summary.distinctTrackCount === 0 ? (
        <div className="playlist-overlap-empty t3">Playlist chưa có bài để đối chiếu (Jaccard: N/A).</div>
      ) : summary.topMatches.length === 0 ? (
        <div className="playlist-overlap-empty t3">Không trùng bài nào với {vn(summary.eligiblePlaylistCount)} playlist trong phạm vi này.</div>
      ) : (
        <>
          <div className="playlist-grid overview-playlist-grid playlist-overlap-grid" role="list">
            {summary.topMatches.map(match => {
              const open = selectedOtherId === match.playlist.id;
              const rank = rankById.get(match.playlist.id);
              const meta = metaById.get(match.playlist.id);
              const cover = fixedPlaylistTile(match.playlist);
              const rowMeta = buildRowMetadata(match.playlist, rank, meta);
              return <div key={match.playlist.id} className={'playlist-overlap-tile-wrap' + (open ? ' is-open' : '')} role="listitem">
                <PlaylistMenuTarget playlist={match.playlist} c={c} library={library} artwork={artwork}>
                  <button
                    type="button"
                    className={'playlist-tile overview-playlist-tile list-display-playlist playlist-overlap-tile' + (rank?.allTimeRank ? ' has-rank' : '') + (cover ? ' has-generated-artwork' : '')}
                    style={{ ...playlistTileToneStyle(match.playlist.id), ...listDisplayStyle(listPreference) }}
                    onClick={() => c.go('playlist', match.playlist.id)}
                    aria-label={`Mở playlist: ${match.playlist.name}`}
                  >
                    {cover && <img className="playlist-generated-artwork" src={cover} alt="" aria-hidden="true" loading="lazy" decoding="async" />}
                    {rank?.allTimeRank && <PlaylistRankBadge rank={{ ...rank, rank: rank.allTimeRank }} />}
                    <span className="playlist-tile-name collection-title-with-shuffle">
                      <PlaylistName playlistId={match.playlist.id} name={match.playlist.name} average={rank?.avg ?? meta?.avg} wrap={false} showModeMarks={false} />
                    </span>
                    <div className="playlist-rank-meta">
                      <MusicMetadata items={rowMeta} afterTrackCount={<PlaylistModeMarks playlistId={match.playlist.id} name={match.playlist.name} className="metadata-mode-marks" />} />
                    </div>
                  </button>
                </PlaylistMenuTarget>
                <button
                  type="button"
                  className={'playlist-overlap-badge num' + (open ? ' is-open' : '')}
                  aria-expanded={open}
                  aria-label={`Soi bài trùng với ${match.playlist.name}: ${vn(match.commonCount)} bài chung, ${fmtPct(match.jaccardPct)}`}
                  title={`Chung ${vn(match.commonCount)} bài · Jaccard ${fmtPct(match.jaccardPct)} · Bao phủ ${fmtPct(match.containmentPct)}`}
                  onClick={e => {
                    e.stopPropagation();
                    setSelectedOtherId(cur => cur === match.playlist.id ? null : match.playlist.id);
                    setPairTab('common');
                  }}
                >
                  <span className="playlist-overlap-ratio"><span className="playlist-overlap-pct">{vn(match.commonCount)}</span><span className="playlist-overlap-denom">/{vn(summary.distinctTrackCount)}</span></span>
                  {match.distinctCount > 0 && <span className="playlist-overlap-sub-pct">{fmtPct((match.commonCount / match.distinctCount) * 100)}</span>}
                </button>
              </div>;
            })}
          </div>
          {selectedMatch && pairDetail && <div className="playlist-overlap-pair">
            <div className="playlist-overlap-pair-bar">
              <div className="playlist-overlap-pair-title ell">
                <PlaylistName playlistId={selectedMatch.playlist.id} name={selectedMatch.playlist.name} average={rankById.get(selectedMatch.playlist.id)?.avg ?? metaById.get(selectedMatch.playlist.id)?.avg} wrap={false} showModeMarks={false} />
              </div>
              <div className="playlist-overlap-pair-tabs" role="tablist" aria-label="Phân loại bài đối chiếu">
                <button type="button" role="tab" aria-selected={pairTab === 'common'} onClick={() => setPairTab('common')}>Chung ({vn(pairDetail.common.length)})</button>
                <button type="button" role="tab" aria-selected={pairTab === 'onlyHere'} onClick={() => setPairTab('onlyHere')}>Chỉ ở đây ({vn(pairDetail.onlyHere.length)})</button>
                <button type="button" role="tab" aria-selected={pairTab === 'onlyThere'} onClick={() => setPairTab('onlyThere')}>Chỉ ở bên kia ({vn(pairDetail.onlyThere.length)})</button>
              </div>
            </div>
            <OverlapTrackList
              key={`${selectedMatch.playlist.id}:${pairTab}`}
              tracks={pairTab === 'common' ? pairDetail.common : pairTab === 'onlyHere' ? pairDetail.onlyHere : pairDetail.onlyThere}
              c={c}
              emptyText="Không có bài trong nhóm này."
            />
          </div>}
        </>
      )}
    </div>
  </section>;
}

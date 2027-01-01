import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  buildCurrentAffinity,
  type AffinityRawPlay,
  type AffinityTrackItem,
} from '../../../../shared/current-affinity';
import {
  type AllTimeAffinityItem,
} from '../../../../shared/alltime-affinity';
import { IOS_APP, MAC_APP } from '@/config';
import { getFresh, getSavedData } from '@/lib/api';
import { readLocalStatsPath } from '@/lib/local-stats-read';
import { ini, vn, vnToday } from '@/lib/fmt';
import { playSectionFromHereInNativeApp, type NativeQueueItem } from '@/lib/ios-bridge';
import { getLocalLibrary } from '@/lib/local-library';
import { formatVnDateShort, shiftDateYmd } from '@/lib/day-replay';
import { trackMetadata } from '@/lib/metadata';
import { canonicalAlbum } from '@/lib/album-groups';
import { SongListRow, TopPlaylistsScreen } from '@/screens/main';
import { SecLink } from '@/components/ui';
import type { Ctx, VM } from '@/vm';

const AFFINITY_WINDOW_DAYS = 15;

function fmtScore(score: number): string {
  return score.toFixed(1);
}

function fmtShortDm(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${Number(m[3])}/${Number(m[2])}`;
}

export function CurrentAffinityView({
  vm,
  c,
  compact = false,
  initialKind = 'songs',
}: {
  vm: VM;
  c: Ctx;
  compact?: boolean;
  initialKind?: 'songs' | 'playlists';
}) {
  const today = vnToday();
  const effectiveDate = today;
  const [excludeCompanion, setExcludeCompanion] = useState(false);
  const [viewKind, setViewKind] = useState<'songs' | 'playlists'>(initialKind);
  useEffect(() => {
    setViewKind(initialKind);
  }, [initialKind]);
  const [explainItem, setExplainItem] = useState<AffinityTrackItem | null>(null);
  const [formulaHelpOpen, setFormulaHelpOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usedCache, setUsedCache] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [rawRows, setRawRows] = useState<any[]>([]);
  const [earliestDataDate, setEarliestDataDate] = useState<string>('2024-04-01');
  const [playBusy, setPlayBusy] = useState(false);

  const library = useMemo(() => {
    if (vm?.nowPlayingLibrary?.length) return vm.nowPlayingLibrary;
    if (vm?.playlistLibrary?.length) return vm.playlistLibrary;
    return getLocalLibrary();
  }, [vm?.nowPlayingLibrary, vm?.playlistLibrary]);

  const { trackById, trackByArtistTitle } = useMemo(() => {
    const byId = new Map<string, any>();
    const byName = new Map<string, any>();
    for (const row of library) {
      const id = String(row?.id || row?.tid || row?.track_id || '').trim();
      if (id) byId.set(id, row);
      const a = String(row?.artist || row?.album_artist || '').trim().toLocaleLowerCase();
      const t = String(row?.title || '').trim().toLocaleLowerCase();
      if (a && t && !byName.has(`${a}\u001f${t}`)) byName.set(`${a}\u001f${t}`, row);
    }
    return { trackById: byId, trackByArtistTitle: byName };
  }, [library]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setUsedCache(false);

    const apiPath = `/insights/affinity?asOf=${encodeURIComponent(effectiveDate)}&v=2`;

    const load = async () => {
      // On Mac/iPhone native with SQLite mirror ready, read locally in 1 single query (0 server calls).
      const localPromise = readLocalStatsPath(apiPath);
      if (localPromise) {
        try {
          const res = await localPromise;
          if (cancelled) return;
          if (Array.isArray(res?.rows)) {
            if (typeof res?.earliestDataDate === 'string' && res.earliestDataDate) {
              setEarliestDataDate(res.earliestDataDate);
            }
            setRawRows(res.rows);
            setUsedCache(false);
            setLoading(false);
            return;
          }
        } catch {
          if (cancelled) return;
        }
      }

      let hydratedFromCache = false;
      const cached = await getSavedData(apiPath).catch(() => null);
      if (cancelled) return;
      if (Array.isArray(cached?.rows) && cached.rows.length > 0) {
        if (typeof cached?.earliestDataDate === 'string' && cached.earliestDataDate) {
          setEarliestDataDate(cached.earliestDataDate);
        }
        setRawRows(cached.rows);
        setLoading(false);
        hydratedFromCache = true;
      } else {
        setLoading(true);
      }

      try {
        const res = await getFresh(apiPath);
        if (cancelled) return;
        if (typeof res?.earliestDataDate === 'string' && res.earliestDataDate) {
          setEarliestDataDate(res.earliestDataDate);
        }
        setRawRows(Array.isArray(res?.rows) ? res.rows : []);
        setUsedCache(false);
        setLoading(false);
      } catch {
        if (cancelled) return;
        if (hydratedFromCache) {
          setUsedCache(true);
          setLoading(false);
        } else {
          setRawRows([]);
          setError('Chưa tải được bảng Yêu thích hiện tại.');
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [effectiveDate, reloadTick]);

  const rawPlays = useMemo<AffinityRawPlay[]>(
    () =>
      rawRows.map((row: any, idx: number) => {
        const tid = row?.track_id ? String(row.track_id) : null;
        const rawTitle = String(row?.track_title || row?.title || '').trim();
        const rawArtist = String(row?.track_artist || row?.artist || '').trim();
        const lib =
          (tid ? trackById.get(tid) : undefined) ||
          trackByArtistTitle.get(`${rawArtist.toLocaleLowerCase()}\u001f${rawTitle.toLocaleLowerCase()}`);
        const inLibrary = lib ? lib.in_library !== 0 : !!row?.apple_pid;
        const pid = inLibrary
          ? String(row?.apple_pid || lib?.apple_pid || lib?.applePid || lib?.persistentId || '').trim()
          : '';
        return {
          id: row?.id ?? `${row?.play_date || effectiveDate}:${idx}`,
          trackId: tid || (lib?.id ? String(lib.id) : null),
          title: rawTitle || String(lib?.title || 'Chưa rõ tên bài'),
          artist: rawArtist || String(lib?.artist || 'Chưa rõ nghệ sĩ'),
          album: row?.track_album || row?.album || lib?.album || undefined,
          persistentId: pid || undefined,
          durationSeconds: Number(row?.duration_s ?? lib?.duration_s ?? lib?.duration) || 0,
          playDate: String(row?.play_date || ''),
          playedAt: row?.played_at != null ? Number(row.played_at) : null,
          completedAt: row?.completed_at != null ? Number(row.completed_at) : null,
          startReason: row?.start_reason != null ? String(row.start_reason) : null,
          sourcePosition: row?.source_position != null ? Number(row.source_position) : null,
          source: row?.source != null ? String(row.source) : null,
          listeningContext: row?.listening_context != null ? String(row.listening_context) : 'normal',
          rankWeight:
            row?.rank_weight != null
              ? Number(row.rank_weight)
              : lib?.rankWeight ?? lib?.rank_weight ?? 1,
        };
      }),
    [rawRows, trackById, trackByArtistTitle, effectiveDate],
  );

  const result = useMemo(
    () => buildCurrentAffinity(effectiveDate, rawPlays, { earliestDataDate, windowDays: AFFINITY_WINDOW_DAYS }),
    [effectiveDate, rawPlays, earliestDataDate],
  );

  const visibleRanked = useMemo(
    () =>
      result.ranked.filter(
        it => it.displayScore > 30 && (!excludeCompanion || !it.isCompanion),
      ),
    [result.ranked, excludeCompanion],
  );

  const visibleNewlyNoted = useMemo(
    () => (excludeCompanion ? result.newlyNoted.filter(it => !it.isCompanion) : result.newlyNoted),
    [result.newlyNoted, excludeCompanion],
  );

  const playTopList = useCallback(
    async (items: AffinityTrackItem[], label: string) => {
      if (playBusy) return;
      if (!IOS_APP && !MAC_APP) {
        c.ptoast('Phát lại hàng chờ chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
        return;
      }
      const queue: NativeQueueItem[] = [];
      for (const it of items.slice(0, 30)) {
        if (!it.playable || !it.persistentId) continue;
        queue.push({
          persistentId: it.persistentId,
          title: it.title,
          artist: it.artist,
          album: it.album,
        });
      }
      if (!queue.length) {
        c.ptoast('Không có bài khả dụng trong thư viện thiết bị.');
        return;
      }
      setPlayBusy(true);
      try {
        const ok = await playSectionFromHereInNativeApp(queue, 0, 'play');
        if (ok) {
          c.ptoast(`Đang phát ${label} (${queue.length} bài)`);
        } else {
          c.ptoast('Chưa gửi được hàng chờ phát sang trình phát.');
        }
      } catch {
        c.ptoast('Chưa phát được danh sách này.');
      } finally {
        setPlayBusy(false);
      }
    },
    [playBusy, c],
  );

  const renderAffinityRow = (it: AffinityTrackItem, idx: number, showRank: boolean) => {
    const lib =
      (it.trackId ? trackById.get(it.trackId) : undefined) ||
      trackByArtistTitle.get(`${it.artist.toLocaleLowerCase()}\u001f${it.title.toLocaleLowerCase()}`);
    const img = (it.trackId ? vm?.artwork?.tracks?.[it.trackId] : undefined) || lib?.image;
    const rawMeta = lib
      ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, today))
      : trackMetadata({ duration_s: it.n > 0 ? Math.round(it.durationSeconds / it.n) : undefined }, today);
    const albumArtist = lib?.albumArtist || lib?.album_artist || it.artist;
    const canonicalAlb = canonicalAlbum(albumArtist, lib?.album || it.album || '');
    const pid = lib?.apple_pid || lib?.applePid || lib?.persistentId || it.persistentId;
    const inLibrary = lib ? lib.in_library !== 0 : !!pid;
    const allTimeRank = lib?.allTimeRank;

    const row: any = {
      tid: it.trackId || lib?.id || undefined,
      listIndex: showRank ? idx + 1 : undefined,
      title: lib?.title || it.title,
      artist: lib?.artist || it.artist,
      album: canonicalAlb,
      albumDisplay: canonicalAlb,
      albumDisplayTone: lib?.albumTone || 'gray',
      originalAlbum: lib?.originalAlbum || lib?.album || it.album,
      albumArtist,
      ini: ini(lib?.title || it.title),
      img,
      metadata: rawMeta,
      titleTone: !inLibrary ? 'outside-library' : (lib?.titleTone || 'gray'),
      disliked: lib?.disliked === true,
      artistTone: lib?.artistTone || 'gray',
      albumTone: lib?.albumTone || 'gray',
      allTimeRank,
      allTimeChange: lib?.allTimeChange,
      allTimeComparison: lib?.allTimeComparison,
      rankWeight: lib?.rankWeight ?? lib?.rank_weight ?? it.rankWeight,
      noRating: lib?.noRating ?? lib?.no_rating,
      stopRating: lib?.stopRating ?? lib?.stop_rating ?? Boolean(lib?.stop_rating_at),
      stop_rating_at: lib?.stop_rating_at,
      currentStreakDays: lib?.currentStreakDays,
      applePid: pid,
      duration_s: lib?.duration_s || (it.n > 0 ? Math.round(it.durationSeconds / it.n) : undefined),
      last_played: lib?.last_played ?? lib?.lastPlayed,
      outsideLibrary: !inLibrary,
      historySelectable: true,
      onTap: (it.trackId || lib?.id) ? () => c.go('song', String(it.trackId || lib?.id)) : undefined,
    };

    return (
      <SongListRow
        key={it.trackKey}
        r={row}
        twoLine
        overrideRight
        right={
          <div className="affinity-right num">
            <button
              type="button"
              className="affinity-score-line affinity-score-trigger"
              data-shortcut-action="1"
              aria-label={`Giải thích điểm ${row.title}: ${fmtScore(it.displayScore)}`}
              title="Chạm để xem bảng tính điểm"
              onPointerDown={e => e.stopPropagation()}
              onTouchStart={e => e.stopPropagation()}
              onMouseDown={e => e.stopPropagation()}
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                setExplainItem(it);
              }}
            >
              <strong className="affinity-score">{fmtScore(it.displayScore)}</strong>
              {it.scoreDelta != null && it.scoreDelta !== 0 && (
                <span className={'affinity-delta ' + (it.scoreDelta > 0 ? 'is-up' : 'is-down')}>
                  {it.scoreDelta > 0 ? `+${fmtScore(it.scoreDelta)}` : fmtScore(it.scoreDelta)}
                </span>
              )}
            </button>
          </div>
        }
      />
    );
  };

  const explainModal = explainItem && typeof document !== 'undefined' && createPortal(
    <div
      className="affinity-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Giải thích điểm ${explainItem.title}`}
      onClick={() => setExplainItem(null)}
    >
      <div className="affinity-modal-card" onClick={e => e.stopPropagation()}>
        <div className="affinity-modal-head">
          <div className="affinity-modal-title">
            <strong>{explainItem.title}</strong>
            <span className="t3">{explainItem.artist}</span>
          </div>
          <button
            type="button"
            className="affinity-modal-close"
            aria-label="Đóng"
            onClick={() => setExplainItem(null)}
          >
            ✕
          </button>
        </div>

        <div className="affinity-modal-hero num">
          <div className="affinity-modal-score-box">
            <strong>{fmtScore(explainItem.displayScore)}</strong>
            <span className="t3">/100</span>
            {explainItem.scoreDelta != null && explainItem.scoreDelta !== 0 && (
              <span
                className={
                  'affinity-comp-delta is-hero ' +
                  (explainItem.scoreDelta > 0 ? 'is-up' : 'is-down')
                }
              >
                {explainItem.scoreDelta > 0 ? '+' : '−'}
                {fmtScore(Math.abs(explainItem.scoreDelta))}
              </span>
            )}
            {explainItem.isEstimated && (
              <span className="insights-flag-badge">Ước tính · {explainItem.usedWeight}/100</span>
            )}
          </div>
          <div className="affinity-modal-facts t3">
            <span>{AFFINITY_WINDOW_DAYS} ngày: <b>{vn(explainItem.n)}x</b> · <b>{vn(explainItem.a)}</b> ngày</span>
            <span>· {explainItem.g === 0 ? 'Nghe hôm nay' : `Cách ${explainItem.g} ngày`}</span>
            <span>· Kỳ trước: {vn(explainItem.p)}x</span>
            {explainItem.isCompanion && <span>· Nghe kèm ({explainItem.rankWeight}x)</span>}
          </div>
        </div>

        <div className="affinity-comp-list">
          {explainItem.components.map(comp => {
            const pct = comp.available && comp.value != null ? Math.round(comp.value * 100) : 0;
            const exactPct = comp.available && comp.weight > 0
              ? Math.max(0, Math.min(100, (comp.contribution / comp.weight) * 100))
              : 0;
            const delta = comp.available && comp.contributionDelta != null && comp.contributionDelta !== 0
              ? comp.contributionDelta
              : 0;
            const prevContribution = comp.available
              ? Math.max(0, Math.min(comp.weight, comp.contribution - delta))
              : 0;
            const prevPct = comp.available && comp.weight > 0
              ? Math.max(0, Math.min(100, (prevContribution / comp.weight) * 100))
              : 0;
            const basePct = delta > 0 ? prevPct : exactPct;
            const deltaLeft = delta > 0 ? prevPct : exactPct;
            const deltaWidth = Math.abs(exactPct - prevPct);
            return (
              <div key={comp.key} className={'affinity-comp-row' + (comp.available ? '' : ' is-missing')}>
                <div className="affinity-comp-head">
                  <span>
                    <strong>{comp.label}</strong>
                    <span className="t3 num"> ({comp.weight})</span>
                  </span>
                  <span className="num affinity-comp-val">
                    {comp.available ? (
                      <>
                        <b>+{fmtScore(comp.contribution)}</b>
                        <span className="t3"> ({pct}%)</span>
                        {delta !== 0 && (
                          <span className={'affinity-comp-delta ' + (delta > 0 ? 'is-up' : 'is-down')}>
                            {delta > 0 ? '+' : '−'}
                            {fmtScore(Math.abs(delta))}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="t3">Không tính</span>
                    )}
                  </span>
                </div>
                <div className={'affinity-comp-bar' + (delta !== 0 && deltaWidth > 0 ? ' has-delta' : '')}>
                  <div className="affinity-comp-fill" style={{ width: `${basePct}%` }} />
                  {delta !== 0 && deltaWidth > 0 && (
                    <div
                      className={'affinity-comp-delta-seg ' + (delta > 0 ? 'is-up' : 'is-down')}
                      style={{ left: `${deltaLeft}%`, width: `${deltaWidth}%` }}
                    />
                  )}
                </div>
                <div className="affinity-comp-detail t3">{comp.detail}</div>
              </div>
            );
          })}
        </div>

        <p className="affinity-modal-foot t3">
          Độc lập với điểm xếp hạng All-Time và thưởng. Thu hồi bonus không làm đổi điểm Yêu thích hiện tại.
        </p>
      </div>
    </div>,
    document.body,
  );

  // Compact Today card — matches Top songs · 30 ngày styling directly
  if (compact) {
    if ((loading && rawRows.length === 0) || error || visibleRanked.length === 0) return null;
    const topItems = visibleRanked.slice(0, 5);
    return (
      <div className="affinity-today-block">
        <SecLink
          title={`Yêu thích hiện tại · ${AFFINITY_WINDOW_DAYS} ngày`}
          link="Xem tất cả"
          onTap={() => c.go('dayReplay', 'affinity')}
        />
        <div className="card song-list">
          {topItems.map((it, idx) => renderAffinityRow(it, idx, true))}
        </div>
        {explainModal}
      </div>
    );
  }

  // Full Insights › Yêu thích view (always latest 15 days)
  const activeList = visibleRanked;

  const formulaHelpModal = formulaHelpOpen && typeof document !== 'undefined' && createPortal(
    <div
      className="emotion-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={viewKind === 'playlists' ? 'Cách tính điểm Playlist yêu thích' : 'Cách tính điểm Yêu thích hiện tại'}
      onClick={() => setFormulaHelpOpen(false)}
    >
      <div className="emotion-modal lifecycle-legend-modal" onClick={e => e.stopPropagation()}>
        <div className="emotion-modal-head">
          <div>
            <strong>{viewKind === 'playlists' ? 'Cách tính điểm Playlist yêu thích' : 'Cách tính điểm Yêu thích (0–100)'}</strong>
            <div className="emotion-modal-sub num">
              {viewKind === 'playlists'
                ? 'Top playlist yêu thích · 30 ngày Usage + Content'
                : `${AFFINITY_WINDOW_DAYS} ngày gần nhất (${fmtShortDm(result.windowStart)}–${fmtShortDm(result.windowEnd)}) · ${vn(result.totalPlaysW30)} lượt · Chủ động ${Math.round(result.intentCoverageW30 * 100)}%${!result.hasFullW30 ? ` · Chưa đủ ${AFFINITY_WINDOW_DAYS} ngày` : ''}`}
            </div>
          </div>
          <button
            type="button"
            className="emotion-modal-close"
            aria-label="Đóng"
            onClick={() => setFormulaHelpOpen(false)}
          >
            ✕
          </button>
        </div>
        {viewKind === 'playlists' ? (
          <>
            <div className="lifecycle-legend-list">
              {[
                { label: 'Mức dùng 30 ngày', weight: 'Usage', color: '#86cfe0', desc: 'Tính theo số bài nghe khác nhau mỗi ngày trong 30 ngày gần nhất, giảm nhẹ theo độ xa và nhân hệ số chuỗi liên tiếp 1.0× → 1.5× (tối đa 7 ngày).' },
                { label: 'Chất lượng nội dung', weight: 'Content', color: '#f2d88f', desc: 'Tổng lượt hiệu dụng các bài trong playlist (chuẩn hóa theo quy mô playlist), giảm trùng lặp nhẹ theo c^0.3 khi một bài xuất hiện ở nhiều playlist.' },
                { label: 'Tỷ trọng theo nhóm', weight: 'Mix', color: '#9fd0a8', desc: 'Playlist thường: 50% Content / 50% Usage · Nhóm Plt: 40% / 60% · Nhóm Best: 30% / 70%.' },
              ].map(item => (
                <div key={item.label} className="lifecycle-legend-row">
                  <span
                    className="lifecycle-legend-icon num"
                    style={{ color: item.color, fontSize: 10, fontWeight: 700, width: 42 }}
                  >
                    {item.weight}
                  </span>
                  <div className="lifecycle-legend-copy">
                    <strong style={{ color: item.color }}>{item.label}</strong>
                    <span>{item.desc}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="bpd-help-footnote">
              Phản ánh những playlist bạn đang yêu thích và mở nghe gần đây. Để xem bảng xếp hạng lâu dài không giảm sau 30 ngày, mở Top Playlist trong menu trang.
            </div>
          </>
        ) : (
          <>
            <div className="lifecycle-legend-list">
              {[
                { label: 'Chủ động', weight: '40đ', color: '#86cfe0', desc: 'Kết hợp số lượt chủ động (40%, tối đa 6 lượt), tỷ lệ chủ động (30%, tối đa 60%) và số ngày chủ động quay lại (30%, tối đa 4 ngày), bán rã 7 ngày. Era Journey tính 0.3x; thiếu tín hiệu trộn mức trung tính 0.35.' },
                { label: 'Tần suất', weight: '20đ', color: '#f2d88f', desc: 'Ngưỡng cố định (độc lập giữa các bài): 75% lượt nghe quy đổi (tối đa 12) + 25% thời lượng (tối đa 90 phút), mỗi lượt bán rã nhẹ 14 ngày. Read tính 0.5x, Sleep tính 0.2x.' },
                { label: 'Đều đặn', weight: '10đ', color: '#9fd0a8', desc: 'Số ngày khác nhau có nghe bài ngoài Sleep trong 15 ngày — đạt tối đa từ 8 ngày trở lên.' },
                { label: 'Liên tiếp', weight: '10đ', color: '#f2b880', desc: 'Chuỗi ngày nghe liên tiếp (ngoài Sleep) từ 2 ngày trở lên kết thúc trong W15, chuẩn hóa cố định tối đa 7 ngày và bán rã 7 ngày khi ngừng chuỗi.' },
                { label: 'Gần đây', weight: '10đ', color: '#c4b5fd', desc: 'Tính từ lần nghe ngoài Sleep gần nhất — hôm nay đạt tối đa, càng nhiều ngày chưa nghe càng giảm (bán rã 5 ngày).' },
                { label: 'Xu hướng', weight: '10đ', color: '#6ee7a8', desc: 'Momentum Trend: 60% (W15 vs P15) + 40% (5 ngày cuối vs 5 ngày trước đó, sàn mẫu 6 lượt) và bán rã 7 ngày.' },
              ].map(item => (
                <div key={item.label} className="lifecycle-legend-row">
                  <span
                    className="lifecycle-legend-icon num"
                    style={{ color: item.color, fontSize: 10, fontWeight: 700, width: 32 }}
                  >
                    {item.weight}
                  </span>
                  <div className="lifecycle-legend-copy">
                    <strong style={{ color: item.color }}>{item.label}</strong>
                    <span>{item.desc}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="bpd-help-footnote">
              Cần ≥2 lượt trên ≥2 ngày và đạt trên 30đ. Nhấn trực tiếp vào điểm số của từng bài để xem chi tiết từng mục. Điểm Yêu thích chỉ phản ánh độ “mê” hiện tại, không ảnh hưởng BXH All-Time hay Bonus.
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );

  return (
    <div className="insights-embedded affinity-full">
      <div className="affinity-subbar">
        <div className="affinity-tabs" role="tablist" aria-label="Chọn danh sách yêu thích">
          <button
            type="button"
            role="tab"
            aria-selected={viewKind === 'songs'}
            className={viewKind === 'songs' ? 'is-active' : undefined}
            onClick={() => setViewKind('songs')}
          >
            Bài hát
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewKind === 'playlists'}
            className={viewKind === 'playlists' ? 'is-active' : undefined}
            onClick={() => setViewKind('playlists')}
          >
            Playlist yêu thích
          </button>
        </div>
        <div className="otd-toolbar-right affinity-toolbar-actions">
          <button
            type="button"
            className="lifecycle-radar-help-btn is-inline"
            aria-label={viewKind === 'playlists' ? 'Cách tính điểm Playlist yêu thích' : 'Cách tính điểm Yêu thích hiện tại'}
            title={viewKind === 'playlists' ? 'Cách tính điểm Playlist yêu thích' : 'Cách tính điểm Yêu thích hiện tại'}
            onClick={() => setFormulaHelpOpen(true)}
          >
            ?
          </button>
          {viewKind === 'songs' && usedCache && <span className="insights-cache-pill">Bản lưu</span>}
        </div>
      </div>

      {viewKind === 'playlists' ? (
        <div className="affinity-playlist-wrap">
          <TopPlaylistsScreen vm={vm} c={c} />
        </div>
      ) : (
        <>
          {loading ? (
            <div className="insights-state-box t3">
              Đang tính điểm Yêu thích hiện tại ({formatVnDateShort(effectiveDate)})…
            </div>
          ) : error ? (
            <div className="insights-state-box is-error" role="alert">
              <p>{error}</p>
              <button type="button" className="insights-retry-btn" onClick={() => setReloadTick(t => t + 1)}>
                Thử lại
              </button>
            </div>
          ) : activeList.length === 0 ? (
            <div className="insights-state-box t3">
              {`Chưa có bài nào đạt ≥2 lượt trên ≥2 ngày trong cửa sổ ${AFFINITY_WINDOW_DAYS} ngày này.`}
            </div>
          ) : (
            <div className="card song-list affinity-list">
              {activeList.map((it, idx) => renderAffinityRow(it, idx, true))}
            </div>
          )}
        </>
      )}

      {explainModal}
      {formulaHelpModal}
    </div>
  );
}

const allTimeAffinityMemCache = new Map<string, AllTimeAffinityItem[]>();

export function AllTimeAffinityPanel({
  vm,
  c,
  asOf,
  helpOpen = false,
  onCloseHelp,
}: {
  vm: VM;
  c: Ctx;
  asOf?: string;
  helpOpen?: boolean;
  onCloseHelp?: () => void;
}) {
  const today = vnToday();
  const effectiveAsOf = asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : today;
  const apiPath = `/insights/affinity-alltime?asOf=${encodeURIComponent(effectiveAsOf)}&v=7`;
  const [items, setItems] = useState<AllTimeAffinityItem[]>(
    () => allTimeAffinityMemCache.get(apiPath) || [],
  );
  const [loading, setLoading] = useState(() => !allTimeAffinityMemCache.has(apiPath));
  const [error, setError] = useState<string | null>(null);
  const [usedCache, setUsedCache] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [explainItem, setExplainItem] = useState<AllTimeAffinityItem | null>(null);
  const [rankChangesOpen, setRankChangesOpen] = useState(false);

  const library = useMemo(() => {
    if (vm?.nowPlayingLibrary?.length) return vm.nowPlayingLibrary;
    if (vm?.playlistLibrary?.length) return vm.playlistLibrary;
    return getLocalLibrary();
  }, [vm?.nowPlayingLibrary, vm?.playlistLibrary]);

  const trackById = useMemo(() => {
    const byId = new Map<string, any>();
    for (const row of library) {
      const id = String(row?.id || row?.tid || row?.track_id || '').trim();
      if (id) byId.set(id, row);
    }
    return byId;
  }, [library]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setUsedCache(false);
    const isClosedPast = effectiveAsOf < `${today.slice(0, 7)}-01`;
    const memHit = allTimeAffinityMemCache.get(apiPath);
    if (memHit && memHit.length > 0) {
      setItems(memHit);
      setLoading(false);
      if (isClosedPast) return;
    }
    const load = async () => {
      const localPromise = readLocalStatsPath(apiPath);
      if (localPromise) {
        try {
          const res = await localPromise;
          if (cancelled) return;
          if (Array.isArray(res?.items)) {
            const list = res.items.slice(0, 50);
            allTimeAffinityMemCache.set(apiPath, list);
            setItems(list);
            setUsedCache(false);
            setLoading(false);
            return;
          }
        } catch {
          if (cancelled) return;
        }
      }
      let hydrated = !!(memHit && memHit.length > 0);
      if (!hydrated) {
        const cached = await getSavedData(apiPath).catch(() => null);
        if (cancelled) return;
        if (Array.isArray(cached?.items) && cached.items.length > 0) {
          const list = cached.items.slice(0, 50);
          allTimeAffinityMemCache.set(apiPath, list);
          setItems(list);
          setLoading(false);
          hydrated = true;
          if (isClosedPast) return;
        }
      }
      try {
        const res = await getFresh(apiPath);
        if (cancelled) return;
        const list = Array.isArray(res?.items) ? res.items.slice(0, 50) : [];
        allTimeAffinityMemCache.set(apiPath, list);
        setItems(list);
        setUsedCache(false);
        setLoading(false);
      } catch {
        if (cancelled) return;
        if (hydrated) {
          setUsedCache(true);
        } else {
          setItems([]);
          setError('Chưa tải được dữ liệu Yêu thích All-time.');
        }
        setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [apiPath, effectiveAsOf, today, reloadTick]);

  const visibleItems = useMemo(() => items.slice(0, 50), [items]);
  const climbedItems = useMemo(
    () =>
      visibleItems
        .map((it, idx) => ({
          it,
          curRank: idx + 1,
          hasPrevRank: Object.prototype.hasOwnProperty.call(it, 'prevRank'),
          prevRank: it.prevRank ?? null,
        }))
        .filter(({ curRank, hasPrevRank, prevRank }) => hasPrevRank && (prevRank == null || prevRank > curRank)),
    [visibleItems],
  );

  const explainModal = explainItem && typeof document !== 'undefined' && createPortal(
    <div
      className="affinity-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Giải thích điểm All-time ${explainItem.title}`}
      onClick={() => setExplainItem(null)}
    >
      <div className="affinity-modal-card" onClick={e => e.stopPropagation()}>
        <div className="affinity-modal-head">
          <div className="affinity-modal-title">
            <strong>{explainItem.title}</strong>
            <span className="t3">{explainItem.artist}</span>
          </div>
          <button
            type="button"
            className="affinity-modal-close"
            aria-label="Đóng"
            onClick={() => setExplainItem(null)}
          >
            ✕
          </button>
        </div>

        <div className="affinity-modal-hero num">
          <div className="affinity-modal-score-box">
            <strong>{fmtScore(explainItem.displayScore)}</strong>
            <span className="t3">/100</span>
            {explainItem.scoreDelta != null && explainItem.scoreDelta !== 0 && (
              <span
                className={
                  'affinity-comp-delta is-hero ' +
                  (explainItem.scoreDelta > 0 ? 'is-up' : 'is-down')
                }
              >
                {explainItem.scoreDelta > 0 ? '+' : '−'}
                {fmtScore(Math.abs(explainItem.scoreDelta))}
              </span>
            )}
            <span className="insights-flag-badge">All-time</span>
          </div>
          <div className="affinity-modal-facts t3">
            <span>Lượt thực: <b>{vn(Math.round(explainItem.effectivePlays * 10) / 10)}x</b></span>
            <span>· <b>{explainItem.activeMonths}</b> tháng</span>
            {explainItem.activeEraCount > 0 && <span>· <b>{explainItem.activeEraCount}</b> kỷ nguyên</span>}
            {explainItem.isCompanion && <span>· Nghe kèm ({explainItem.rankWeight}x)</span>}
          </div>
        </div>

        <div className="affinity-comp-list">
          {explainItem.components.map(comp => {
            const pct = Math.round(comp.value * 100);
            const exactPct = comp.weight > 0
              ? Math.max(0, Math.min(100, (comp.contribution / comp.weight) * 100))
              : 0;
            const delta = comp.contributionDelta != null && comp.contributionDelta !== 0
              ? comp.contributionDelta
              : 0;
            const prevContribution = Math.max(0, Math.min(comp.weight, comp.contribution - delta));
            const prevPct = comp.weight > 0
              ? Math.max(0, Math.min(100, (prevContribution / comp.weight) * 100))
              : 0;
            const basePct = delta > 0 ? prevPct : exactPct;
            const deltaLeft = delta > 0 ? prevPct : exactPct;
            const deltaWidth = Math.abs(exactPct - prevPct);
            return (
              <div key={comp.key} className="affinity-comp-row">
                <div className="affinity-comp-head">
                  <span>
                    <strong>{comp.label}</strong>
                    <span className="t3 num"> ({comp.weight})</span>
                  </span>
                  <span className="num affinity-comp-val">
                    <b>+{fmtScore(comp.contribution)}</b>
                    <span className="t3"> ({pct}%)</span>
                    {delta !== 0 && (
                      <span className={'affinity-comp-delta ' + (delta > 0 ? 'is-up' : 'is-down')}>
                        {delta > 0 ? '+' : '−'}
                        {fmtScore(Math.abs(delta))}
                      </span>
                    )}
                  </span>
                </div>
                <div className={'affinity-comp-bar' + (delta !== 0 && deltaWidth > 0 ? ' has-delta' : '')}>
                  <div className="affinity-comp-fill" style={{ width: `${basePct}%` }} />
                  {delta !== 0 && deltaWidth > 0 && (
                    <div
                      className={'affinity-comp-delta-seg ' + (delta > 0 ? 'is-up' : 'is-down')}
                      style={{ left: `${deltaLeft}%`, width: `${deltaWidth}%` }}
                    />
                  )}
                </div>
                <div className="affinity-comp-detail t3">{comp.detail}</div>
              </div>
            );
          })}
        </div>

        <p className="affinity-modal-foot t3">
          Thang điểm tham khảo độc lập, không làm thay đổi hạng Level All-time chính thức hay lịch sử rank snapshots.
        </p>
      </div>
    </div>,
    document.body,
  );

  const formulaHelpModal = helpOpen && typeof document !== 'undefined' && createPortal(
    <div
      className="emotion-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Cách tính điểm Yêu thích All-time"
      onClick={() => onCloseHelp?.()}
    >
      <div className="emotion-modal lifecycle-legend-modal" onClick={e => e.stopPropagation()}>
        <div className="emotion-modal-head">
          <div>
            <strong>Cách tính Yêu thích All-time (0–100)</strong>
            <div className="emotion-modal-sub">
              Top 50 bài gắn bó bền bỉ nhất toàn thời gian · So sánh với chốt tháng trước
            </div>
          </div>
          <button
            type="button"
            className="emotion-modal-close"
            aria-label="Đóng"
            onClick={() => onCloseHelp?.()}
          >
            ✕
          </button>
        </div>
        <div className="lifecycle-legend-list">
          {[
            { label: 'Tích lũy', weight: '30đ', color: '#f2d88f', desc: 'Lượt nghe thực & giờ nghe (độc lập Bonus/Inactivity, có khấu trừ Read 50% / Sleep 20%), mốc cố định 150 lượt / 15 giờ.' },
            { label: 'Độ bền', weight: '25đ', color: '#9fd0a8', desc: 'Số tháng khác nhau có nghe theo đường cong tiến bộ lên tới 60 tháng (có quy đổi nhẹ cho mốc nền trước 2025).' },
            { label: 'Độ đỉnh', weight: '10đ', color: '#c4b5fd', desc: 'Đỉnh bền vững từ 3 tháng cao nhất (50% / 30% / 20%, trần 60 lượt), tránh ưu tiên bài chỉ bùng 1 tháng.' },
            { label: 'Gắn bó', weight: '10đ', color: '#f2b880', desc: 'Khoảng thời gian gắn bó tới 48 tháng (5đ) + số năm ≥3 tháng nghe (3đ) + quay lại sau ≥90 ngày hoặc chuỗi ≥12 tháng liên tiếp (2đ).' },
            { label: 'Chủ động', weight: '10đ', color: '#f5a9b8', desc: 'Số lượt, số ngày và số tháng chủ động chọn nghe (tự bù trung tính khi thiếu dữ liệu nguồn phát giai đoạn cũ).' },
            { label: 'Xuyên kỷ nguyên', weight: '10đ', color: '#a5b4fc', desc: 'Số kỷ nguyên đã xác nhận có ≥3 lượt trên ≥2 ngày (7đ) + Top 10 kỷ nguyên (2đ) + Bài tiêu biểu (1đ).' },
            { label: 'Nhịp hiện tại', weight: '5đ', color: '#86cfe0', desc: 'Lượt nghe 90 ngày gần nhất và độ mới nghe (yêu cầu ≥3 lượt để đạt trọn độ mới), giữ vai trò phụ.' },
          ].map(item => (
            <div key={item.label} className="lifecycle-legend-row">
              <span
                className="lifecycle-legend-icon num"
                style={{ color: item.color, fontSize: 10, fontWeight: 700, width: 32 }}
              >
                {item.weight}
              </span>
              <div className="lifecycle-legend-copy">
                <strong style={{ color: item.color }}>{item.label}</strong>
                <span>{item.desc}</span>
              </div>
            </div>
          ))}
        </div>
        <div className="bpd-help-footnote">
          Nhấn trực tiếp vào điểm số của từng bài để xem chi tiết điểm từng mục.
        </div>
      </div>
    </div>,
    document.body,
  );

  return (
    <div style={{ marginTop: 4 }}>
      {usedCache && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '0 var(--screen-gutter) 4px' }}>
          <span className="insights-cache-pill">Bản lưu</span>
        </div>
      )}

      {visibleItems.length > 0 && (
        <div className="lifecycle-changes-box" style={{ margin: '0 var(--screen-gutter) 8px' }}>
          <button
            type="button"
            className="lifecycle-changes-toggle"
            aria-expanded={rankChangesOpen}
            onClick={() => setRankChangesOpen(v => !v)}
          >
            <span>Tăng hạng Top 50</span>
            <span className="lifecycle-changes-badge num">{climbedItems.length}</span>
            <span className="lifecycle-changes-chev" aria-hidden="true">{rankChangesOpen ? '▾' : '▸'}</span>
          </button>
          {rankChangesOpen && (
            <div className="lifecycle-changes-list">
              {climbedItems.length === 0 ? (
                <div className="lifecycle-change-row t3" style={{ fontSize: 11.5 }}>
                  Chưa có bài tăng hạng trong tháng này.
                </div>
              ) : climbedItems.map(({ it, curRank, prevRank }) => {
                const isNew = prevRank == null || prevRank > 50;
                const delta = prevRank != null ? prevRank - curRank : 0;
                return (
                  <div key={it.trackId} className="lifecycle-change-row">
                    <button
                      type="button"
                      className="lifecycle-change-song"
                      onClick={() => c.go('song', it.trackId)}
                    >
                      <strong className="ellipsis">{it.title}</strong>
                      <span className="t3 ellipsis">{it.artist}</span>
                    </button>
                    <button
                      type="button"
                      className="lifecycle-change-trans num"
                      onClick={() => setExplainItem(it)}
                      title="Xem bảng tính điểm"
                    >
                      <span className="t3">{prevRank != null ? `#${prevRank}` : 'Mới'}</span>
                      <span className="t3">→</span>
                      <span style={{ color: '#8ee0a8', fontWeight: 600 }}>#{curRank}</span>
                      {!isNew && delta > 0 && (
                        <span style={{ color: '#8ee0a8', fontSize: 10 }}>
                          (+{delta})
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {loading && visibleItems.length === 0 ? (
        <div className="insights-state-box t3">Đang tính điểm Yêu thích All-time…</div>
      ) : error ? (
        <div className="insights-state-box is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="insights-retry-btn" onClick={() => setReloadTick(t => t + 1)}>
            Thử lại
          </button>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="insights-state-box t3">Chưa có đủ dữ liệu để tính Yêu thích All-time.</div>
      ) : (
        <div className="card web-song-grid affinity-list">
          {visibleItems.map((it, idx) => {
            const lib = trackById.get(it.trackId);
            const img = vm?.artwork?.tracks?.[it.trackId] || lib?.image;
            const rawMeta = lib
              ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, effectiveAsOf))
              : trackMetadata({ duration_s: it.durationSeconds || undefined }, effectiveAsOf);
            const albumArtist = lib?.albumArtist || lib?.album_artist || it.artist;
            const canonicalAlb = canonicalAlbum(albumArtist, lib?.album || it.album || '');
            const pid = lib?.apple_pid || lib?.applePid || lib?.persistentId || it.persistentId;
            const inLibrary = lib ? lib.in_library !== 0 : !!pid;

            const row: any = {
              tid: it.trackId,
              rank: idx + 1,
              listIndex: idx + 1,
              title: lib?.title || it.title,
              artist: lib?.artist || it.artist,
              album: canonicalAlb,
              albumDisplay: canonicalAlb,
              albumDisplayTone: lib?.albumTone || 'gray',
              originalAlbum: lib?.originalAlbum || lib?.album || it.album,
              albumArtist,
              ini: ini(lib?.title || it.title),
              img,
              metadata: rawMeta,
              titleTone: !inLibrary ? 'outside-library' : (lib?.titleTone || 'gray'),
              disliked: lib?.disliked === true,
              artistTone: lib?.artistTone || 'gray',
              albumTone: lib?.albumTone || 'gray',
              allTimeRank: lib?.allTimeRank,
              allTimeChange: lib?.allTimeChange,
              allTimeComparison: lib?.allTimeComparison,
              rankWeight: lib?.rankWeight ?? lib?.rank_weight ?? it.rankWeight,
              noRating: lib?.noRating ?? lib?.no_rating,
              stopRating: lib?.stopRating ?? lib?.stop_rating ?? Boolean(lib?.stop_rating_at),
              stop_rating_at: lib?.stop_rating_at,
              currentStreakDays: lib?.currentStreakDays,
              applePid: pid,
              duration_s: lib?.duration_s || it.durationSeconds || undefined,
              last_played: lib?.last_played ?? lib?.lastPlayed ?? it.lastPlayDate,
              outsideLibrary: !inLibrary,
              historySelectable: true,
              onTap: () => c.go('song', it.trackId),
            };

            return (
              <SongListRow
                key={it.trackId}
                r={row}
                twoLine
                showListRank
                overrideRight
                right={
                  <div className="affinity-right num">
                    <button
                      type="button"
                      className="affinity-score-line affinity-score-trigger"
                      data-shortcut-action="1"
                      aria-label={`Giải thích điểm All-time ${row.title}: ${fmtScore(it.displayScore)}`}
                      title="Chạm để xem bảng tính điểm All-time"
                      onPointerDown={e => e.stopPropagation()}
                      onTouchStart={e => e.stopPropagation()}
                      onMouseDown={e => e.stopPropagation()}
                      onClick={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        setExplainItem(it);
                      }}
                    >
                      <strong className="affinity-score">{fmtScore(it.displayScore)}</strong>
                      {it.scoreDelta != null && it.scoreDelta !== 0 && (
                        <span className={'affinity-delta ' + (it.scoreDelta > 0 ? 'is-up' : 'is-down')}>
                          {it.scoreDelta > 0 ? `+${fmtScore(it.scoreDelta)}` : `−${fmtScore(Math.abs(it.scoreDelta))}`}
                        </span>
                      )}
                    </button>
                  </div>
                }
              />
            );
          })}
        </div>
      )}

      {explainModal}
      {formulaHelpModal}
    </div>
  );
}

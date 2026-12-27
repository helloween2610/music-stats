import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  buildCurrentAffinity,
  type AffinityRawPlay,
  type AffinityTrackItem,
} from '../../../../shared/current-affinity';
import { IOS_APP, MAC_APP } from '@/config';
import { getFresh, getSavedData } from '@/lib/api';
import { ini, vn, vnToday } from '@/lib/fmt';
import { playSectionFromHereInNativeApp, type NativeQueueItem } from '@/lib/ios-bridge';
import { getLocalLibrary } from '@/lib/local-library';
import { formatVnDateShort, shiftDateYmd } from '@/lib/day-replay';
import { trackMetadata } from '@/lib/metadata';
import { canonicalAlbum } from '@/lib/album-groups';
import { SongListRow } from '@/screens/main';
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
}: {
  vm: VM;
  c: Ctx;
  compact?: boolean;
}) {
  const today = vnToday();
  const [selectedDate, setSelectedDate] = useState<string>(today);
  const effectiveDate = compact ? today : selectedDate;
  const [excludeCompanion, setExcludeCompanion] = useState(false);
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
        it => it.displayScore > 50 && (!excludeCompanion || !it.isCompanion),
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
            return (
              <div key={comp.key} className={'affinity-comp-row' + (comp.available ? '' : ' is-missing')}>
                <div className="affinity-comp-head">
                  <span>
                    <strong>{comp.label}</strong>
                    <span className="t3 num"> ({comp.weight})</span>
                  </span>
                  <span className="num">
                    {comp.available ? (
                      <>
                        <b>+{fmtScore(comp.contribution)}</b>
                        <span className="t3"> ({pct}%)</span>
                      </>
                    ) : (
                      <span className="t3">Không tính</span>
                    )}
                  </span>
                </div>
                <div className="affinity-comp-bar">
                  <div className="affinity-comp-fill" style={{ width: `${comp.available ? pct : 0}%` }} />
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

  // Full Insights › Yêu thích view (always ranked)
  const activeList = visibleRanked;
  const playableActive = activeList.slice(0, 30).filter(it => it.playable);
  const canNext = effectiveDate < today;

  const formulaHelpModal = formulaHelpOpen && typeof document !== 'undefined' && createPortal(
    <div
      className="emotion-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Cách tính điểm Yêu thích hiện tại"
      onClick={() => setFormulaHelpOpen(false)}
    >
      <div className="emotion-modal lifecycle-legend-modal" onClick={e => e.stopPropagation()}>
        <div className="emotion-modal-head">
          <div>
            <strong>Cách tính điểm Yêu thích (0–100)</strong>
            <div className="emotion-modal-sub">
              Xét {AFFINITY_WINDOW_DAYS} ngày gần nhất · Cần ≥2 lượt trên ≥2 ngày và đạt trên 50đ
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
        <div className="lifecycle-legend-list">
          {[
            { label: 'Chủ động', weight: '30đ', color: '#86cfe0', desc: 'Tỷ lệ lượt bạn tự bấm Phát / chọn bài so với tự phát nối tiếp (đạt tối đa từ ~50% chủ động trở lên).' },
            { label: 'Tần suất', weight: '20đ', color: '#f2d88f', desc: 'Số lượt nghe trong 15 ngày theo thang log so với bài nghe nhiều nhất kỳ (tối thiểu 8 lượt).' },
            { label: 'Số ngày nghe', weight: '15đ', color: '#9fd0a8', desc: 'Số ngày khác nhau có nghe bài — đạt điểm tối đa từ 8 ngày trở lên (ưu tiên nghe đều hơn nghe dồn).' },
            { label: 'Nghe lặp', weight: '15đ', color: '#f2b880', desc: 'Tỷ lệ bật lại cùng một bài nhiều lần trong cùng một ngày (đạt tối đa từ 50% lượt lặp trở lên).' },
            { label: 'Gần đây', weight: '10đ', color: '#c4b5fd', desc: 'Mới nghe hôm nay được điểm tối đa, càng nhiều ngày chưa nghe điểm càng giảm.' },
            { label: 'Xu hướng', weight: '10đ', color: '#6ee7a8', desc: 'So 15 ngày này với 15 ngày trước: bài mới nổi hoặc đang tăng mạnh sẽ đạt điểm cao.' },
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
          Nhấn trực tiếp vào điểm số của từng bài để xem chi tiết điểm từng mục. Điểm Yêu thích chỉ phản ánh độ “mê” hiện tại, không ảnh hưởng BXH All-Time hay Bonus.
        </div>
      </div>
    </div>,
    document.body,
  );

  return (
    <div className="insights-embedded affinity-full">
      <div className="day-replay-toolbar">
        <div className="day-replay-date-nav">
          <button
            type="button"
            className="day-replay-nav-btn"
            aria-label="Ngày trước"
            onClick={() => setSelectedDate(d => shiftDateYmd(d, -1))}
          >
            ‹
          </button>
          <label className="day-replay-date-wrap">
            <svg className="day-replay-date-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="2" />
              <path d="M16 3v4M8 3v4M3 10h18" />
            </svg>
            <span className="day-replay-date-text num">{fmtShortDm(result.windowStart)}–{fmtShortDm(result.windowEnd)}</span>
            <input
              type="date"
              className="day-replay-date-input num"
              value={effectiveDate}
              max={today}
              aria-label="Chọn ngày đánh giá Yêu thích hiện tại"
              onChange={e => e.target.value && setSelectedDate(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="day-replay-nav-btn"
            aria-label="Ngày sau"
            disabled={!canNext}
            onClick={() => setSelectedDate(d => (d < today ? shiftDateYmd(d, 1) : today))}
          >
            ›
          </button>
        </div>

        <div className="otd-toolbar-right affinity-toolbar-actions">
          {effectiveDate !== today && (
            <button type="button" className="insights-action-btn" onClick={() => setSelectedDate(today)}>
              Hôm nay
            </button>
          )}
          {result.companionCount > 0 && (
            <button
              type="button"
              className={'insights-action-btn' + (excludeCompanion ? ' is-primary' : '')}
              aria-pressed={excludeCompanion}
              onClick={() => setExcludeCompanion(v => !v)}
            >
              {excludeCompanion ? 'Đã ẩn nghe kèm' : 'Bỏ nghe kèm'}
            </button>
          )}
          <button
            type="button"
            className="insights-action-btn is-primary"
            disabled={playBusy || playableActive.length === 0}
            onClick={() => void playTopList(activeList, 'Yêu thích hiện tại')}
          >
            ▶ {playBusy ? 'Đang phát…' : `Phát (${vn(playableActive.length)})`}
          </button>
          <button
            type="button"
            className="lifecycle-radar-help-btn"
            style={{ position: 'static' }}
            aria-label="Cách tính điểm Yêu thích hiện tại"
            title="Cách tính điểm Yêu thích hiện tại"
            onClick={() => setFormulaHelpOpen(true)}
          >
            ?
          </button>
          {usedCache && <span className="insights-cache-pill">Bản lưu</span>}
        </div>
      </div>

      <div className="affinity-scope-note t3 num">
        Cửa sổ {AFFINITY_WINDOW_DAYS} ngày ({fmtShortDm(result.windowStart)}–{fmtShortDm(result.windowEnd)}) ·{' '}
        {vn(result.totalPlaysW30)} lượt · Độ phủ chủ động {Math.round(result.intentCoverageW30 * 100)}%
        {!result.hasFullW30 && ` · Chưa đủ ${AFFINITY_WINDOW_DAYS} ngày dữ liệu (chỉ quan sát)`}
      </div>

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

      {explainModal}
      {formulaHelpModal}
    </div>
  );
}

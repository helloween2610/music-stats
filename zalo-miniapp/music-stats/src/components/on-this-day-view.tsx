import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildOnThisDay,
  type OnThisDayRawPlay,
  type OnThisDayTopTrack,
  type OnThisDayYearCard,
} from '../../../../shared/on-this-day';
import { IOS_APP, MAC_APP } from '@/config';
import { getFresh, getSavedData } from '@/lib/api';
import { ini, vn, vnToday } from '@/lib/fmt';
import { playSectionFromHereInNativeApp, type NativeQueueItem } from '@/lib/ios-bridge';
import { getLocalLibrary } from '@/lib/local-library';
import { formatVnDateShort, shiftDateYmd } from '@/lib/day-replay';
import { trackMetadata } from '@/lib/metadata';
import { canonicalAlbum } from '@/lib/album-groups';
import { SongListRow } from '@/screens/main';
import type { Ctx, VM } from '@/vm';

function fmtOtdDur(seconds: number): string {
  if (!(seconds > 0)) return '0m';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function fmtDayMonth(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${Number(m[3])}/${Number(m[2])}`;
}

export function OnThisDayView({
  vm,
  c,
  compact = false,
  anchorDate: propAnchorDate,
}: {
  vm: VM;
  c: Ctx;
  compact?: boolean;
  anchorDate?: string;
}) {
  const today = vnToday();
  const [selectedDate, setSelectedDate] = useState<string>(propAnchorDate || today);
  const effectiveDate = compact ? (propAnchorDate || today) : selectedDate;
  const includeRecent = !compact;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usedCache, setUsedCache] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [rawPlays, setRawPlays] = useState<OnThisDayRawPlay[]>([]);
  const [replayBusyDate, setReplayBusyDate] = useState<string | null>(null);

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
    setLoading(true);
    setError(null);
    setUsedCache(false);

    const apiPath = `/memories/on-this-day?date=${encodeURIComponent(effectiveDate)}${includeRecent ? '&includeRecent=1' : ''}`;

    const normalizeRows = (rows: any[]): OnThisDayRawPlay[] =>
      rows.map((row: any, idx: number) => {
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
          playedAt: row?.played_at != null ? Number(row.played_at) : null,
          completedAt: row?.completed_at != null ? Number(row.completed_at) : null,
          playDate: String(row?.play_date || ''),
          firstPlayDate: row?.first_play_date ? String(row.first_play_date) : null,
          baselinePlays: row?.plays_to_12_2024 != null ? Number(row.plays_to_12_2024) : null,
        };
      });

    const load = async () => {
      try {
        const res = await getFresh(apiPath);
        if (cancelled) return;
        setRawPlays(normalizeRows(Array.isArray(res?.rows) ? res.rows : []));
        setLoading(false);
      } catch {
        const cached = await getSavedData(apiPath).catch(() => null);
        if (cancelled) return;
        if (Array.isArray(cached?.rows)) {
          setRawPlays(normalizeRows(cached.rows));
          setUsedCache(true);
          setLoading(false);
        } else {
          setRawPlays([]);
          setError('Chưa tải được dữ liệu Ngày này năm ấy.');
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [effectiveDate, includeRecent, reloadTick, trackById, trackByArtistTitle]);

  const result = useMemo(
    () => buildOnThisDay(effectiveDate, rawPlays, { includeRecent }),
    [effectiveDate, rawPlays, includeRecent],
  );

  const replayYear = useCallback(
    async (card: OnThisDayYearCard) => {
      if (replayBusyDate) return;
      if (!IOS_APP && !MAC_APP) {
        c.ptoast('Phát lại hàng chờ chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
        return;
      }
      const playableItems: NativeQueueItem[] = [];
      for (const item of card.orderedPlays) {
        if (!item.playable || !item.persistentId) continue;
        playableItems.push({
          persistentId: item.persistentId,
          title: item.title,
          artist: item.artist,
          album: item.album,
        });
      }
      if (!playableItems.length) {
        c.ptoast(`Ngày ${formatVnDateShort(card.date)} không có bài khả dụng trong thư viện thiết bị.`);
        return;
      }
      setReplayBusyDate(card.date);
      try {
        const ok = await playSectionFromHereInNativeApp(playableItems, 0, 'play');
        if (ok) {
          const notes: string[] = [];
          if (card.unplayableCount > 0) notes.push(`bỏ qua ${card.unplayableCount} ngoài thư viện`);
          if (card.missingTimeCount > 0) notes.push(`${card.missingTimeCount} lượt thiếu giờ`);
          const base = `Đang phát lại ${formatVnDateShort(card.date)} (${playableItems.length} lượt)`;
          c.ptoast(notes.length ? `${base} · ${notes.join(', ')}` : base);
        } else {
          c.ptoast('Chưa gửi được hàng chờ phát lại sang trình phát.');
        }
      } catch {
        c.ptoast('Chưa phát lại được ngày này.');
      } finally {
        setReplayBusyDate(null);
      }
    },
    [replayBusyDate, c],
  );

  const renderSongRow = (tr: OnThisDayTopTrack, card: OnThisDayYearCard) => {
    const lib =
      (tr.trackId ? trackById.get(tr.trackId) : undefined) ||
      trackByArtistTitle.get(`${tr.artist.toLocaleLowerCase()}\u001f${tr.title.toLocaleLowerCase()}`);
    const img = (tr.trackId ? vm?.artwork?.tracks?.[tr.trackId] : undefined) || lib?.image;
    const rawMeta = lib
      ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, today))
      : trackMetadata({ duration_s: tr.playCount > 0 ? Math.round(tr.durationSeconds / tr.playCount) : undefined }, today);
    const visibleMetadata = rawMeta.filter((m: any) => m.title !== 'Lần nghe cuối');
    const albumArtist = lib?.albumArtist || lib?.album_artist || tr.artist;
    const canonicalAlb = canonicalAlbum(albumArtist, lib?.album || '');
    const pid = lib?.apple_pid || lib?.applePid || lib?.persistentId;
    const inLibrary = lib ? lib.in_library !== 0 : !!pid;

    const row: any = {
      tid: tr.trackId || lib?.id || undefined,
      title: lib?.title || tr.title,
      artist: lib?.artist || tr.artist,
      album: canonicalAlb,
      albumDisplay: canonicalAlb,
      albumDisplayTone: lib?.albumTone || 'gray',
      originalAlbum: lib?.originalAlbum || lib?.album,
      albumArtist,
      ini: ini(lib?.title || tr.title),
      img,
      metadata: visibleMetadata,
      titleTone: !inLibrary ? 'outside-library' : (lib?.titleTone || 'gray'),
      disliked: lib?.disliked === true,
      artistTone: lib?.artistTone || 'gray',
      albumTone: lib?.albumTone || 'gray',
      allTimeRank: lib?.allTimeRank,
      allTimeChange: lib?.allTimeChange,
      allTimeComparison: lib?.allTimeComparison,
      rankWeight: lib?.rankWeight ?? lib?.rank_weight,
      noRating: lib?.noRating ?? lib?.no_rating,
      stopRating: lib?.stopRating ?? lib?.stop_rating ?? Boolean(lib?.stop_rating_at),
      stop_rating_at: lib?.stop_rating_at,
      currentStreakDays: lib?.currentStreakDays,
      applePid: pid,
      duration_s: lib?.duration_s || (tr.playCount > 0 ? Math.round(tr.durationSeconds / tr.playCount) : undefined),
      last_played: lib?.last_played ?? lib?.lastPlayed,
      outsideLibrary: !inLibrary,
      historySelectable: true,
      onTap: (tr.trackId || lib?.id) ? () => c.go('song', String(tr.trackId || lib?.id)) : undefined,
    };

    return (
      <div key={`${card.date}:${tr.trackKey}`} className="otd-song-row-wrap">
        <SongListRow
          r={row}
          twoLine
          forceTwoLineArtist
          softFocusArtwork
          overrideRight
          right={
            <div className="otd-song-right num">
              <span className="otd-track-count">{vn(tr.playCount)}x</span>
              {tr.firstTag === 'first-listen' && (
                <span className="insights-flag-badge is-accent">Lần đầu nghe</span>
              )}
              {tr.firstTag === 'first-recorded' && (
                <span className="insights-flag-badge">Lần đầu ghi nhận</span>
              )}
            </div>
          }
        />
      </div>
    );
  };

  // On Today screen (compact mode), collapse/hide automatically when there are no results or loading
  if (compact) {
    if (loading || error || result.years.length === 0) return null;
    return (
      <section className="otd-today-section" aria-label="Ngày này năm ấy">
        <div className="otd-today-head">
          <strong>Ngày này năm ấy · {fmtDayMonth(effectiveDate)}</strong>
          <button type="button" className="otd-today-more" onClick={() => c.go('dayReplay', 'onThisDay')}>
            Xem thêm ›
          </button>
        </div>
        <div className="otd-today-cards">
          {result.years.map(card => (
            <article key={card.date} className="otd-card is-compact">
              <div className="otd-card-head">
                <div className="otd-card-year num">
                  <strong>{card.year}</strong>
                  <span className="t3">{card.label}</span>
                </div>
                <div className="otd-card-stats num">
                  <b>{vn(card.playCount)}x</b>
                  <span className="t3">· {fmtOtdDur(card.totalDurationSeconds)} · {vn(card.distinctTracks)} bài</span>
                </div>
              </div>

              {card.topArtist && (
                <div className="otd-top-artist t3">
                  Dẫn đầu:{' '}
                  <button type="button" className="otd-artist-link" onClick={() => c.go('artist', card.topArtist!.name)}>
                    {card.topArtist.name}
                  </button>{' '}
                  <span className="num">({vn(card.topArtist.playCount)}x)</span>
                </div>
              )}

              <div className="otd-song-list">
                {card.topTracks.map(tr => renderSongRow(tr, card))}
              </div>

              <div className="otd-card-actions">
                <button
                  type="button"
                  className="insights-action-btn"
                  onClick={() => c.go('dayReplay', card.date)}
                >
                  Mở phiên
                </button>
                <button
                  type="button"
                  className="insights-action-btn is-primary otd-play-btn"
                  disabled={replayBusyDate === card.date || card.playableCount === 0}
                  onClick={() => void replayYear(card)}
                >
                  ▶ {replayBusyDate === card.date ? 'Đang phát…' : `Phát lại (${vn(card.playableCount)})`}
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    );
  }

  // Full Insights › Phiên nghe › Ngày này năm ấy view
  return (
    <div className="insights-embedded otd-full">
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
            <span className="day-replay-date-text num">Ngày {fmtDayMonth(effectiveDate)}</span>
            <input
              type="date"
              className="day-replay-date-input num"
              value={effectiveDate}
              max={today}
              aria-label="Chọn ngày xem Ngày này năm ấy"
              onChange={e => e.target.value && setSelectedDate(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="day-replay-nav-btn"
            aria-label="Ngày sau"
            onClick={() => setSelectedDate(d => shiftDateYmd(d, 1))}
          >
            ›
          </button>
        </div>

        <div className="otd-toolbar-right">
          {effectiveDate !== today && (
            <button
              type="button"
              className="insights-action-btn"
              onClick={() => setSelectedDate(today)}
            >
              Hôm nay
            </button>
          )}
          {usedCache && <span className="insights-cache-pill">Bản lưu</span>}
        </div>
      </div>

      {loading ? (
        <div className="insights-state-box t3">
          Đang tìm lịch sử ngày {fmtDayMonth(effectiveDate)}…
        </div>
      ) : error ? (
        <div className="insights-state-box is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="insights-retry-btn" onClick={() => setReloadTick(t => t + 1)}>
            Thử lại
          </button>
        </div>
      ) : result.years.length === 0 ? (
        <div className="insights-state-box t3">
          Chưa có lượt nghe nào được ghi nhận vào ngày <strong>{fmtDayMonth(effectiveDate)}</strong> ở các kỳ trước (từ 01/04/2024).
        </div>
      ) : (
        <div className="otd-year-list">
          {result.years.map(card => (
            <article key={card.date} className="otd-card">
              <div className="otd-card-head">
                <div className="otd-card-year num">
                  <strong>{formatVnDateShort(card.date)}</strong>
                  <span className={'insights-flag-badge' + (card.kind === 'year' ? ' is-accent' : '')}>{card.label}</span>
                </div>
                <div className="otd-card-stats num">
                  <b>{vn(card.playCount)}x</b>
                  <span className="t3">· {fmtOtdDur(card.totalDurationSeconds)} · {vn(card.distinctTracks)} bài</span>
                </div>
              </div>

              {card.topArtist && (
                <div className="otd-top-artist t3">
                  Nghệ sĩ dẫn đầu:{' '}
                  <button type="button" className="otd-artist-link" onClick={() => c.go('artist', card.topArtist!.name)}>
                    {card.topArtist.name}
                  </button>{' '}
                  <span className="num">({vn(card.topArtist.playCount)}x · {fmtOtdDur(card.topArtist.durationSeconds)})</span>
                </div>
              )}

              <div className="otd-song-list">
                {card.topTracks.map(tr => renderSongRow(tr, card))}
              </div>

              {(card.unplayableCount > 0 || card.missingTimeCount > 0) && (
                <p className="otd-caveat t3">
                  {card.unplayableCount > 0 && `${vn(card.unplayableCount)} lượt ngoài thư viện thiết bị`}
                  {card.unplayableCount > 0 && card.missingTimeCount > 0 && ' · '}
                  {card.missingTimeCount > 0 && `${vn(card.missingTimeCount)} lượt thiếu mốc giờ (thứ tự gần đúng)`}
                </p>
              )}

              <div className="otd-card-actions">
                <button
                  type="button"
                  className="insights-action-btn"
                  onClick={() => c.go('dayReplay', card.date)}
                >
                  Mở phiên
                </button>
                <button
                  type="button"
                  className="insights-action-btn"
                  onClick={() => c.go('dayReplay', `calendar:${card.date.slice(0, 7)}`)}
                >
                  Mở lịch
                </button>
                <button
                  type="button"
                  className="insights-action-btn is-primary otd-play-btn"
                  disabled={replayBusyDate === card.date || card.playableCount === 0}
                  onClick={() => void replayYear(card)}
                >
                  ▶ {replayBusyDate === card.date ? 'Đang phát…' : `Phát lại (${vn(card.playableCount)})`}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

interface OnThisMonthTrackItem {
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  playCount: number;
  durationSeconds: number;
  firstTag: 'first-listen' | 'first-recorded' | null;
}

interface OnThisMonthCard {
  ym: string;
  year: number;
  month: number;
  yearsAgo: number;
  label: string;
  playCount: number;
  activeDays: number;
  distinctTracks: number;
  totalDurationSeconds: number;
  topArtist: { name: string; playCount: number; durationSeconds: number } | null;
  topTracks: OnThisMonthTrackItem[];
  replayTracks: OnThisMonthTrackItem[];
}

export function OnThisMonthView({
  vm,
  c,
  onOpenMonth,
  onOpenCalendar,
}: {
  vm: VM;
  c: Ctx;
  onOpenMonth?: (ym: string) => void;
  onOpenCalendar?: (ym: string) => void;
}) {
  const today = vnToday();
  const currentYear = Number(today.slice(0, 4)) || 2026;
  const currentMonth = Number(today.slice(5, 7)) || 12;
  const [selectedMonth, setSelectedMonth] = useState<number>(currentMonth);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usedCache, setUsedCache] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [months, setMonths] = useState<OnThisMonthCard[]>([]);
  const [replayBusyYm, setReplayBusyYm] = useState<string | null>(null);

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
    setLoading(true);
    setError(null);
    setUsedCache(false);

    const apiPath = `/memories/on-this-month?year=${currentYear}&month=${selectedMonth}`;

    const load = async () => {
      try {
        const res = await getFresh(apiPath);
        if (cancelled) return;
        setMonths(Array.isArray(res?.months) ? res.months : []);
        setLoading(false);
      } catch {
        const cached = await getSavedData(apiPath).catch(() => null);
        if (cancelled) return;
        if (Array.isArray(cached?.months)) {
          setMonths(cached.months);
          setUsedCache(true);
          setLoading(false);
        } else {
          setMonths([]);
          setError('Chưa tải được dữ liệu Tháng này năm trước.');
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [currentYear, selectedMonth, reloadTick]);

  const resolvePlayableQueue = useCallback(
    (card: OnThisMonthCard): NativeQueueItem[] => {
      const items: NativeQueueItem[] = [];
      for (const tr of card.replayTracks) {
        const lib =
          (tr.trackId ? trackById.get(tr.trackId) : undefined) ||
          trackByArtistTitle.get(`${tr.artist.toLocaleLowerCase()}\u001f${tr.title.toLocaleLowerCase()}`);
        const inLibrary = lib ? lib.in_library !== 0 : !!tr.persistentId;
        const pid = inLibrary
          ? String(tr.persistentId || lib?.apple_pid || lib?.applePid || lib?.persistentId || '').trim()
          : '';
        if (!pid) continue;
        items.push({
          persistentId: pid,
          title: lib?.title || tr.title,
          artist: lib?.artist || tr.artist,
          album: tr.album || lib?.album || undefined,
        });
      }
      return items;
    },
    [trackById, trackByArtistTitle],
  );

  const replayMonth = useCallback(
    async (card: OnThisMonthCard) => {
      if (replayBusyYm) return;
      if (!IOS_APP && !MAC_APP) {
        c.ptoast('Phát lại hàng chờ chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
        return;
      }
      const playableItems = resolvePlayableQueue(card);
      if (!playableItems.length) {
        c.ptoast(`Tháng ${card.month}/${card.year} không có bài khả dụng trong thư viện thiết bị.`);
        return;
      }
      setReplayBusyYm(card.ym);
      try {
        const ok = await playSectionFromHereInNativeApp(playableItems, 0, 'play');
        if (ok) {
          c.ptoast(`Đang phát Top ${playableItems.length} bài của T${card.month}/${card.year}`);
        } else {
          c.ptoast('Chưa gửi được hàng chờ phát lại sang trình phát.');
        }
      } catch {
        c.ptoast('Chưa phát lại được tháng này.');
      } finally {
        setReplayBusyYm(null);
      }
    },
    [replayBusyYm, resolvePlayableQueue, c],
  );

  const renderMonthSongRow = (tr: OnThisMonthTrackItem, card: OnThisMonthCard, idx: number) => {
    const lib =
      (tr.trackId ? trackById.get(tr.trackId) : undefined) ||
      trackByArtistTitle.get(`${tr.artist.toLocaleLowerCase()}\u001f${tr.title.toLocaleLowerCase()}`);
    const img = (tr.trackId ? vm?.artwork?.tracks?.[tr.trackId] : undefined) || lib?.image;
    const rawMeta = lib
      ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, today))
      : trackMetadata({ duration_s: tr.playCount > 0 ? Math.round(tr.durationSeconds / tr.playCount) : undefined }, today);
    const visibleMetadata = rawMeta.filter((m: any) => m.title !== 'Lần nghe cuối');
    const albumArtist = lib?.albumArtist || lib?.album_artist || tr.artist;
    const canonicalAlb = canonicalAlbum(albumArtist, lib?.album || tr.album || '');
    const pid = lib?.apple_pid || lib?.applePid || lib?.persistentId || tr.persistentId;
    const inLibrary = lib ? lib.in_library !== 0 : !!pid;

    const row: any = {
      tid: tr.trackId || lib?.id || undefined,
      title: lib?.title || tr.title,
      artist: lib?.artist || tr.artist,
      album: canonicalAlb,
      albumDisplay: canonicalAlb,
      albumDisplayTone: lib?.albumTone || 'gray',
      originalAlbum: lib?.originalAlbum || lib?.album || tr.album,
      albumArtist,
      ini: ini(lib?.title || tr.title),
      img,
      metadata: visibleMetadata,
      titleTone: !inLibrary ? 'outside-library' : (lib?.titleTone || 'gray'),
      disliked: lib?.disliked === true,
      artistTone: lib?.artistTone || 'gray',
      albumTone: lib?.albumTone || 'gray',
      allTimeRank: lib?.allTimeRank,
      allTimeChange: lib?.allTimeChange,
      allTimeComparison: lib?.allTimeComparison,
      rankWeight: lib?.rankWeight ?? lib?.rank_weight,
      noRating: lib?.noRating ?? lib?.no_rating,
      stopRating: lib?.stopRating ?? lib?.stop_rating ?? Boolean(lib?.stop_rating_at),
      stop_rating_at: lib?.stop_rating_at,
      currentStreakDays: lib?.currentStreakDays,
      applePid: pid,
      duration_s: lib?.duration_s || (tr.playCount > 0 ? Math.round(tr.durationSeconds / tr.playCount) : undefined),
      last_played: lib?.last_played ?? lib?.lastPlayed,
      outsideLibrary: !inLibrary,
      historySelectable: true,
      onTap: (tr.trackId || lib?.id) ? () => c.go('song', String(tr.trackId || lib?.id)) : undefined,
    };

    return (
      <div key={`${card.ym}:${tr.trackId || idx}`} className="otd-song-row-wrap">
        <SongListRow
          r={row}
          twoLine
          forceTwoLineArtist
          softFocusArtwork
          overrideRight
          right={
            <div className="otd-song-right num">
              <span className="otd-track-count">{vn(tr.playCount)}x</span>
              {tr.firstTag === 'first-listen' && (
                <span className="insights-flag-badge is-accent">Lần đầu nghe</span>
              )}
              {tr.firstTag === 'first-recorded' && (
                <span className="insights-flag-badge">Lần đầu ghi nhận</span>
              )}
            </div>
          }
        />
      </div>
    );
  };

  const stepMonth = (delta: number) => {
    setSelectedMonth(m => ((m - 1 + delta + 12) % 12) + 1);
  };

  return (
    <div className="insights-embedded otd-full">
      <div className="day-replay-toolbar">
        <div className="day-replay-date-nav">
          <button
            type="button"
            className="day-replay-nav-btn"
            aria-label="Tháng trước"
            onClick={() => stepMonth(-1)}
          >
            ‹
          </button>
          <span className="day-replay-date-wrap">
            <svg className="day-replay-date-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="2" />
              <path d="M16 3v4M8 3v4M3 10h18" />
            </svg>
            <span className="day-replay-date-text num">Tháng {selectedMonth}</span>
          </span>
          <button
            type="button"
            className="day-replay-nav-btn"
            aria-label="Tháng sau"
            onClick={() => stepMonth(1)}
          >
            ›
          </button>
        </div>

        <div className="otd-toolbar-right">
          {selectedMonth !== currentMonth && (
            <button
              type="button"
              className="insights-action-btn"
              onClick={() => setSelectedMonth(currentMonth)}
            >
              Tháng này
            </button>
          )}
          {usedCache && <span className="insights-cache-pill">Bản lưu</span>}
        </div>
      </div>

      {loading ? (
        <div className="insights-state-box t3">
          Đang tổng hợp Tháng {selectedMonth} các năm trước…
        </div>
      ) : error ? (
        <div className="insights-state-box is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="insights-retry-btn" onClick={() => setReloadTick(t => t + 1)}>
            Thử lại
          </button>
        </div>
      ) : months.length === 0 ? (
        <div className="insights-state-box t3">
          Chưa có lượt nghe nào được ghi nhận trong <strong>Tháng {selectedMonth}</strong> ở các năm trước (từ 04/2024).
        </div>
      ) : (
        <div className="otd-year-list">
          {months.map(card => {
            const playableCount = resolvePlayableQueue(card).length;
            return (
              <article key={card.ym} className="otd-card">
                <div className="otd-card-head">
                  <div className="otd-card-year num">
                    <strong>T{card.month}/{card.year}</strong>
                    <span className="insights-flag-badge is-accent">{card.label}</span>
                  </div>
                  <div className="otd-card-stats num">
                    <b>{vn(card.playCount)}x</b>
                    <span className="t3">· {fmtOtdDur(card.totalDurationSeconds)} · {vn(card.distinctTracks)} bài · {vn(card.activeDays)} ngày</span>
                  </div>
                </div>

                {card.topArtist && (
                  <div className="otd-top-artist t3">
                    Nghệ sĩ dẫn đầu:{' '}
                    <button type="button" className="otd-artist-link" onClick={() => c.go('artist', card.topArtist!.name)}>
                      {card.topArtist.name}
                    </button>{' '}
                    <span className="num">({vn(card.topArtist.playCount)}x · {fmtOtdDur(card.topArtist.durationSeconds)})</span>
                  </div>
                )}

                <div className="otd-song-list">
                  {card.topTracks.map((tr, idx) => renderMonthSongRow(tr, card, idx))}
                </div>

                <div className="otd-card-actions">
                  <button
                    type="button"
                    className="insights-action-btn"
                    onClick={() => (onOpenMonth ? onOpenMonth(card.ym) : c.go('dayReplay', 'month'))}
                  >
                    Mở phiên
                  </button>
                  <button
                    type="button"
                    className="insights-action-btn"
                    onClick={() => (onOpenCalendar ? onOpenCalendar(card.ym) : c.go('dayReplay', `calendar:${card.ym}`))}
                  >
                    Mở lịch
                  </button>
                  <button
                    type="button"
                    className="insights-action-btn is-primary otd-play-btn"
                    disabled={replayBusyYm === card.ym || playableCount === 0}
                    onClick={() => void replayMonth(card)}
                  >
                    ▶ {replayBusyYm === card.ym ? 'Đang phát…' : `Phát lại (${vn(playableCount)})`}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

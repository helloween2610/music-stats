import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildListeningSessions, type ListeningMode, type ListeningSession, type SessionRawPlay } from '../../../../shared/listening-sessions';
import { fmtSessionDurCompact } from '@/components/listening-sessions-view';
import { LastPlayedText } from '@/components/music-metadata';
import { PanelErrorBoundary } from '@/components/panel-error-boundary';

const LazyListeningModesView = lazy(() =>
  import('@/components/listening-modes-view').then(m => ({ default: m.ListeningModesView })),
);
const LazyMusicalCalendarView = lazy(() =>
  import('@/components/musical-calendar-view').then(m => ({ default: m.MusicalCalendarView })),
);
const LazyCurrentAffinityView = lazy(() =>
  import('@/components/current-affinity-view').then(m => ({ default: m.CurrentAffinityView })),
);
const LazyPersonalRecordsView = lazy(() =>
  import('@/components/personal-records-view').then(m => ({ default: m.PersonalRecordsView })),
);
const LazyOnThisDayView = lazy(() =>
  import('@/components/on-this-day-view').then(m => ({ default: m.OnThisDayView })),
);
const LazyOnThisMonthView = lazy(() =>
  import('@/components/on-this-day-view').then(m => ({ default: m.OnThisMonthView })),
);
const LazySongLifecyclePanel = lazy(() =>
  import('@/components/song-lifecycle-panel').then(m => ({ default: m.SongLifecyclePanel })),
);
const LazyMusicalErasPanel = lazy(() =>
  import('@/components/musical-eras-panel').then(m => ({ default: m.MusicalErasPanel })),
);
const LazyBonusDashboardView = lazy(() =>
  import('@/components/bonus-dashboard').then(m => ({ default: m.BonusDashboardView })),
);
import { getFresh, getSavedData } from '@/lib/api';
import { fmtWhen, ini, vn, vnToday } from '@/lib/fmt';
import { playSectionFromHereInNativeApp, type NativeQueueItem } from '@/lib/ios-bridge';
import {
  buildDayReplay,
  buildReplayQueueSlice,
  DEFAULT_DAY_REPLAY_FILTERS,
  formatVnDateShort,
  shiftDateMonths,
  shiftDateYmd,
  type DayReplayContext,
  type DayReplayFilters,
  type DayReplayOccurrence,
  type DayReplayRawPlay,
} from '@/lib/day-replay';
import { SongListRow } from '@/screens/main';
import { elapsedAgeLabel, lastPlayedColor, trackMetadata } from '@/lib/metadata';
import { canonicalAlbum } from '@/lib/album-groups';
import { getLocalLibrary } from '@/lib/local-library';
import { MANUAL_RECONCILIATION_ENABLED } from '@/lib/lastfm-policy';
import { recentMacVersion, reconciliationPresentation } from '@/lib/reconciliation-presentation';
import type { Ctx, VM } from '@/vm';

function fmtDuration(seconds: number): string {
  if (!(seconds > 0)) return '0m';
  const mins = Math.round(seconds / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return `${mins}m`;
}

function mondayOfWeek(ymd: string): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return ymd;
  const day = new Date(ms).getUTCDay();
  const offset = day === 0 ? 6 : day - 1;
  return shiftDateYmd(ymd, -offset);
}

function fmtShortDayMonth(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${Number(m[3])}/${Number(m[2])}`;
}

function formatWeekDayHeading(ymd: string, today: string): string {
  if (ymd === today) return `Hôm nay · ${formatVnDateShort(ymd)}`;
  if (ymd === shiftDateYmd(today, -1)) return `Hôm qua · ${formatVnDateShort(ymd)}`;
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return formatVnDateShort(ymd);
  const dows = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  return `${dows[new Date(ms).getUTCDay()]} · ${formatVnDateShort(ymd)}`;
}

function shiftYm(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr) || 2026;
  const m = (Number(mStr) || 1) - 1 + delta;
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12 + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

function monthBounds(ym: string, today: string): { from: string; to: string } {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr) || Number(today.slice(0, 4));
  const m = Number(mStr) || Number(today.slice(5, 7));
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const from = `${y}-${String(m).padStart(2, '0')}-01`;
  const end = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { from, to: end > today ? today : end };
}

function fmtYmLabel(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  return `T${Number(mStr)}/${yStr}`;
}

function ModeMiniIcon({ mode }: { mode: Exclude<ListeningMode, 'normal'> }) {
  if (mode === 'sleep') {
    return (
      <span className="session-mode-icon is-sleep" title="Có lượt Nghe ngủ" aria-label="Nghe ngủ">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round"/></svg>
      </span>
    );
  }
  if (mode === 'read') {
    return (
      <span className="session-mode-icon is-read" title="Có lượt Đọc sách" aria-label="Đọc sách">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round"/></svg>
      </span>
    );
  }
  if (mode === 'work') {
    return (
      <span className="session-mode-icon is-work" title="Có lượt Làm việc (Work)" aria-label="Làm việc">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.9"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" strokeWidth="1.9"/></svg>
      </span>
    );
  }
  return (
    <span className="session-mode-icon is-unknown" title="Có lượt Chưa rõ chế độ" aria-label="Chưa rõ">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.9"/><path d="M9.5 9.2a2.7 2.7 0 0 1 5.1.9c0 1.7-2.6 2.1-2.6 3.7M12 17.2h.01" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"/></svg>
    </span>
  );
}

function SessionModeIcons({ modes }: { modes: Record<ListeningMode, number> }) {
  const present = (['sleep', 'read', 'work', 'unknown'] as const).filter(m => (modes?.[m] || 0) > 0);
  if (!present.length) return null;
  return (
    <span className="session-mode-icons">
      {present.map(m => <ModeMiniIcon key={m} mode={m} />)}
    </span>
  );
}

export function DayReplayScreen({ vm, c }: { vm: VM; c: Ctx }) {
  const today = vnToday();
  const thisWeekStart = useMemo(() => mondayOfWeek(today), [today]);
  const thisMonthYm = today.slice(0, 7);
  const initialScope: 'day' | 'week' | 'month' | 'onThisDay' | 'onThisMonth' =
    c.id === 'week'
      ? 'week'
      : c.id === 'month'
        ? 'month'
        : c.id === 'onThisDay'
          ? 'onThisDay'
          : c.id === 'onThisMonth'
            ? 'onThisMonth'
            : 'day';
  const initialDate = typeof c.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.id) ? c.id : today;
  const calendarTargetYm = typeof c.id === 'string' && /^calendar:\d{4}-\d{2}$/.test(c.id) ? c.id.slice(9) : null;
  const initialViewMode: 'eras' | 'calendar' | 'day' | 'modes' | 'affinity' | 'records' | 'lifecycle' | 'bonus' =
    c.p?.focusEraId || c.p?.openJourney || c.id === 'eras'
      ? 'eras'
      : c.id === 'bonus' || c.p?.bonusTrackId
        ? 'bonus'
        : c.id === 'lifecycle'
          ? 'lifecycle'
          : c.id === 'affinity'
            ? 'affinity'
            : c.id === 'records' || c.id === 'simulator'
              ? 'records'
              : c.id === 'calendar' || calendarTargetYm
                ? 'calendar'
                : c.id === 'week' || c.id === 'month' || c.id === 'onThisDay' || c.id === 'onThisMonth' || (typeof c.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.id))
                  ? 'day'
                  : 'affinity';
  const [viewMode, setViewMode] = useState<'eras' | 'calendar' | 'day' | 'modes' | 'affinity' | 'records' | 'lifecycle' | 'bonus'>(initialViewMode);
  const [calendarPos, setCalendarPos] = useState<{ year: number; month: number }>(() => {
    if (calendarTargetYm) {
      return { year: Number(calendarTargetYm.slice(0, 4)), month: Number(calendarTargetYm.slice(5, 7)) };
    }
    return {
      year: Number(today.slice(0, 4)) || 2026,
      month: Number(today.slice(5, 7)) || 12,
    };
  });
  const [dayScope, setDayScope] = useState<'day' | 'week' | 'month' | 'onThisDay' | 'onThisMonth'>(initialScope);
  const [weekStart, setWeekStart] = useState<string>(thisWeekStart);
  const [monthYm, setMonthYm] = useState<string>(thisMonthYm);
  const [date, setDate] = useState<string>(initialDate);
  const weekEnd = useMemo(() => {
    const sunday = shiftDateYmd(weekStart, 6);
    return sunday > today ? today : sunday;
  }, [weekStart, today]);
  const monthRangeObj = useMemo(() => monthBounds(monthYm, today), [monthYm, today]);
  const multiSessionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [filters, setFilters] = useState<DayReplayFilters>(DEFAULT_DAY_REPLAY_FILTERS);
  const [loading, setLoading] = useState(true);
  const [usedRecentFallback, setUsedRecentFallback] = useState(false);
  const [rawRows, setRawRows] = useState<DayReplayRawPlay[]>([]);
  const [rawById, setRawById] = useState<Map<string, any>>(() => new Map());
  const [expandedWeekSessionIds, setExpandedWeekSessionIds] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [confirmLarge, setConfirmLarge] = useState<{ startIndex: number; count: number } | null>(null);

  useEffect(() => {
    if (c.p?.focusEraId || c.p?.openJourney) {
      setViewMode('eras');
    }
  }, [c.p?.focusEraId, c.p?.openJourney]);

  useEffect(() => {
    if (c.id === 'eras') {
      setViewMode('eras');
    } else if (c.id === 'bonus' || c.p?.bonusTrackId) {
      setViewMode('bonus');
    } else if (c.id === 'lifecycle') {
      setViewMode('lifecycle');
    } else if (c.id === 'affinity' || c.id === 'affinity:playlists') {
      setViewMode('affinity');
    } else if (c.id === 'calendar') {
      setViewMode('calendar');
    } else if (typeof c.id === 'string' && /^calendar:\d{4}-\d{2}$/.test(c.id)) {
      const ym = c.id.slice(9);
      setCalendarPos({ year: Number(ym.slice(0, 4)), month: Number(ym.slice(5, 7)) });
      setViewMode('calendar');
    } else if (c.id === 'onThisDay') {
      setViewMode('day');
      setDayScope('onThisDay');
    } else if (c.id === 'onThisMonth') {
      setViewMode('day');
      setDayScope('onThisMonth');
    } else if (c.id === 'week') {
      setViewMode('day');
      setDayScope('week');
      setWeekStart(thisWeekStart);
      setExpandedWeekSessionIds({});
    } else if (c.id === 'month') {
      setViewMode('day');
      setDayScope('month');
      setMonthYm(thisMonthYm);
      setExpandedWeekSessionIds({});
    } else if (typeof c.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.id)) {
      setViewMode('day');
      setDate(c.id);
      setDayScope('day');
    }
  }, [c.id, thisWeekStart, thisMonthYm]);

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

  const resolveBonusArtwork = useCallback(
    (trackId: string) => {
      const track: any = trackById.get(trackId);
      if (!track) return undefined;
      return {
        img: track.image || track.img,
        rank: Number(track.allTimeRank || track.rank || 0) || undefined,
        change: Number.isInteger(track.allTimeChange) ? track.allTimeChange : undefined,
        comparison: track.allTimeComparison,
      };
    },
    [trackById],
  );

  useEffect(() => {
    if (dayScope === 'onThisDay' || dayScope === 'onThisMonth') {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setConfirmLarge(null);
    const load = async () => {
      let rows: any[] | null = null;
      let fallback = false;
      const activeRange =
        dayScope === 'week'
          ? { from: weekStart, to: weekEnd }
          : dayScope === 'month'
            ? monthRangeObj
            : { from: date, to: date };
      try {
        const endpoint =
          dayScope === 'day'
            ? `/history/day?date=${encodeURIComponent(date)}`
            : `/insights/sessions?from=${encodeURIComponent(activeRange.from)}&to=${encodeURIComponent(activeRange.to)}`;
        const res = await getFresh(endpoint);
        if (Array.isArray(res?.rows)) rows = res.rows;
      } catch {
        // Fallback for preview before Backend endpoint is available
        fallback = true;
        const recent = await getSavedData('/recent?limit=200').catch(() => null);
        if (Array.isArray(recent?.rows)) {
          rows = dayScope === 'day'
            ? recent.rows.filter((r: any) => String(r?.play_date || '') === date)
            : recent.rows.filter((r: any) => {
                const d = String(r?.play_date || '');
                return d >= activeRange.from && d <= activeRange.to;
              });
        } else {
          rows = [];
        }
      }
      if (cancelled) return;
      setUsedRecentFallback(fallback);
      const nextRawById = new Map<string, any>();
      const normalized: DayReplayRawPlay[] = (rows || []).map((row: any, idx: number) => {
        const keyId = row?.id ?? `${row?.play_date || date}:${idx}`;
        nextRawById.set(String(keyId), row);
        const tid = row?.track_id ? String(row.track_id) : null;
        const rawTitle = String(row?.track_title || row?.title || '').trim();
        const rawArtist = String(row?.track_artist || row?.artist || '').trim();
        const lib = (tid ? trackById.get(tid) : undefined)
          || trackByArtistTitle.get(`${rawArtist.toLocaleLowerCase()}\u001f${rawTitle.toLocaleLowerCase()}`);
        const inLibrary = lib ? lib.in_library !== 0 : !!row?.apple_pid;
        const pid = inLibrary ? String(row?.apple_pid || lib?.apple_pid || lib?.applePid || lib?.persistentId || '').trim() : '';
        const ctxRaw = row?.listening_context ?? row?.context;
        const context: DayReplayContext =
          ctxRaw === 'sleep' || ctxRaw === 'read' || ctxRaw === 'work' ? ctxRaw : 'normal';
        return {
          id: keyId,
          trackId: tid || (lib?.id ? String(lib.id) : null),
          title: rawTitle || String(lib?.title || 'Chưa rõ tên bài'),
          artist: rawArtist || String(lib?.artist || 'Chưa rõ nghệ sĩ'),
          album: row?.track_album || row?.album || lib?.album || undefined,
          persistentId: pid || undefined,
          durationSeconds: Number(row?.duration_s ?? lib?.duration_s ?? lib?.duration) || 0,
          playedAt: row?.played_at != null ? Number(row.played_at) : null,
          completedAt: row?.completed_at != null ? Number(row.completed_at) : null,
          playDate: String(row?.play_date || date),
          hour: row?.hour != null ? Number(row.hour) : null,
          minute: row?.minute != null ? Number(row.minute) : null,
          source: String(row?.source || 'unknown'),
          context,
        };
      });
      setRawById(nextRawById);
      setRawRows(normalized);
      setLoading(false);
    };
    void load();
    return () => { cancelled = true; };
  }, [dayScope, weekStart, weekEnd, monthRangeObj.from, monthRangeObj.to, date, trackById, trackByArtistTitle]);

  const result = useMemo(() => buildDayReplay(date, rawRows, filters), [date, rawRows, filters]);
  const passesContextFilter = (ctx: DayReplayContext) => {
    if (ctx === 'sleep') return filters.includeSleep;
    if (ctx === 'read') return filters.includeRead;
    if (ctx === 'work') return filters.includeWork;
    if (ctx === 'unknown') return filters.includeUnknown;
    return filters.includeNormal;
  };
  const daySessionsResult = useMemo(() => {
    const filteredRaw: SessionRawPlay[] = rawRows.filter(r => {
      if (dayScope === 'day' && r.playDate && r.playDate !== date) return false;
      return passesContextFilter(r.context || 'unknown');
    });
    const rangeObj =
      dayScope === 'week'
        ? { from: weekStart, to: weekEnd }
        : dayScope === 'month'
          ? monthRangeObj
          : { from: date, to: date };
    return buildListeningSessions(
      filteredRaw,
      rangeObj,
      { includeOverlappingRange: dayScope === 'day' },
    );
  }, [dayScope, weekStart, weekEnd, monthRangeObj.from, monthRangeObj.to, date, rawRows, filters]);
  const daySessions = daySessionsResult.sessions;
  const longestSessionId = daySessionsResult.summary.sessionCount > 1 ? daySessionsResult.summary.longestSessionId : null;

  // Group multi-day (week / month) sessions by startDate descending (newest day first, chronological within day)
  const multiDayGroups = useMemo(() => {
    if (dayScope === 'day') return [];
    const map = new Map<string, ListeningSession[]>();
    for (const s of daySessions) {
      const list = map.get(s.startDate) || [];
      list.push(s);
      map.set(s.startDate, list);
    }
    return [...map.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([ymd, sessions]) => ({
        date: ymd,
        sessions: [...sessions].sort((a, b) => a.startSeconds - b.startSeconds),
        totalPlays: sessions.reduce((acc, s) => acc + s.playCount, 0),
        totalDurationSeconds: sessions.reduce((acc, s) => acc + s.nominalDurationSeconds, 0),
      }));
  }, [dayScope, daySessions]);

  const focusLongestMultiSession = () => {
    const id = daySessionsResult.summary.longestSessionId;
    if (!id) return;
    setExpandedWeekSessionIds(prev => ({ ...prev, [id]: true }));
    window.requestAnimationFrame(() => {
      multiSessionRefs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const dedupedDayQueue = useMemo(() => buildReplayQueueSlice(result.ordered, 0, { dedupe: true }), [result.ordered]);

  const quickCards = useMemo(() => {
    return [
      {
        id: 'this-month',
        label: 'Tháng này',
        sub: fmtYmLabel(thisMonthYm),
        target: '__month__',
      },
      {
        id: 'this-week',
        label: 'Tuần này',
        sub: thisWeekStart === today ? fmtShortDayMonth(today) : `${fmtShortDayMonth(thisWeekStart)}–${fmtShortDayMonth(today)}`,
        target: '__week__',
      },
      { id: 'today', label: 'Hôm nay', sub: formatVnDateShort(today), target: today },
      { id: 'on-this-day', label: `Ngày ${fmtShortDayMonth(today)}`, sub: 'Năm ấy', target: '__onThisDay__' },
      { id: 'on-this-month', label: `Tháng ${Number(today.slice(5, 7))}`, sub: 'Năm ấy', target: '__onThisMonth__' },
    ];
  }, [today, thisWeekStart, thisMonthYm]);

  const startReplay = async (list: DayReplayOccurrence[], startIndex = 0, skipConfirm = false, dedupe = false) => {
    if (busy) return;
    const { playable, skippedCount } = buildReplayQueueSlice(list, startIndex, { dedupe });
    if (!playable.length) {
      c.ptoast('Không có bài khả dụng trong thư viện thiết bị để phát lại.');
      return;
    }
    if (!skipConfirm && playable.length > 30) {
      setConfirmLarge({ startIndex, count: playable.length });
      return;
    }
    setConfirmLarge(null);
    const items: NativeQueueItem[] = playable.map(item => ({
      persistentId: item.persistentId,
      title: item.title,
      artist: item.artist,
      album: item.album,
      durationSeconds: item.durationSeconds > 0 ? item.durationSeconds : undefined,
    }));
    setBusy(true);
    try {
      const ok = await playSectionFromHereInNativeApp(items, 0, 'play');
      if (ok) {
        const msg = `Đang phát lại ngày ${formatVnDateShort(date)} (${items.length} lượt)`;
        c.ptoast(skippedCount > 0 ? `${msg} · bỏ qua ${skippedCount} lượt chưa khớp thư viện` : msg);
      } else {
        c.ptoast('Phát lại hàng chờ chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
      }
    } catch {
      c.ptoast('Chưa phát lại được danh sách ngày này.');
    } finally {
      setBusy(false);
    }
  };

  const canNext = date < today;

  const insightTabs: Array<{ id: typeof viewMode; label: string; icon: JSX.Element }> = [
    {
      id: 'affinity',
      label: 'Yêu thích',
      icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.5-7-9.5A4.2 4.2 0 0 1 9.2 6.3c1.3 0 2.3.7 2.8 1.6.5-.9 1.5-1.6 2.8-1.6A4.2 4.2 0 0 1 19 10.5C19 15.5 12 20 12 20Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/></svg>,
    },
    {
      id: 'lifecycle',
      label: 'Vòng đời',
      icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4l2.5-6 4 12 2.5-6H21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>,
    },
    {
      id: 'day',
      label: 'Phiên nghe',
      icon: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M12 7.5v4.8l3.2 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>,
    },
    {
      id: 'calendar',
      label: 'Lịch nghe',
      icon: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M8 3v4M16 3v4M3.5 10h17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    },
    {
      id: 'bonus',
      label: 'Bonus',
      icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.3 5.7L20 11l-5.7 2.3L12 19l-2.3-5.7L4 11l5.7-2.3L12 3Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/></svg>,
    },
    {
      id: 'modes',
      label: 'Chế độ',
      icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 15.2A8 8 0 0 1 8.8 4a8.2 8.2 0 1 0 11.2 11.2Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/></svg>,
    },
    {
      id: 'records',
      label: 'Kỷ lục',
      icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v4a5 5 0 0 1-10 0V4ZM7 6H4.5a1.5 1.5 0 0 0 0 3H7M17 6h2.5a1.5 1.5 0 0 1 0 3H17M12 13v4M9 20h6M10 17h4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>,
    },
    {
      id: 'eras',
      label: 'Eras',
      icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h11M4 17h14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/><circle cx="18.5" cy="12" r="2" fill="none" stroke="currentColor" strokeWidth="1.8"/></svg>,
    },
  ];

  return (
    <div className="day-replay-screen">
      <div className="settings-tabs settings-primary-tabs insights-icon-tabs" role="tablist" aria-label="Chế độ xem Insights">
        {insightTabs.map(tab => {
          const active = viewMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              className={active ? 'on' : ''}
              aria-selected={active}
              aria-pressed={active}
              aria-label={tab.label}
              title={tab.label}
              onClick={() => setViewMode(tab.id)}
            >
              {tab.icon}
              <span className="insights-tab-label">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {viewMode === 'eras' ? (
        <PanelErrorBoundary label="Eras" resetKey="eras">
          <Suspense fallback={<div className="note pretty" role="status">Đang tải kỷ nguyên âm nhạc…</div>}>
            <LazyMusicalErasPanel c={c} vm={vm} />
          </Suspense>
        </PanelErrorBoundary>
      ) : viewMode === 'calendar' ? (
        <PanelErrorBoundary label="Lịch nghe" resetKey="calendar">
          <Suspense fallback={<div className="note pretty" role="status">Đang tải lịch nghe…</div>}>
            <LazyMusicalCalendarView
              vm={vm}
              c={c}
              initialYear={calendarPos.year}
              initialMonth={calendarPos.month}
              onCalendarPositionChange={(y, m) => setCalendarPos(prev => (prev.year === y && prev.month === m ? prev : { year: y, month: m }))}
              onOpenDate={ymd => {
                setDayScope('day');
                setDate(ymd);
                setViewMode('day');
              }}
            />
          </Suspense>
        </PanelErrorBoundary>
      ) : viewMode === 'modes' ? (
        <PanelErrorBoundary label="Chế độ nghe" resetKey="modes">
          <Suspense fallback={<div className="note pretty" role="status">Đang tải chế độ nghe…</div>}>
            <LazyListeningModesView vm={vm} c={c} />
          </Suspense>
        </PanelErrorBoundary>
      ) : viewMode === 'affinity' ? (
        <PanelErrorBoundary label="Yêu thích 15 ngày" resetKey="affinity">
          <Suspense fallback={<div className="note pretty" role="status">Đang tải bảng yêu thích…</div>}>
            <LazyCurrentAffinityView vm={vm} c={c} initialKind={c.id === 'affinity:playlists' ? 'playlists' : 'songs'} />
          </Suspense>
        </PanelErrorBoundary>
      ) : viewMode === 'lifecycle' ? (
        <PanelErrorBoundary label="Vòng đời bài hát" resetKey="lifecycle">
          <Suspense fallback={<div className="note pretty" role="status">Đang tải vòng đời bài hát…</div>}>
            <LazySongLifecyclePanel vm={vm} c={c} />
          </Suspense>
        </PanelErrorBoundary>
      ) : viewMode === 'bonus' ? (
        <PanelErrorBoundary label="Điểm thưởng & phạt" resetKey="bonus">
          <Suspense fallback={<div className="note pretty" role="status">Đang tải phân tích thưởng &amp; phạt…</div>}>
            <LazyBonusDashboardView
              c={c}
              inline
              initialTrackId={c.p.bonusTrackId}
              initialTrackTitle={c.p.bonusTrackTitle}
              resolveTrackArtwork={resolveBonusArtwork}
            />
          </Suspense>
        </PanelErrorBoundary>
      ) : viewMode === 'records' ? (
        <PanelErrorBoundary label="Kỷ lục cá nhân" resetKey="records">
          <Suspense fallback={<div className="note pretty" role="status">Đang tải kỷ lục cá nhân…</div>}>
            <LazyPersonalRecordsView vm={vm} c={c} />
          </Suspense>
        </PanelErrorBoundary>
      ) : (
        <>
      <div className="day-replay-quick-cards" role="group" aria-label="Chọn nhanh ngày">
        {quickCards.map(card => {
          const isActive =
            card.target === '__month__'
              ? dayScope === 'month' && monthYm === thisMonthYm
              : card.target === '__week__'
                ? dayScope === 'week' && weekStart === thisWeekStart
                : card.target === '__onThisDay__'
                  ? dayScope === 'onThisDay'
                  : card.target === '__onThisMonth__'
                    ? dayScope === 'onThisMonth'
                    : dayScope === 'day' && date === card.target;
          return (
            <button
              key={card.id}
              type="button"
              className={'day-replay-quick-card' + (isActive ? ' is-active' : '')}
              aria-pressed={isActive}
              onClick={() => {
                if (card.target === '__month__') {
                  setDayScope('month');
                  setMonthYm(thisMonthYm);
                  setExpandedWeekSessionIds({});
                } else if (card.target === '__week__') {
                  setDayScope('week');
                  setWeekStart(thisWeekStart);
                  setExpandedWeekSessionIds({});
                } else if (card.target === '__onThisDay__') {
                  setDayScope('onThisDay');
                } else if (card.target === '__onThisMonth__') {
                  setDayScope('onThisMonth');
                } else {
                  setDayScope('day');
                  setDate(card.target);
                }
              }}
            >
              <strong>{card.label}</strong>
              <span className="num">{card.sub}</span>
            </button>
          );
        })}
      </div>

      {dayScope === 'onThisDay' ? (
        <PanelErrorBoundary label="Ngày này năm xưa" resetKey="onThisDay">
          <Suspense fallback={<div className="note pretty" role="status">Đang tải Ngày này năm xưa…</div>}>
            <LazyOnThisDayView vm={vm} c={c} />
          </Suspense>
        </PanelErrorBoundary>
      ) : dayScope === 'onThisMonth' ? (
        <PanelErrorBoundary label="Tháng này năm xưa" resetKey="onThisMonth">
          <Suspense fallback={<div className="note pretty" role="status">Đang tải Tháng này năm xưa…</div>}>
            <LazyOnThisMonthView
              vm={vm}
              c={c}
              onOpenMonth={ym => {
                setMonthYm(ym);
                setDayScope('month');
                setExpandedWeekSessionIds({});
              }}
              onOpenCalendar={ym => {
                setCalendarPos({ year: Number(ym.slice(0, 4)), month: Number(ym.slice(5, 7)) });
                setViewMode('calendar');
              }}
            />
          </Suspense>
        </PanelErrorBoundary>
      ) : (
        <>
      <div className="day-replay-toolbar">
        <div className="day-replay-date-nav">
          <button
            type="button"
            className="day-replay-nav-btn"
            aria-label={dayScope === 'month' ? 'Tháng trước' : dayScope === 'week' ? 'Tuần trước' : 'Ngày trước'}
            onClick={() => {
              if (dayScope === 'month') {
                setMonthYm(m => shiftYm(m, -1));
                setExpandedWeekSessionIds({});
              } else if (dayScope === 'week') {
                setWeekStart(w => shiftDateYmd(w, -7));
                setExpandedWeekSessionIds({});
              } else {
                setDate(d => shiftDateYmd(d, -1));
              }
            }}
          >
            ‹
          </button>
          <label className="day-replay-date-wrap">
            <svg className="day-replay-date-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="2" />
              <path d="M16 3v4M8 3v4M3 10h18" />
            </svg>
            <span className="day-replay-date-text num">
              {dayScope === 'month'
                ? fmtYmLabel(monthYm)
                : dayScope === 'week'
                  ? `${fmtShortDayMonth(weekStart)}–${fmtShortDayMonth(weekEnd)}`
                  : formatVnDateShort(date)}
            </span>
            <input
              type="date"
              className="day-replay-date-input num"
              value={dayScope === 'month' ? `${monthYm}-01` : dayScope === 'week' ? weekStart : date}
              max={today}
              aria-label={dayScope === 'month' ? 'Chọn tháng phát lại' : dayScope === 'week' ? 'Chọn tuần phát lại' : 'Chọn ngày phát lại'}
              onChange={e => {
                if (!e.target.value) return;
                if (dayScope === 'month') {
                  setMonthYm(e.target.value.slice(0, 7));
                  setExpandedWeekSessionIds({});
                } else if (dayScope === 'week') {
                  setWeekStart(mondayOfWeek(e.target.value));
                  setExpandedWeekSessionIds({});
                } else {
                  setDate(e.target.value);
                }
              }}
            />
          </label>
          <button
            type="button"
            className="day-replay-nav-btn"
            aria-label={dayScope === 'month' ? 'Tháng sau' : dayScope === 'week' ? 'Tuần sau' : 'Ngày sau'}
            disabled={
              dayScope === 'month'
                ? monthYm >= thisMonthYm
                : dayScope === 'week'
                  ? weekStart >= thisWeekStart
                  : !canNext
            }
            onClick={() => {
              if (dayScope === 'month') {
                setMonthYm(m => {
                  const next = shiftYm(m, 1);
                  return next > thisMonthYm ? thisMonthYm : next;
                });
                setExpandedWeekSessionIds({});
              } else if (dayScope === 'week') {
                setWeekStart(w => {
                  const next = shiftDateYmd(w, 7);
                  return next > thisWeekStart ? thisWeekStart : next;
                });
                setExpandedWeekSessionIds({});
              } else {
                setDate(d => shiftDateYmd(d, 1));
              }
            }}
          >
            ›
          </button>
        </div>

        <div className="day-replay-filters" role="group" aria-label="Lọc ngữ cảnh nghe">
          <button type="button" className="is-icon" data-mode="normal" aria-label="Gồm lượt nghe thường" title="Gồm lượt nghe thường" aria-pressed={filters.includeNormal} onClick={() => setFilters(f => ({ ...f, includeNormal: !f.includeNormal }))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14v-2a8 8 0 0 1 16 0v2" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/><rect x="3" y="13" width="4" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.7"/><rect x="17" y="13" width="4" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.7"/></svg>
          </button>
          <button type="button" className="is-icon" data-mode="work" aria-label="Gồm lượt nghe làm việc (Work)" title="Gồm lượt nghe làm việc (Work)" aria-pressed={filters.includeWork} onClick={() => setFilters(f => ({ ...f, includeWork: !f.includeWork }))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" strokeWidth="1.7"/></svg>
          </button>
          <button type="button" className="is-icon" data-mode="read" aria-label="Gồm lượt nghe đọc (0.7/0.6/0.5x)" title="Gồm lượt nghe đọc" aria-pressed={filters.includeRead} onClick={() => setFilters(f => ({ ...f, includeRead: !f.includeRead }))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>
          </button>
          <button type="button" className="is-icon" data-mode="sleep" aria-label="Gồm lượt nghe ngủ" title="Gồm lượt nghe ngủ" aria-pressed={filters.includeSleep} onClick={() => setFilters(f => ({ ...f, includeSleep: !f.includeSleep }))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>
          </button>
        </div>
      </div>

      {usedRecentFallback && date < shiftDateYmd(today, -3) && (
        <div className="day-replay-notice t3">
          Preview đang dùng dữ liệu tạm từ <code>/recent</code> (chưa deploy <code>/history/day</code> lên server) nên các ngày cũ hơn có thể chưa hiển thị đủ.
        </div>
      )}

      {dayScope === 'day' ? (
        <div className="day-replay-summary-bar">
          <div className="day-replay-summary-copy num">
            <strong>{vn(result.summary.totalPlays)}x</strong>
            <span className="t3">· {fmtDuration(result.summary.totalDurationSeconds)} · {vn(result.summary.distinctTracks)} bài</span>
            {result.summary.repeatCount > 0 && <span className="t3">· {vn(result.summary.repeatCount)} lặp</span>}
          </div>
          {dedupedDayQueue.playable.length > 0 && (
            <button
              type="button"
              className="day-replay-cta"
              disabled={busy}
              onClick={() => void startReplay(result.ordered, 0, false, true)}
            >
              ▶ Phát lại ngày ({vn(dedupedDayQueue.playable.length)})
            </button>
          )}
        </div>
      ) : (
        <div className="insights-kpi-grid day-replay-kpi-grid" aria-label="Tóm tắt phiên nghe">
          <div className="insights-kpi-card">
            <span className="insights-kpi-label t3">Số phiên</span>
            <strong className="insights-kpi-value num">{vn(daySessionsResult.summary.sessionCount)}</strong>
            <span className="insights-kpi-sub t3 num">{vn(daySessionsResult.summary.assignedPlays)} lượt</span>
          </div>
          <div className="insights-kpi-card">
            <span className="insights-kpi-label t3">Trung vị</span>
            <strong className="insights-kpi-value num">{fmtSessionDurCompact(daySessionsResult.summary.medianNominalSeconds)}</strong>
            <span className="insights-kpi-sub t3 num">kéo dài {fmtSessionDurCompact(daySessionsResult.summary.medianSpanSeconds)}</span>
          </div>
          <div className="insights-kpi-card">
            <span className="insights-kpi-label t3">Trung bình</span>
            <strong className="insights-kpi-value num">{fmtSessionDurCompact(daySessionsResult.summary.avgNominalSeconds)}</strong>
            <span className="insights-kpi-sub t3 num">tổng {fmtSessionDurCompact(daySessionsResult.summary.totalNominalDurationSeconds)}</span>
          </div>
          <button
            type="button"
            className={'insights-kpi-card is-interactive' + (daySessionsResult.summary.longestSessionId ? '' : ' is-disabled')}
            disabled={!daySessionsResult.summary.longestSessionId}
            onClick={focusLongestMultiSession}
          >
            <span className="insights-kpi-label t3">Phiên dài nhất</span>
            <strong className="insights-kpi-value num">{fmtSessionDurCompact(daySessionsResult.summary.longestNominalSeconds)}</strong>
            <span className="insights-kpi-sub t3 num">
              {daySessionsResult.summary.longestSessionId ? 'Chạm để mở →' : '—'}
            </span>
          </button>
        </div>
      )}

      {confirmLarge && (
        <div className="day-replay-confirm" role="alertdialog" aria-label="Xác nhận phát lại nhiều bài">
          <span>Phát lại <strong>{vn(confirmLarge.count)} bài</strong> theo đúng thứ tự (không lặp, tắt shuffle)?</span>
          <div className="day-replay-confirm-actions">
            <button type="button" onClick={() => setConfirmLarge(null)}>Hủy</button>
            <button type="button" className="is-primary" onClick={() => void startReplay(result.ordered, confirmLarge.startIndex, true, true)}>Phát ngay</button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="day-replay-empty t3">
          {dayScope === 'month'
            ? `Đang tải các phiên ${fmtYmLabel(monthYm)}…`
            : dayScope === 'week'
              ? `Đang tải các phiên tuần ${fmtShortDayMonth(weekStart)}–${fmtShortDayMonth(weekEnd)}…`
              : `Đang tải lịch sử ngày ${formatVnDateShort(date)}…`}
        </div>
      ) : dayScope !== 'day' ? (
        multiDayGroups.length === 0 ? (
          <div className="day-replay-empty t3">
            Không có phiên nghe phù hợp trong {dayScope === 'month' ? fmtYmLabel(monthYm) : 'tuần này'}.
          </div>
        ) : (
          <div className="day-replay-week-groups">
            {multiDayGroups.map(dayGroup => (
              <section key={dayGroup.date} className="day-replay-week-day">
                <header className="day-replay-week-day-head">
                  <button
                    type="button"
                    className="day-replay-week-day-title"
                    onClick={() => {
                      setDayScope('day');
                      setDate(dayGroup.date);
                    }}
                  >
                    {formatWeekDayHeading(dayGroup.date, today)}
                  </button>
                  <span className="t3 num">
                    {vn(dayGroup.sessions.length)} phiên · {vn(dayGroup.totalPlays)} lượt · {fmtDuration(dayGroup.totalDurationSeconds)}
                  </span>
                </header>

                <div className="day-replay-sessions">
                  {dayGroup.sessions.map((session, sIdx) => {
                    const isOpen = !!expandedWeekSessionIds[session.id];
                    const isLongest = longestSessionId === session.id;
                    const sessionOccurrences: DayReplayOccurrence[] = session.items.map(it => ({
                      occurrenceKey: it.occurrenceKey,
                      playId: it.playId,
                      trackId: it.trackId,
                      title: it.title,
                      artist: it.artist,
                      album: it.album,
                      persistentId: it.persistentId,
                      durationSeconds: it.durationSeconds,
                      timestampSeconds: it.startSeconds,
                      timestampKind: it.startEstimated ? 'completed' : 'start',
                      localTimeLabel: it.localTimeLabel,
                      source: it.source,
                      context: it.mode,
                      timestampTie: false,
                      playable: it.playable,
                    }));
                    const playableCount = sessionOccurrences.filter(it => it.playable).length;
                    return (
                      <div
                        key={session.id}
                        ref={el => {
                          multiSessionRefs.current[session.id] = el;
                        }}
                        className={'day-replay-session-block' + (isOpen ? ' is-open' : '')}
                      >
                        <div className="day-replay-session-bar is-collapsible">
                          <button
                            type="button"
                            className="day-replay-session-bar-trigger"
                            aria-expanded={isOpen}
                            onClick={() =>
                              setExpandedWeekSessionIds(prev => ({ ...prev, [session.id]: !prev[session.id] }))
                            }
                          >
                            <div className="day-replay-session-bar-left num">
                              <span className="day-replay-session-chevron" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                              <strong>Phiên {sIdx + 1} · {session.startTimeLabel}–{session.endTimeLabel}</strong>
                              <span className="t3">
                                {fmtDuration(session.nominalDurationSeconds)} · {vn(session.playCount)} lượt
                              </span>
                              <SessionModeIcons modes={session.modes} />
                              {session.crossesMidnight && <span className="insights-flag-badge is-midnight">Qua 00:00</span>}
                              {session.hasOverlap && (
                                <span
                                  className="insights-flag-badge is-warn"
                                  title="Có 2 lượt nghe giao nhau về thời gian (ví dụ nghe song song trên Mac và iPhone hoặc tua bài)"
                                >
                                  Chồng lấn
                                </span>
                              )}
                              {isLongest && <span className="insights-flag-badge is-accent">Dài nhất</span>}
                            </div>
                          </button>
                          {playableCount > 0 && (
                            <button
                              type="button"
                              className="day-replay-session-play"
                              disabled={busy}
                              onClick={() => void startReplay(sessionOccurrences, 0, true, false)}
                            >
                              ▶ Phát
                            </button>
                          )}
                        </div>
                        {isOpen && (
                          <div className="day-replay-list">
                            {sessionOccurrences.map((item, idx) => {
                              const lib = (item.trackId ? trackById.get(item.trackId) : undefined)
                                || trackByArtistTitle.get(`${item.artist.toLocaleLowerCase()}\u001f${item.title.toLocaleLowerCase()}`);
                              const img = (item.trackId ? vm?.artwork?.tracks?.[item.trackId] : undefined) || lib?.image;
                              const { playable: fromHerePlayable } = buildReplayQueueSlice(sessionOccurrences, idx, { dedupe: false });
                              const queueItems: NativeQueueItem[] = fromHerePlayable.map(entry => ({
                                persistentId: entry.persistentId,
                                title: entry.title,
                                artist: entry.artist,
                                album: entry.album,
                              }));
                              const rawMeta = lib
                                ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, today))
                                : trackMetadata({ duration_s: item.durationSeconds || undefined }, today);
                              const lastPlayedAt = lib?.last_played ?? lib?.lastPlayed;
                              const lastPlayed = lastPlayedAt
                                ? { text: '▷' + elapsedAgeLabel(lastPlayedAt), detail: fmtWhen(lastPlayedAt), color: lastPlayedColor(lastPlayedAt) }
                                : rawMeta.find((m: any) => m.title === 'Lần nghe cuối');
                              const visibleMetadata = rawMeta.filter((m: any) => m.title !== 'Lần nghe cuối');
                              const albumArtist = lib?.albumArtist || lib?.album_artist || item.artist;
                              const canonicalAlb = canonicalAlbum(albumArtist, lib?.album || item.album || '');
                              const rawPlay = rawById.get(String(item.playId));
                              const { status: reconcileStatus, badge: reconcileBadge, appleEvidence } = rawPlay
                                ? reconciliationPresentation(rawPlay)
                                : { status: undefined, badge: undefined, appleEvidence: undefined };
                              const macVersion = rawPlay ? recentMacVersion(rawPlay) : undefined;
                              const row: any = {
                                tid: item.trackId || lib?.id || undefined,
                                title: lib?.title || item.title,
                                artist: lib?.artist || item.artist,
                                album: canonicalAlb,
                                albumDisplay: canonicalAlb,
                                albumDisplayTone: lib?.albumTone || 'gray',
                                originalAlbum: lib?.originalAlbum || lib?.album || item.album,
                                albumArtist,
                                ini: ini(lib?.title || item.title),
                                img,
                                metadata: visibleMetadata,
                                titleTone: !item.playable ? 'outside-library' : (lib?.titleTone || 'gray'),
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
                                applePid: item.persistentId || lib?.applePid || lib?.apple_pid || lib?.persistentId,
                                duration_s: item.durationSeconds || lib?.duration_s || undefined,
                                last_played: lastPlayedAt,
                                outsideLibrary: !item.playable,
                                playRecordId: rawPlay?.id,
                                reconciliationSource: rawPlay?.source,
                                reconciliationReview: MANUAL_RECONCILIATION_ENABLED && rawPlay?.id != null,
                                reconcileStatus,
                                reconcileBadge,
                                appleEvidence,
                                macVersion,
                                nativeDevice: rawPlay?.native_device,
                                nativeEventId: rawPlay?.native_event_id,
                                historySelectable: true,
                                queueContext: item.playable && queueItems.length > 0
                                  ? { kind: 'section' as const, items: queueItems, index: 0, label: formatVnDateShort(dayGroup.date) }
                                  : undefined,
                                onTap: (item.trackId || lib?.id) ? () => c.go('song', String(item.trackId || lib?.id)) : undefined,
                              };
                              return (
                                <div key={item.occurrenceKey} className={'day-replay-row' + (!item.playable ? ' is-unplayable' : '')}>
                                  <span className="day-replay-time num t3">
                                    {item.localTimeLabel}
                                    {reconcileStatus && (
                                      <span
                                        className={`recent-source-badge source-${reconcileStatus}${reconcileBadge === 'P' ? ' badge-P' : ''}`}
                                        data-apple-evidence={appleEvidence}
                                        data-macos={reconcileBadge === 'M' ? macVersion : undefined}
                                        title={reconcileBadge || reconcileStatus}
                                      >
                                        {reconcileBadge || reconcileStatus}
                                      </span>
                                    )}
                                    {item.context === 'sleep' && <ModeMiniIcon mode="sleep" />}
                                    {item.context === 'read' && <ModeMiniIcon mode="read" />}
                                    {item.context === 'work' && <ModeMiniIcon mode="work" />}
                                  </span>
                                  <div className="day-replay-song-slot">
                                    <SongListRow
                                      r={row}
                                      twoLine
                                      forceTwoLineArtist
                                      softFocusArtwork
                                      overrideRight
                                      right={
                                        <div className="song-metrics num playlist-last-played">
                                          <span
                                            style={lastPlayed?.color ? { color: lastPlayed.color } : undefined}
                                            aria-description={lastPlayed ? `Lần nghe cuối: ${lastPlayed.detail || lastPlayed.text}` : 'Chưa có lần nghe'}
                                          >
                                            {lastPlayed?.text ? <LastPlayedText text={lastPlayed.text} /> : '—'}
                                          </span>
                                        </div>
                                      }
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )
      ) : result.summary.totalPlays === 0 ? (
        <div className="day-replay-empty t3">Không có lượt nghe phù hợp trong ngày {formatVnDateShort(date)}.</div>
      ) : (
        <>
          {result.ordered.length > 0 && (() => {
            // Map ordered items by playId so we can render them grouped by F73 sessions while preserving SongListRow
            const orderedByPlayId = new Map<string, { item: DayReplayOccurrence; idx: number }>();
            result.ordered.forEach((item, idx) => orderedByPlayId.set(item.playId, { item, idx }));
            const groups = daySessions.length > 0
              ? daySessions.map((s, sIdx) => ({
                  id: s.id,
                  title: `${s.startTimeLabel}–${s.endTimeLabel}`,
                  nominalSeconds: s.nominalDurationSeconds,
                  spanSeconds: s.spanDurationSeconds,
                  crossesMidnight: s.crossesMidnight,
                  hasOverlap: s.hasOverlap,
                  modes: s.modes,
                  items: s.items
                    .map(it => orderedByPlayId.get(it.playId))
                    .filter((entry): entry is { item: DayReplayOccurrence; idx: number } => !!entry),
                  index: sIdx + 1,
                })).filter(g => g.items.length > 0)
              : [{
                  id: 'all',
                  title: '',
                  nominalSeconds: result.summary.totalDurationSeconds,
                  spanSeconds: 0,
                  crossesMidnight: false,
                  hasOverlap: false,
                  modes: { normal: 0, sleep: 0, read: 0, work: 0, unknown: 0 },
                  items: result.ordered.map((item, idx) => ({ item, idx })),
                  index: 1,
                }];

            const renderOrderedRow = (item: DayReplayOccurrence, idx: number) => {
                const lib = (item.trackId ? trackById.get(item.trackId) : undefined)
                  || trackByArtistTitle.get(`${item.artist.toLocaleLowerCase()}\u001f${item.title.toLocaleLowerCase()}`);
                const img = (item.trackId ? vm?.artwork?.tracks?.[item.trackId] : undefined) || lib?.image;
                const { playable: fromHerePlayable } = buildReplayQueueSlice(result.ordered, idx, { dedupe: true });
                const queueItems: NativeQueueItem[] = fromHerePlayable.map(entry => ({
                  persistentId: entry.persistentId,
                  title: entry.title,
                  artist: entry.artist,
                  album: entry.album,
                  durationSeconds: entry.durationSeconds > 0 ? entry.durationSeconds : undefined,
                }));
                const rawMeta = lib
                  ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, today))
                  : trackMetadata({ duration_s: item.durationSeconds || undefined }, today);
                const lastPlayedAt = lib?.last_played ?? lib?.lastPlayed;
                const lastPlayed = lastPlayedAt
                  ? { text: '▷' + elapsedAgeLabel(lastPlayedAt), detail: fmtWhen(lastPlayedAt), color: lastPlayedColor(lastPlayedAt) }
                  : rawMeta.find((m: any) => m.title === 'Lần nghe cuối');
                const visibleMetadata = rawMeta.filter((m: any) => m.title !== 'Lần nghe cuối');
                const albumArtist = lib?.albumArtist || lib?.album_artist || item.artist;
                const canonicalAlb = canonicalAlbum(albumArtist, lib?.album || item.album || '');
                const rawPlay = rawById.get(String(item.playId));
                const { status: reconcileStatus, badge: reconcileBadge, appleEvidence } = rawPlay
                  ? reconciliationPresentation(rawPlay)
                  : { status: undefined, badge: undefined, appleEvidence: undefined };
                const macVersion = rawPlay ? recentMacVersion(rawPlay) : undefined;
                const row: any = {
                  tid: item.trackId || lib?.id || undefined,
                  title: lib?.title || item.title,
                  artist: lib?.artist || item.artist,
                  album: canonicalAlb,
                  albumDisplay: canonicalAlb,
                  albumDisplayTone: lib?.albumTone || 'gray',
                  originalAlbum: lib?.originalAlbum || lib?.album || item.album,
                  albumArtist,
                  ini: ini(lib?.title || item.title),
                  img,
                  metadata: visibleMetadata,
                  titleTone: !item.playable ? 'outside-library' : (lib?.titleTone || 'gray'),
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
                  applePid: item.persistentId || lib?.applePid || lib?.apple_pid || lib?.persistentId,
                  duration_s: item.durationSeconds || lib?.duration_s || undefined,
                  last_played: lastPlayedAt,
                  outsideLibrary: !item.playable,
                  playRecordId: rawPlay?.id,
                  reconciliationSource: rawPlay?.source,
                  reconciliationReview: MANUAL_RECONCILIATION_ENABLED && rawPlay?.id != null,
                  reconcileStatus,
                  reconcileBadge,
                  appleEvidence,
                  macVersion,
                  nativeDevice: rawPlay?.native_device,
                  nativeEventId: rawPlay?.native_event_id,
                  historySelectable: true,
                  queueContext: item.playable && queueItems.length > 0
                    ? { kind: 'section' as const, items: queueItems, index: 0, label: formatVnDateShort(date) }
                    : undefined,
                  onTap: (item.trackId || lib?.id) ? () => c.go('song', String(item.trackId || lib?.id)) : undefined,
                };
                return (
                  <div key={item.occurrenceKey} className={'day-replay-row' + (!item.playable ? ' is-unplayable' : '')}>
                    <span className="day-replay-time num t3">
                      {item.localTimeLabel}
                      {item.timestampTie && <small title="Cùng thời điểm; trình tự không xác định">≈</small>}
                      {reconcileStatus && (
                        <span
                          className={`recent-source-badge source-${reconcileStatus}${reconcileBadge === 'P' ? ' badge-P' : ''}`}
                          data-apple-evidence={appleEvidence}
                          data-macos={reconcileBadge === 'M' ? macVersion : undefined}
                          title={reconcileBadge || reconcileStatus}
                        >
                          {reconcileBadge || reconcileStatus}
                        </span>
                      )}
                      {item.context === 'sleep' && <ModeMiniIcon mode="sleep" />}
                      {item.context === 'read' && <ModeMiniIcon mode="read" />}
                      {item.context === 'work' && <ModeMiniIcon mode="work" />}
                    </span>
                    <div className="day-replay-song-slot">
                      <SongListRow
                        r={row}
                        twoLine
                        forceTwoLineArtist
                        softFocusArtwork
                        overrideRight
                        right={
                          <div className="song-metrics num playlist-last-played">
                            <span
                              style={lastPlayed?.color ? { color: lastPlayed.color } : undefined}
                              aria-description={lastPlayed ? `Lần nghe cuối: ${lastPlayed.detail || lastPlayed.text}` : 'Chưa có lần nghe'}
                            >
                              {lastPlayed?.text ? <LastPlayedText text={lastPlayed.text} /> : '—'}
                            </span>
                          </div>
                        }
                      />
                    </div>
                  </div>
                );
            };

            return (
              <div className="day-replay-sessions">
                {groups.map(group => {
                  const sessionItems = group.items.map(g => g.item);
                  const playableCount = sessionItems.filter(it => it.playable).length;
                  return (
                    <section key={group.id} className="day-replay-session-block">
                      {group.title && (
                        <div className="day-replay-session-bar">
                          <div className="day-replay-session-bar-left num">
                            <strong>Phiên {group.index} · {group.title}</strong>
                            <span className="t3">
                              {fmtDuration(group.nominalSeconds)} · {vn(sessionItems.length)} lượt
                            </span>
                            <SessionModeIcons modes={group.modes} />
                            {group.crossesMidnight && <span className="insights-flag-badge is-midnight">Qua 00:00</span>}
                            {group.hasOverlap && (
                              <span
                                className="insights-flag-badge is-warn"
                                title="Có 2 lượt nghe giao nhau về thời gian (ví dụ nghe song song trên Mac và iPhone hoặc tua bài)"
                              >
                                Chồng lấn
                              </span>
                            )}
                            {longestSessionId === group.id && <span className="insights-flag-badge is-accent">Dài nhất</span>}
                          </div>
                          {playableCount > 0 && (
                            <button
                              type="button"
                              className="day-replay-session-play"
                              disabled={busy}
                              onClick={() => void startReplay(sessionItems, 0, true, false)}
                            >
                              ▶ Phát
                            </button>
                          )}
                        </div>
                      )}
                      <div className="day-replay-list">
                        {group.items.map(({ item, idx }) => renderOrderedRow(item, idx))}
                      </div>
                    </section>
                  );
                })}
              </div>
            );
          })()}

          {result.unordered.length > 0 && (
            <section className="day-replay-session day-replay-unordered">
              <div className="day-replay-session-head">
                <span className="t3">Không xác định được trình tự</span>
                <span className="t3 num">{vn(result.unordered.length)} lượt</span>
              </div>
              <div className="day-replay-list">
                {result.unordered.map(item => {
                  const lib = (item.trackId ? trackById.get(item.trackId) : undefined)
                    || trackByArtistTitle.get(`${item.artist.toLocaleLowerCase()}\u001f${item.title.toLocaleLowerCase()}`);
                  const img = (item.trackId ? vm?.artwork?.tracks?.[item.trackId] : undefined) || lib?.image;
                  const rawMeta = lib
                    ? (Array.isArray(lib.metadata) && lib.metadata.length ? lib.metadata : trackMetadata(lib, today))
                    : trackMetadata({ duration_s: item.durationSeconds || undefined }, today);
                  const lastPlayedAt = lib?.last_played ?? lib?.lastPlayed;
                  const lastPlayed = lastPlayedAt
                    ? { text: '▷' + elapsedAgeLabel(lastPlayedAt), detail: fmtWhen(lastPlayedAt), color: lastPlayedColor(lastPlayedAt) }
                    : rawMeta.find((m: any) => m.title === 'Lần nghe cuối');
                  const visibleMetadata = rawMeta.filter((m: any) => m.title !== 'Lần nghe cuối');
                  const row: any = {
                    tid: item.trackId || lib?.id || undefined,
                    title: lib?.title || item.title,
                    artist: lib?.artist || item.artist,
                    album: lib?.album || item.album,
                    ini: ini(lib?.title || item.title),
                    img,
                    metadata: visibleMetadata,
                    titleTone: !item.playable ? 'outside-library' : (lib?.titleTone || 'gray'),
                    artistTone: lib?.artistTone || 'gray',
                    albumTone: lib?.albumTone || 'gray',
                    allTimeRank: lib?.allTimeRank,
                    applePid: item.persistentId || lib?.applePid || lib?.apple_pid || lib?.persistentId,
                    duration_s: item.durationSeconds || lib?.duration_s || undefined,
                    last_played: lastPlayedAt,
                    outsideLibrary: !item.playable,
                    onTap: (item.trackId || lib?.id) ? () => c.go('song', String(item.trackId || lib?.id)) : undefined,
                  };
                  return (
                    <div key={item.occurrenceKey} className={'day-replay-row' + (!item.playable ? ' is-unplayable' : '')}>
                      <span className="day-replay-time num t3">—</span>
                      <div className="day-replay-song-slot">
                        <SongListRow
                          r={row}
                          twoLine
                          forceTwoLineArtist
                          softFocusArtwork
                          overrideRight
                          right={
                            <div className="song-metrics num playlist-last-played">
                              <span style={lastPlayed?.color ? { color: lastPlayed.color } : undefined}>
                                {lastPlayed?.text ? <LastPlayedText text={lastPlayed.text} /> : '—'}
                              </span>
                            </div>
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
        </>
      )}
        </>
      )}
    </div>
  );
}

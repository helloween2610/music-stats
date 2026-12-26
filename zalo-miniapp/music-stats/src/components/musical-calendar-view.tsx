import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildMonthGrid,
  daysInCalendarMonth,
  type CalendarDayStat,
  type CalendarMonthGrid,
} from '../../../../shared/musical-calendar';
import { getFresh, getSavedData } from '@/lib/api';
import { vn, vnToday } from '@/lib/fmt';
import { getLocalLibrary } from '@/lib/local-library';
import { formatVnDateShort } from '@/lib/day-replay';
import type { Ctx, VM } from '@/vm';

type ActiveModesState = { normal: boolean; sleep: boolean; read: boolean; work: boolean };

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

function fmtCalDur(seconds: number): string {
  if (!(seconds > 0)) return '0m';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const rh = h % 24;
    return rh > 0 ? `${d}d ${rh}h` : `${d}d`;
  }
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function nextMonthOf(year: number, month: number): { year: number; month: number } {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

/**
 * Relative play-count color tier within a month (5 = peak gold -> 4 sage -> 3 cyan -> 2 gray -> 1 soft red).
 */
function playCountTier(plays: number, maxPlays: number): 1 | 2 | 3 | 4 | 5 {
  if (!(plays > 0) || !(maxPlays > 0)) return 1;
  if (plays >= maxPlays) return 5;
  const ratio = plays / maxPlays;
  if (ratio >= 0.78) return 5;
  if (ratio >= 0.52) return 4;
  if (ratio >= 0.28) return 3;
  if (ratio >= 0.12) return 2;
  return 1;
}

export function MusicalCalendarView({
  vm,
  onOpenDate,
  initialYear,
  initialMonth,
  onCalendarPositionChange,
}: {
  vm: VM;
  c: Ctx;
  onOpenDate: (ymd: string) => void;
  initialYear?: number;
  initialMonth?: number;
  onCalendarPositionChange?: (year: number, month: number) => void;
}) {
  const today = vnToday();
  const todayYear = Number(today.slice(0, 4)) || 2026;
  const todayMonth = Number(today.slice(5, 7)) || 12;

  const [year, setYear] = useState<number>(initialYear ?? todayYear);
  const [month, setMonth] = useState<number>(initialMonth ?? todayMonth);
  const [activeModes, setActiveModes] = useState<ActiveModesState>({
    normal: true,
    sleep: true,
    read: true,
    work: true,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usedCache, setUsedCache] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [days, setDays] = useState<CalendarDayStat[]>([]);
  const swipeOrigin = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    onCalendarPositionChange?.(year, month);
  }, [year, month, onCalendarPositionChange]);

  const isCurrentMonth = year === todayYear && month === todayMonth;
  const followMonth = useMemo(() => {
    if (isCurrentMonth) return null;
    const nxt = nextMonthOf(year, month);
    if (nxt.year > todayYear || (nxt.year === todayYear && nxt.month > todayMonth)) return null;
    return nxt;
  }, [isCurrentMonth, year, month, todayYear, todayMonth]);

  const range = useMemo(() => {
    const from = `${year}-${String(month).padStart(2, '0')}-01`;
    const endYear = followMonth ? followMonth.year : year;
    const endMonth = followMonth ? followMonth.month : month;
    const lastDay = daysInCalendarMonth(endYear, endMonth);
    const end = `${endYear}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return { from, to: end > today ? today : end };
  }, [year, month, followMonth, today]);

  const library = useMemo(() => {
    if (vm?.nowPlayingLibrary?.length) return vm.nowPlayingLibrary;
    if (vm?.playlistLibrary?.length) return vm.playlistLibrary;
    return getLocalLibrary();
  }, [vm?.nowPlayingLibrary, vm?.playlistLibrary]);

  const trackImageById = useMemo(() => {
    const map = new Map<string, string>();
    const vmTracks = vm?.artwork?.tracks;
    if (vmTracks) {
      for (const [k, v] of Object.entries(vmTracks)) {
        if (v) map.set(k, String(v));
      }
    }
    for (const row of library) {
      const id = String(row?.id || row?.tid || row?.track_id || '').trim();
      if (id && row?.image && !map.has(id)) map.set(id, String(row.image));
    }
    return map;
  }, [vm?.artwork?.tracks, library]);

  const selectedModeKeys = useMemo(
    () => (['normal', 'sleep', 'read', 'work'] as const).filter(m => activeModes[m]),
    [activeModes],
  );
  const modeParam = selectedModeKeys.length === 4 ? '' : selectedModeKeys.join(',');

  useEffect(() => {
    if (selectedModeKeys.length === 0) {
      setDays([]);
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUsedCache(false);

    const params = new URLSearchParams({ from: range.from, to: range.to });
    if (modeParam) params.set('mode', modeParam);
    const apiPath = `/insights/calendar?${params.toString()}`;

    const load = async () => {
      try {
        const res = await getFresh(apiPath);
        if (cancelled) return;
        setDays(Array.isArray(res?.days) ? res.days : []);
        setLoading(false);
      } catch {
        const cached = await getSavedData(apiPath).catch(() => null);
        if (cancelled) return;
        if (Array.isArray(cached?.days)) {
          setDays(cached.days);
          setUsedCache(true);
          setLoading(false);
        } else {
          setDays([]);
          setError('Chưa tải được dữ liệu lịch nghe nhạc.');
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [range.from, range.to, modeParam, selectedModeKeys.length, reloadTick]);

  const dayMap = useMemo(() => {
    const map = new Map<string, CalendarDayStat>();
    for (const d of days) if (d?.date) map.set(d.date, d);
    return map;
  }, [days]);

  const monthGrid = useMemo(
    () => buildMonthGrid(year, month, dayMap, today, 'plays'),
    [year, month, dayMap, today],
  );

  const followMonthGrid = useMemo(
    () => (followMonth ? buildMonthGrid(followMonth.year, followMonth.month, dayMap, today, 'plays') : null),
    [followMonth, dayMap, today],
  );

  const stepMonth = (delta: number) => {
    const next = month - 1 + delta;
    const ny = year + Math.floor(next / 12);
    const nm = ((next % 12) + 12) % 12 + 1;
    if (ny > todayYear || (ny === todayYear && nm > todayMonth)) return;
    if (ny < 2024) return;
    setYear(ny);
    setMonth(nm);
  };

  const canNext = year < todayYear || month < todayMonth;
  const canPrev = year > 2024 || month > 1;

  const renderMonthSection = (grid: CalendarMonthGrid, showSubHeader: boolean) => {
    const maxPlays = grid.cells.reduce((acc, c) => (c.inMonth && c.plays > acc ? c.plays : acc), 0);
    return (
      <section key={grid.ym} className="cal-month-card" aria-label={`Lịch tháng ${grid.month}/${grid.year}`}>
        {showSubHeader && (
          <div className="cal-follow-head">
            <strong className="num">T{grid.month}/{grid.year}</strong>
            <span className="cal-follow-summary num">
              <b>{vn(grid.totalPlays)}x</b>
              <span className="t3">
                · {fmtCalDur(grid.totalDurationSeconds)} · {vn(grid.activeDays)}/{grid.daysInMonth} ngày
              </span>
            </span>
          </div>
        )}
        <div className="cal-dow-row">
          {WEEKDAYS.map(w => (
            <span key={w} className="cal-dow t3">{w}</span>
          ))}
        </div>
        <div className="cal-month-grid">
          {grid.cells.map((cell, idx) => {
            if (!cell.inMonth) {
              return <div key={`pad-${grid.ym}-${idx}`} className="cal-day-cell is-pad" aria-hidden="true" />;
            }
            const art = cell.topTrackId ? trackImageById.get(cell.topTrackId) : undefined;
            const isToday = cell.date === today;
            const isFuture = cell.state === 'future';
            const tier = cell.plays > 0 ? playCountTier(cell.plays, maxPlays) : null;
            const valueLabel =
              cell.plays > 0
                ? `${cell.plays}x`
                : cell.state === 'no-data'
                  ? '·'
                  : '';

            return (
              <button
                key={cell.date}
                type="button"
                disabled={isFuture}
                className={
                  `cal-day-cell state-${cell.state} lv-${cell.level}` +
                  (isToday ? ' is-today' : '') +
                  (art ? ' has-art' : '')
                }
                aria-label={
                  isFuture
                    ? `${formatVnDateShort(cell.date)}: chưa tới`
                    : `${formatVnDateShort(cell.date)}: ${cell.plays} lượt, ${cell.minutes} phút`
                }
                onClick={() => !isFuture && onOpenDate(cell.date)}
              >
                {art && <img className="cal-day-art" src={art} alt="" loading="lazy" />}
                <span className="cal-day-num num">{cell.day}</span>
                {valueLabel && (
                  <span className={`cal-day-val num${tier ? ` tier-${tier}` : ''}`}>
                    {valueLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="insights-embedded cal-view">
      {/* Top controls: identical toolbar layout to Phiên nghe */}
      <div className="day-replay-toolbar">
        <div className="day-replay-date-nav">
          <button
            type="button"
            className="day-replay-nav-btn"
            aria-label="Tháng trước"
            disabled={!canPrev}
            onClick={() => stepMonth(-1)}
          >
            ‹
          </button>
          <label className="day-replay-date-wrap">
            <svg className="day-replay-date-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="2" />
              <path d="M16 3v4M8 3v4M3 10h18" />
            </svg>
            <span className="day-replay-date-text num">T{month}/{year}</span>
            <input
              type="date"
              className="day-replay-date-input num"
              value={`${year}-${String(month).padStart(2, '0')}-01`}
              max={today}
              aria-label="Chọn tháng trên lịch"
              onChange={e => {
                if (!e.target.value) return;
                const [yStr, mStr] = e.target.value.split('-');
                const ny = Number(yStr);
                const nm = Number(mStr);
                if (ny >= 2024 && nm >= 1 && nm <= 12) {
                  setYear(ny);
                  setMonth(nm);
                }
              }}
            />
          </label>
          <button
            type="button"
            className="day-replay-nav-btn"
            aria-label="Tháng sau"
            disabled={!canNext}
            onClick={() => stepMonth(1)}
          >
            ›
          </button>
        </div>

        <div className="cal-summary-inline num">
          <strong>{vn(monthGrid.totalPlays)}x</strong>
          <span className="t3">
            · {fmtCalDur(monthGrid.totalDurationSeconds)} · {vn(monthGrid.activeDays)}/{monthGrid.daysInMonth} ngày
          </span>
          {usedCache && <span className="insights-cache-pill">Bản lưu</span>}
        </div>

        <div className="day-replay-filters" role="group" aria-label="Lọc chế độ nghe">
          <button type="button" className="is-icon" data-mode="normal" aria-label="Gồm lượt nghe thường" title="Gồm lượt nghe thường" aria-pressed={activeModes.normal} onClick={() => setActiveModes(m => ({ ...m, normal: !m.normal }))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14v-2a8 8 0 0 1 16 0v2" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/><rect x="3" y="13" width="4" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.7"/><rect x="17" y="13" width="4" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.7"/></svg>
          </button>
          <button type="button" className="is-icon" data-mode="work" aria-label="Gồm lượt nghe làm việc (Work)" title="Gồm lượt nghe làm việc (Work)" aria-pressed={activeModes.work} onClick={() => setActiveModes(m => ({ ...m, work: !m.work }))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" strokeWidth="1.7"/></svg>
          </button>
          <button type="button" className="is-icon" data-mode="read" aria-label="Gồm lượt nghe đọc" title="Gồm lượt nghe đọc" aria-pressed={activeModes.read} onClick={() => setActiveModes(m => ({ ...m, read: !m.read }))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>
          </button>
          <button type="button" className="is-icon" data-mode="sleep" aria-label="Gồm lượt nghe ngủ" title="Gồm lượt nghe ngủ" aria-pressed={activeModes.sleep} onClick={() => setActiveModes(m => ({ ...m, sleep: !m.sleep }))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>
          </button>
        </div>
      </div>

      {/* Summary */}
      <div className="cal-summary-row">
        <div className="cal-summary-nums num">
          <strong>{vn(monthGrid.totalPlays)}x</strong>
          <span className="t3">
            · {fmtCalDur(monthGrid.totalDurationSeconds)} · {vn(monthGrid.activeDays)}/{monthGrid.daysInMonth} ngày
          </span>
          {usedCache && <span className="insights-cache-pill">Bản lưu</span>}
        </div>
      </div>

      {loading ? (
        <div className="insights-state-box t3">
          Đang tải lịch tháng {month}/{year}…
        </div>
      ) : error ? (
        <div className="insights-state-box is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="insights-retry-btn" onClick={() => setReloadTick(t => t + 1)}>
            Thử lại
          </button>
        </div>
      ) : (
        <div
          className="cal-months-stack"
          onTouchStart={e => {
            const t = e.touches[0];
            if (t) swipeOrigin.current = { x: t.clientX, y: t.clientY };
          }}
          onTouchEnd={e => {
            const start = swipeOrigin.current;
            swipeOrigin.current = null;
            const t = e.changedTouches[0];
            if (!start || !t) return;
            const dx = t.clientX - start.x;
            const dy = t.clientY - start.y;
            if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
              if (dx < 0 && canNext) stepMonth(1);
              else if (dx > 0 && canPrev) stepMonth(-1);
            }
          }}
        >
          {renderMonthSection(monthGrid, false)}
          {followMonthGrid && renderMonthSection(followMonthGrid, true)}
        </div>
      )}
    </div>
  );
}

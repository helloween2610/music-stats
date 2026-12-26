import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildListeningSessions,
  type ListeningMode,
  type ListeningSession,
  type SessionRawPlay,
} from '../../../../shared/listening-sessions';
import { IOS_APP, MAC_APP } from '@/config';
import { getFresh, getSavedData } from '@/lib/api';
import { ini, vn, vnToday } from '@/lib/fmt';
import { playSectionFromHereInNativeApp, type NativeQueueItem } from '@/lib/ios-bridge';
import { getLocalLibrary } from '@/lib/local-library';
import { formatVnDateShort, shiftDateYmd } from '@/lib/day-replay';
import type { Ctx, VM } from '@/vm';

type RangePreset = '7d' | '30d' | '90d' | 'month' | 'custom';

const MODE_META: Record<ListeningMode, { label: string; short: string; cls: string }> = {
  normal: { label: 'Thường', short: 'Thường', cls: 'is-normal' },
  sleep: { label: 'Nghe ngủ', short: 'Ngủ', cls: 'is-sleep' },
  read: { label: 'Đọc sách', short: 'Đọc', cls: 'is-read' },
  work: { label: 'Làm việc', short: 'Work', cls: 'is-work' },
  unknown: { label: 'Chưa rõ', short: 'Chưa rõ', cls: 'is-unknown' },
};

const MODE_ORDER: ListeningMode[] = ['normal', 'work', 'read', 'sleep', 'unknown'];

export function fmtSessionDurCompact(seconds: number): string {
  if (!(seconds > 0)) return '0m';
  const totalMins = Math.round(seconds / 60);
  if (totalMins < 1) return `${Math.max(1, Math.round(seconds))}s`;
  if (totalMins < 60) return `${totalMins}m`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function fmtGap(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins < 1) return `${seconds}s`;
  return `${mins}p`;
}

function monthRange(ym: string, today: string): { from: string; to: string } {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr) || Number(today.slice(0, 4));
  const m = Number(mStr) || Number(today.slice(5, 7));
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const from = `${y}-${String(m).padStart(2, '0')}-01`;
  const end = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { from, to: end > today ? today : end };
}

function formatDayHeading(ymd: string, today: string): string {
  if (ymd === today) return `Hôm nay · ${formatVnDateShort(ymd)}`;
  if (ymd === shiftDateYmd(today, -1)) return `Hôm qua · ${formatVnDateShort(ymd)}`;
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return formatVnDateShort(ymd);
  const dows = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const dow = dows[new Date(ms).getUTCDay()];
  return `${dow} · ${formatVnDateShort(ymd)}`;
}

export function ListeningSessionsView({
  vm,
  c,
  embedded = false,
  onOpenDate,
}: {
  vm: VM;
  c: Ctx;
  embedded?: boolean;
  onOpenDate?: (ymd: string) => void;
}) {
  const today = vnToday();
  const [preset, setPreset] = useState<RangePreset>('7d');
  const [selectedMonth, setSelectedMonth] = useState<string>(today.slice(0, 7));
  const [customFrom, setCustomFrom] = useState<string>(shiftDateYmd(today, -13));
  const [customTo, setCustomTo] = useState<string>(today);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showUnassigned, setShowUnassigned] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usedCache, setUsedCache] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [rawPlays, setRawPlays] = useState<SessionRawPlay[]>([]);
  const [replayBusyId, setReplayBusyId] = useState<string | null>(null);

  const sessionRefs = useRef<Record<string, HTMLElement | null>>({});

  const range = useMemo(() => {
    if (preset === '7d') return { from: shiftDateYmd(today, -6), to: today };
    if (preset === '30d') return { from: shiftDateYmd(today, -29), to: today };
    if (preset === '90d') return { from: shiftDateYmd(today, -89), to: today };
    if (preset === 'month') return monthRange(selectedMonth, today);
    const a = customFrom <= customTo ? customFrom : customTo;
    const b = customFrom <= customTo ? customTo : customFrom;
    return { from: a || shiftDateYmd(today, -6), to: b > today ? today : (b || today) };
  }, [preset, today, selectedMonth, customFrom, customTo]);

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

    const apiPath = `/insights/sessions?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;

    const normalizeRows = (rows: any[]): SessionRawPlay[] =>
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
          id: row?.id ?? `${row?.play_date || range.from}:${idx}`,
          trackId: tid || (lib?.id ? String(lib.id) : null),
          title: rawTitle || String(lib?.title || 'Chưa rõ tên bài'),
          artist: rawArtist || String(lib?.artist || 'Chưa rõ nghệ sĩ'),
          album: row?.track_album || row?.album || lib?.album || undefined,
          persistentId: pid || undefined,
          durationSeconds: Number(row?.duration_s ?? lib?.duration_s ?? lib?.duration) || 0,
          playedAt: row?.played_at != null ? Number(row.played_at) : null,
          completedAt: row?.completed_at != null ? Number(row.completed_at) : null,
          playDate: row?.play_date ? String(row.play_date) : null,
          hour: row?.hour != null ? Number(row.hour) : null,
          minute: row?.minute != null ? Number(row.minute) : null,
          source: String(row?.source || 'unknown'),
          context: row?.listening_context ?? row?.context ?? 'unknown',
          device: row?.native_device ? String(row.native_device) : undefined,
        };
      });

    const load = async () => {
      try {
        const res = await getFresh(apiPath);
        if (cancelled) return;
        const rows = Array.isArray(res?.rows) ? res.rows : [];
        setRawPlays(normalizeRows(rows));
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
          setError('Chưa tải được dữ liệu phiên nghe. Kiểm tra kết nối rồi thử lại.');
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [range.from, range.to, reloadTick, trackById, trackByArtistTitle]);

  const result = useMemo(
    () => buildListeningSessions(rawPlays, range, { includeOverlappingRange: false }),
    [rawPlays, range],
  );

  const dayGroups = useMemo(() => {
    const map = new Map<string, ListeningSession[]>();
    const desc = [...result.sessions].sort((a, b) => b.startSeconds - a.startSeconds);
    for (const s of desc) {
      const list = map.get(s.startDate) || [];
      list.push(s);
      map.set(s.startDate, list);
    }
    return [...map.entries()].map(([date, sessions]) => ({
      date,
      sessions,
      totalPlays: sessions.reduce((acc, s) => acc + s.playCount, 0),
      totalNominalSeconds: sessions.reduce((acc, s) => acc + s.nominalDurationSeconds, 0),
    }));
  }, [result.sessions]);

  const focusLongestSession = useCallback(() => {
    const id = result.summary.longestSessionId;
    if (!id) return;
    setExpandedId(id);
    window.requestAnimationFrame(() => {
      const el = sessionRefs.current[id];
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }, [result.summary.longestSessionId]);

  const replaySession = useCallback(
    async (session: ListeningSession) => {
      if (replayBusyId) return;
      if (!IOS_APP && !MAC_APP) {
        c.ptoast('Phát lại phiên nghe chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
        return;
      }
      const playableItems: NativeQueueItem[] = [];
      let skipped = 0;
      for (const item of session.items) {
        if (!item.playable || !item.persistentId) {
          skipped += 1;
          continue;
        }
        playableItems.push({
          persistentId: item.persistentId,
          title: item.title,
          artist: item.artist,
          album: item.album,
        });
      }
      if (!playableItems.length) {
        c.ptoast('Phiên này không có bài khả dụng trong thư viện thiết bị để phát lại.');
        return;
      }
      setReplayBusyId(session.id);
      try {
        const ok = await playSectionFromHereInNativeApp(playableItems, 0, 'play');
        if (ok) {
          const base = `Đang phát lại phiên ${session.startTimeLabel}–${session.endTimeLabel} (${playableItems.length} lượt)`;
          c.ptoast(skipped > 0 ? `${base} · bỏ qua ${skipped} lượt ngoài thư viện` : base);
        } else {
          c.ptoast('Chưa gửi được hàng chờ phát lại sang trình phát.');
        }
      } catch {
        c.ptoast('Chưa phát lại được phiên nghe này.');
      } finally {
        setReplayBusyId(null);
      }
    },
    [replayBusyId, c],
  );

  const monthChoices = useMemo(() => {
    const out: string[] = [];
    let y = Number(today.slice(0, 4));
    let m = Number(today.slice(5, 7));
    for (let i = 0; i < 36; i++) {
      const ym = `${y}-${String(m).padStart(2, '0')}`;
      if (ym < '2024-04') break;
      out.push(ym);
      m -= 1;
      if (m < 1) {
        m = 12;
        y -= 1;
      }
    }
    return out;
  }, [today]);

  const handleOpenDate = (ymd: string) => {
    if (onOpenDate) onOpenDate(ymd);
    else c.go('dayReplay', ymd);
  };

  return (
    <div className={embedded ? 'insights-embedded' : 'insights-screen'}>
      {!embedded && (
        <div className="insights-head">
          <div>
            <h2 className="insights-title">Insights</h2>
            <p className="insights-subtitle t3">Thói quen › Phiên nghe · Gộp bài liên tiếp nghỉ ≤ 30 phút</p>
          </div>
          {usedCache && (
            <span className="insights-cache-pill" role="status">
              Đang xem bản lưu
            </span>
          )}
        </div>
      )}

      <div className="insights-range-bar" role="group" aria-label="Chọn khoảng thời gian">
        {(
          [
            ['7d', '7 ngày'],
            ['30d', '30 ngày'],
            ['90d', '90 ngày'],
            ['month', 'Tháng'],
            ['custom', 'Tùy chọn'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={'insights-pill' + (preset === key ? ' is-active' : '')}
            aria-pressed={preset === key}
            onClick={() => setPreset(key)}
          >
            {label}
          </button>
        ))}
        {embedded && usedCache && (
          <span className="insights-cache-pill" role="status">
            Bản lưu
          </span>
        )}
      </div>

      {preset === 'month' && (
        <div className="insights-range-extra">
          <label className="insights-field">
            <span className="t3">Tháng</span>
            <select
              value={selectedMonth}
              aria-label="Chọn tháng"
              onChange={e => setSelectedMonth(e.target.value)}
            >
              {monthChoices.map(ym => (
                <option key={ym} value={ym}>
                  Tháng {Number(ym.slice(5, 7))}/{ym.slice(0, 4)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {preset === 'custom' && (
        <div className="insights-range-extra">
          <label className="insights-field">
            <span className="t3">Từ ngày</span>
            <input
              type="date"
              value={customFrom}
              min="2024-04-01"
              max={today}
              onChange={e => e.target.value && setCustomFrom(e.target.value)}
            />
          </label>
          <label className="insights-field">
            <span className="t3">Đến ngày</span>
            <input
              type="date"
              value={customTo}
              min="2024-04-01"
              max={today}
              onChange={e => e.target.value && setCustomTo(e.target.value)}
            />
          </label>
        </div>
      )}

      <div className="insights-kpi-grid" aria-label="Tóm tắt phiên nghe">
        <div className="insights-kpi-card">
          <span className="insights-kpi-label t3">Số phiên</span>
          <strong className="insights-kpi-value num">{vn(result.summary.sessionCount)}</strong>
          <span className="insights-kpi-sub t3 num">{vn(result.summary.assignedPlays)} lượt</span>
        </div>
        <div className="insights-kpi-card">
          <span className="insights-kpi-label t3">Trung vị</span>
          <strong className="insights-kpi-value num">{fmtSessionDurCompact(result.summary.medianNominalSeconds)}</strong>
          <span className="insights-kpi-sub t3 num">kéo dài {fmtSessionDurCompact(result.summary.medianSpanSeconds)}</span>
        </div>
        <div className="insights-kpi-card">
          <span className="insights-kpi-label t3">Trung bình</span>
          <strong className="insights-kpi-value num">{fmtSessionDurCompact(result.summary.avgNominalSeconds)}</strong>
          <span className="insights-kpi-sub t3 num">tổng {fmtSessionDurCompact(result.summary.totalNominalDurationSeconds)}</span>
        </div>
        <button
          type="button"
          className={'insights-kpi-card is-interactive' + (result.summary.longestSessionId ? '' : ' is-disabled')}
          disabled={!result.summary.longestSessionId}
          onClick={focusLongestSession}
        >
          <span className="insights-kpi-label t3">Phiên dài nhất</span>
          <strong className="insights-kpi-value num">{fmtSessionDurCompact(result.summary.longestNominalSeconds)}</strong>
          <span className="insights-kpi-sub t3 num">
            {result.summary.longestSessionId ? 'Chạm để mở →' : '—'}
          </span>
        </button>
      </div>

      {loading ? (
        <div className="insights-state-box t3">
          Đang gom phiên nghe từ {formatVnDateShort(range.from)} đến {formatVnDateShort(range.to)}…
        </div>
      ) : error ? (
        <div className="insights-state-box is-error" role="alert">
          <p>{error}</p>
          <button
            type="button"
            className="insights-retry-btn"
            onClick={() => setReloadTick(t => t + 1)}
          >
            Thử lại
          </button>
        </div>
      ) : dayGroups.length === 0 && result.unassigned.length === 0 ? (
        <div className="insights-state-box t3">
          Chưa có lượt nghe nào trong khoảng {formatVnDateShort(range.from)} – {formatVnDateShort(range.to)}.
        </div>
      ) : (
        <>
          <div className="insights-day-list">
            {dayGroups.map(group => (
              <section key={group.date} className="insights-day-group">
                <header className="insights-day-header">
                  <strong>{formatDayHeading(group.date, today)}</strong>
                  <span className="t3 num">
                    {vn(group.sessions.length)} phiên · {vn(group.totalPlays)} lượt · {fmtSessionDurCompact(group.totalNominalSeconds)}
                  </span>
                </header>

                <div className="insights-session-stack">
                  {group.sessions.map(session => {
                    const isOpen = expandedId === session.id;
                    const isLongest = result.summary.longestSessionId === session.id && result.summary.sessionCount > 1;
                    const showSpan = Math.abs(session.spanDurationSeconds - session.nominalDurationSeconds) >= 300;
                    const activeModes = MODE_ORDER.filter(m => session.modes[m] > 0);
                    return (
                      <article
                        key={session.id}
                        ref={el => {
                          sessionRefs.current[session.id] = el;
                        }}
                        className={'insights-session-card' + (isOpen ? ' is-open' : '') + (isLongest ? ' is-longest' : '')}
                      >
                        <button
                          type="button"
                          className="insights-session-trigger"
                          aria-expanded={isOpen}
                          onClick={() => setExpandedId(prev => (prev === session.id ? null : session.id))}
                        >
                          <div className="insights-session-top">
                            <div className="insights-session-time num">
                              <strong>
                                {session.startTimeLabel}–{session.endTimeLabel}
                              </strong>
                              {session.crossesMidnight && (
                                <span className="insights-flag-badge is-midnight">Qua 00:00</span>
                              )}
                              {session.continuedFromPreviousDay && (
                                <span className="insights-flag-badge">Tiếp từ hôm trước</span>
                              )}
                              {session.hasOverlap && (
                                <span className="insights-flag-badge is-warn">Chồng lấn</span>
                              )}
                              {isLongest && (
                                <span className="insights-flag-badge is-accent">Dài nhất</span>
                              )}
                            </div>
                            <span className="insights-session-chevron" aria-hidden="true">
                              {isOpen ? '▴' : '▾'}
                            </span>
                          </div>

                          <div className="insights-session-metrics num">
                            <span>{fmtSessionDurCompact(session.nominalDurationSeconds)} nghe</span>
                            {showSpan && (
                              <span className="t3">· kéo dài {fmtSessionDurCompact(session.spanDurationSeconds)}</span>
                            )}
                            <span className="t3">
                              · {vn(session.playCount)} lượt ({vn(session.distinctTracks)} bài
                              {session.repeatCount > 0 ? `, +${vn(session.repeatCount)} lặp` : ''})
                            </span>
                          </div>

                          <div className="insights-session-meta">
                            {activeModes.map(mode => (
                              <span key={mode} className={`insights-mode-chip ${MODE_META[mode].cls}`}>
                                {MODE_META[mode].short} {session.modes[mode]}
                              </span>
                            ))}
                            {session.topArtists.length > 0 && (
                              <span className="insights-session-artists t3">
                                {session.topArtists.join(' · ')}
                              </span>
                            )}
                          </div>
                        </button>

                        {isOpen && (
                          <div className="insights-session-body">
                            <div className="insights-session-actions">
                              <button
                                type="button"
                                className="insights-action-btn is-primary"
                                disabled={replayBusyId === session.id}
                                onClick={() => void replaySession(session)}
                              >
                                ▶ {replayBusyId === session.id ? 'Đang phát…' : `Phát lại (${vn(session.playCount)})`}
                              </button>
                              <button
                                type="button"
                                className="insights-action-btn"
                                onClick={() => handleOpenDate(session.startDate)}
                              >
                                Mở ngày {formatVnDateShort(session.startDate)}
                              </button>
                            </div>

                            <ol className="insights-timeline">
                              {session.items.map((item, idx) => {
                                const img = item.trackId ? vm?.artwork?.tracks?.[item.trackId] : undefined;
                                const showGap =
                                  idx > 0 &&
                                  !item.overlapsPrevious &&
                                  item.gapFromPreviousSeconds != null &&
                                  item.gapFromPreviousSeconds >= 120;
                                return (
                                  <li key={item.occurrenceKey} className="insights-timeline-entry">
                                    {showGap && (
                                      <div className="insights-timeline-gap t3 num">
                                        <span>nghỉ {fmtGap(item.gapFromPreviousSeconds!)}</span>
                                      </div>
                                    )}
                                    <div
                                      className={
                                        'insights-timeline-row' +
                                        (!item.playable ? ' is-unplayable' : '') +
                                        (item.overlapsPrevious ? ' is-overlap' : '')
                                      }
                                    >
                                      <span className="insights-timeline-time num t3">
                                        {item.localTimeLabel}
                                        {item.startEstimated && <small title="Ước tính giờ bắt đầu">~</small>}
                                      </span>

                                      <div className="insights-timeline-art" aria-hidden="true">
                                        {img ? <img src={img} alt="" loading="lazy" /> : <span>{ini(item.title)}</span>}
                                      </div>

                                      <button
                                        type="button"
                                        className="insights-timeline-info"
                                        disabled={!item.trackId}
                                        onClick={() => item.trackId && c.go('song', item.trackId)}
                                      >
                                        <span className="insights-timeline-title">{item.title}</span>
                                        <span className="insights-timeline-artist t3">
                                          {item.artist}
                                          {item.hasValidDuration ? ` · ${fmtSessionDurCompact(item.durationSeconds)}` : ' · thiếu thời lượng'}
                                        </span>
                                      </button>

                                      <div className="insights-timeline-tags">
                                        {item.overlapsPrevious && (
                                          <span className="insights-flag-badge is-warn">Chồng lấn</span>
                                        )}
                                        {item.mode !== 'normal' && (
                                          <span className={`insights-mode-chip ${MODE_META[item.mode].cls}`}>
                                            {MODE_META[item.mode].short}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </li>
                                );
                              })}
                            </ol>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>

          {result.unassigned.length > 0 && (
            <section className="insights-unassigned">
              <button
                type="button"
                className="insights-unassigned-toggle"
                aria-expanded={showUnassigned}
                onClick={() => setShowUnassigned(v => !v)}
              >
                <span>Chưa xác định phiên (thiếu mốc giờ)</span>
                <span className="t3 num">
                  {vn(result.unassigned.length)} lượt {showUnassigned ? '▴' : '▾'}
                </span>
              </button>
              {showUnassigned && (
                <ul className="insights-unassigned-list">
                  {result.unassigned.map(u => (
                    <li key={u.occurrenceKey} className="insights-unassigned-row">
                      <span className="t3 num">{formatVnDateShort(u.playDate)}</span>
                      <button
                        type="button"
                        className="insights-timeline-info"
                        disabled={!u.trackId}
                        onClick={() => u.trackId && c.go('song', u.trackId)}
                      >
                        <span className="insights-timeline-title">{u.title}</span>
                        <span className="insights-timeline-artist t3">{u.artist}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import {
  ALL_LISTENING_MODES,
  buildListeningModes,
  type ModeRawPlay,
} from '../../../../shared/listening-modes';
import type { ListeningMode } from '../../../../shared/listening-sessions';
import { getFresh, getSavedData } from '@/lib/api';
import { ini, vn, vnToday } from '@/lib/fmt';
import { getLocalLibrary } from '@/lib/local-library';
import { formatVnDateShort, shiftDateYmd } from '@/lib/day-replay';
import type { Ctx, VM } from '@/vm';

function fmtModeDur(seconds: number): string {
  if (!(seconds > 0)) return '0m';
  const totalHours = Math.round(seconds / 3600);
  if (seconds < 3600) {
    const mins = Math.max(1, Math.round(seconds / 60));
    return `${mins}m`;
  }
  const totalDays = Math.floor(totalHours / 24);
  if (totalDays >= 30) {
    const mo = Math.floor(totalDays / 30);
    const remDays = totalDays % 30;
    return remDays > 0 ? `${mo}mo ${remDays}d` : `${mo}mo`;
  }
  if (totalDays >= 1) {
    const remHours = totalHours % 24;
    return remHours > 0 ? `${totalDays}d ${remHours}h` : `${totalDays}d`;
  }
  return `${totalHours}h`;
}

type RangePreset = 'all' | '7d' | '15d' | '30d' | 'month';
type BehaviorTab = 'readOnly' | 'multiMode' | 'backgroundToIntentional';
type TopTab = 'tracks' | 'artists';

export const MODE_INFO: Record<ListeningMode, { label: string; short: string; cls: string; color: string }> = {
  normal: { label: 'Thường', short: 'Thường', cls: 'is-normal', color: '#7cd4b0' },
  work: { label: 'Làm việc', short: 'Work', cls: 'is-work', color: '#a8c698' },
  read: { label: 'Đọc sách', short: 'Đọc', cls: 'is-read', color: '#89c4d6' },
  sleep: { label: 'Nghe ngủ', short: 'Ngủ', cls: 'is-sleep', color: '#98a5f5' },
  unknown: { label: 'Chưa rõ', short: 'Chưa rõ', cls: 'is-unknown', color: '#8f98a8' },
};

export function ListeningModeIcon({ mode, size = 14 }: { mode: ListeningMode; size?: number }) {
  const color = MODE_INFO[mode].color;
  if (mode === 'sleep') {
    return (
      <svg className="mode-inline-icon" viewBox="0 0 24 24" width={size} height={size} style={{ color }} aria-hidden="true">
        <path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
      </svg>
    );
  }
  if (mode === 'read') {
    return (
      <svg className="mode-inline-icon" viewBox="0 0 24 24" width={size} height={size} style={{ color }} aria-hidden="true">
        <path d="M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
      </svg>
    );
  }
  if (mode === 'work') {
    return (
      <svg className="mode-inline-icon" viewBox="0 0 24 24" width={size} height={size} style={{ color }} aria-hidden="true">
        <rect x="3" y="7" width="18" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.9" />
        <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" strokeWidth="1.9" />
      </svg>
    );
  }
  if (mode === 'normal') {
    return (
      <svg className="mode-inline-icon" viewBox="0 0 24 24" width={size} height={size} style={{ color }} aria-hidden="true">
        <path d="M4 14v-2a8 8 0 0 1 16 0v2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        <rect x="3" y="13" width="4" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.9" />
        <rect x="17" y="13" width="4" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.9" />
      </svg>
    );
  }
  return (
    <svg className="mode-inline-icon" viewBox="0 0 24 24" width={size} height={size} style={{ color }} aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.9" />
      <path d="M9.5 9.2a2.7 2.7 0 0 1 5.1.9c0 1.7-2.6 2.1-2.6 3.7M12 17.2h.01" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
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

function mondayOfWeek(ymd: string): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return ymd;
  const day = new Date(ms).getUTCDay();
  const offset = day === 0 ? 6 : day - 1;
  return shiftDateYmd(ymd, -offset);
}

export function ListeningModesView({
  vm,
  c,
}: {
  vm: VM;
  c: Ctx;
}) {
  const today = vnToday();
  const [preset, setPreset] = useState<RangePreset>('30d');
  const [selectedMonth, setSelectedMonth] = useState<string>(today.slice(0, 7));
  const [customFrom, setCustomFrom] = useState<string>(shiftDateYmd(today, -29));
  const [customTo, setCustomTo] = useState<string>(today);

  const [selectedMode, setSelectedMode] = useState<ListeningMode | null>(null);
  const [topTab, setTopTab] = useState<TopTab>('tracks');
  const [behaviorTab, setBehaviorTab] = useState<BehaviorTab>('multiMode');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usedCache, setUsedCache] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [rawPlays, setRawPlays] = useState<ModeRawPlay[]>([]);

  const range = useMemo(() => {
    if (preset === 'all') return { from: '2024-04-01', to: today };
    if (preset === '7d') return { from: shiftDateYmd(today, -6), to: today };
    if (preset === '15d') return { from: shiftDateYmd(today, -14), to: today };
    if (preset === '30d') return { from: shiftDateYmd(today, -29), to: today };
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }, [preset, today]);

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

    const normalizeRows = (rows: any[]): ModeRawPlay[] =>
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
          context:
            row?.listening_context === 'sleep' || row?.listening_context === 'read' || row?.listening_context === 'work'
              ? row.listening_context
              : 'normal',
          device: row?.native_device ? String(row.native_device) : undefined,
          hasIntent: row?.has_intent === true || row?.start_reason === 'selected_play',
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
          setError('Chưa tải được dữ liệu chế độ nghe. Kiểm tra kết nối rồi thử lại.');
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [range.from, range.to, reloadTick, trackById, trackByArtistTitle]);

  const result = useMemo(() => buildListeningModes(rawPlays, range), [rawPlays, range]);

  const activeMode: ListeningMode = useMemo(() => {
    if (selectedMode) return selectedMode;
    const firstNonZero = result.buckets.find(b => b.playCount > 0);
    return firstNonZero?.mode ?? 'normal';
  }, [selectedMode, result.buckets]);

  const activeBucket = useMemo(
    () => result.buckets.find(b => b.mode === activeMode) || result.buckets[0],
    [result.buckets, activeMode],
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

  const behaviorItems = result.behaviors[behaviorTab];

  return (
    <div className="insights-embedded modes-view">
      <div className="bpd-pills is-single-row" role="tablist" aria-label="Chọn khoảng thời gian chế độ nghe">
        {(
          [
            ['all', 'All'],
            ['7d', '7d'],
            ['15d', '15d'],
            ['30d', '30d'],
            ['month', 'Tháng này'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            className={preset === key ? 'on' : ''}
            aria-selected={preset === key}
            onClick={() => setPreset(key)}
          >
            {label}
          </button>
        ))}
        {usedCache && (
          <span className="insights-cache-pill" role="status">
            Bản lưu
          </span>
        )}
      </div>

      {loading ? (
        <div className="insights-state-box t3">
          Đang tổng hợp chế độ nghe ({preset === 'all' ? 'All time' : `${formatVnDateShort(range.from)} – ${formatVnDateShort(range.to)}`})…
        </div>
      ) : error ? (
        <div className="insights-state-box is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="insights-retry-btn" onClick={() => setReloadTick(t => t + 1)}>
            Thử lại
          </button>
        </div>
      ) : result.totalPlays === 0 ? (
        <div className="insights-state-box t3">
          Chưa có lượt nghe nào trong khoảng {formatVnDateShort(range.from)} – {formatVnDateShort(range.to)}.
        </div>
      ) : (
        <>
          {/* 5-mode stacked proportion bar */}
          <section className="modes-card">
            <div className="modes-card-head">
              <strong>Phân bổ theo chế độ</strong>
              <span className="t3 num">
                {vn(result.totalPlays)} lượt · {fmtModeDur(result.totalNominalDurationSeconds)} · {vn(result.totalSessions)} phiên
              </span>
            </div>

            <div className="modes-stacked-bar" role="img" aria-label="Tỷ trọng 5 chế độ nghe">
              {result.buckets
                .filter(b => b.playCount > 0)
                .map(b => (
                  <button
                    key={b.mode}
                    type="button"
                    className={'modes-bar-seg' + (activeMode === b.mode ? ' is-active' : '')}
                    style={{
                      width: `${Math.max(2, b.sharePct)}%`,
                      backgroundColor: MODE_INFO[b.mode].color,
                    }}
                    title={`${MODE_INFO[b.mode].label}: ${vn(b.playCount)} lượt (${b.sharePct}%)`}
                    onClick={() => setSelectedMode(b.mode)}
                  />
                ))}
            </div>

            <div className="modes-table-wrap">
              <table className="modes-table">
                <thead>
                  <tr>
                    <th>Chế độ</th>
                    <th className="num">Lượt</th>
                    <th className="num">Thời lượng</th>
                    <th className="num">Tỷ trọng</th>
                    <th className="num">Ngày</th>
                    <th className="num">Phiên*</th>
                  </tr>
                </thead>
                <tbody>
                  {result.buckets
                    .filter(b => b.mode !== 'unknown' || b.playCount > 0)
                    .map(b => {
                    const info = MODE_INFO[b.mode];
                    const isActive = activeMode === b.mode;
                    return (
                      <tr
                        key={b.mode}
                        className={(isActive ? 'is-active' : '') + (b.playCount === 0 ? ' is-zero' : '')}
                        onClick={() => setSelectedMode(b.mode)}
                      >
                        <td>
                          <span className="modes-name-cell">
                            <ListeningModeIcon mode={b.mode} size={14} />
                            <span>{info.label}</span>
                          </span>
                        </td>
                        <td className="num"><strong>{vn(b.playCount)}</strong></td>
                        <td className="num">{fmtModeDur(b.nominalDurationSeconds)}</td>
                        <td className="num">{b.sharePct.toFixed(1)}%</td>
                        <td className="num">{vn(b.activeDays)}</td>
                        <td className="num">{vn(b.sessionCount)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="modes-footnote t3">
              * Một phiên có thể gồm nhiều chế độ nên cột Phiên không cộng ngang (tổng phiên thực tế: {vn(result.totalSessions)}). Thời lượng tính 100% danh nghĩa, không áp hệ số BXH.
            </p>
          </section>

          {/* Selected mode detail: Top tracks / Top artists */}
          {activeBucket && (
            <section className="modes-card">
              <div className="modes-card-head">
                <div className="modes-selected-title">
                  <span className={`insights-mode-chip is-with-icon ${MODE_INFO[activeMode].cls}`}>
                    <ListeningModeIcon mode={activeMode} size={13} />
                    <span>{MODE_INFO[activeMode].label}</span>
                  </span>
                  <span className="t3 num">
                    {vn(activeBucket.playCount)} lượt · {fmtModeDur(activeBucket.nominalDurationSeconds)}
                  </span>
                </div>
                <div className="modes-mini-switch" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={topTab === 'tracks'}
                    className={topTab === 'tracks' ? 'is-active' : ''}
                    onClick={() => setTopTab('tracks')}
                  >
                    Top bài
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={topTab === 'artists'}
                    className={topTab === 'artists' ? 'is-active' : ''}
                    onClick={() => setTopTab('artists')}
                  >
                    Top nghệ sĩ
                  </button>
                </div>
              </div>

              {activeBucket.playCount === 0 ? (
                <div className="modes-empty t3">Chưa có lượt nghe nào ở chế độ {MODE_INFO[activeMode].label} trong kỳ này.</div>
              ) : topTab === 'tracks' ? (
                <ol className="modes-rank-list">
                  {activeBucket.topTracks.slice(0, 10).map((tr, i) => {
                    const img = tr.trackId ? vm?.artwork?.tracks?.[tr.trackId] : undefined;
                    return (
                      <li key={tr.trackKey} className={'modes-rank-row' + (i >= 5 ? ' is-desktop-extra' : '')}>
                        <span className="modes-rank-idx num t3">{i + 1}</span>
                        <div className="insights-timeline-art" aria-hidden="true">
                          {img ? <img src={img} alt="" loading="lazy" /> : <span>{ini(tr.title)}</span>}
                        </div>
                        <button
                          type="button"
                          className="insights-timeline-info"
                          disabled={!tr.trackId}
                          onClick={() => tr.trackId && c.go('song', tr.trackId)}
                        >
                          <span className="insights-timeline-title">{tr.title}</span>
                          <span className="insights-timeline-artist t3">{tr.artist}</span>
                        </button>
                        <div className="modes-rank-val num">
                          <strong>{vn(tr.playCount)}x</strong>
                          <span className="t3">{fmtModeDur(tr.nominalDurationSeconds)}</span>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <ol className="modes-rank-list">
                  {activeBucket.topArtists.slice(0, 10).map((ar, i) => (
                    <li key={ar.artist} className={'modes-rank-row' + (i >= 5 ? ' is-desktop-extra' : '')}>
                      <span className="modes-rank-idx num t3">{i + 1}</span>
                      <button
                        type="button"
                        className="insights-timeline-info"
                        onClick={() => c.go('artist', ar.artist)}
                      >
                        <span className="insights-timeline-title">{ar.artist}</span>
                        <span className="insights-timeline-artist t3">{vn(ar.distinctTracks)} bài khác nhau</span>
                      </button>
                      <div className="modes-rank-val num">
                        <strong>{vn(ar.playCount)}x</strong>
                        <span className="t3">{fmtModeDur(ar.nominalDurationSeconds)}</span>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}

          {/* 3 Behavioral insights */}
          <section className="modes-card">
            <div className="modes-card-head">
              <strong>Hành vi nghe đặc biệt</strong>
            </div>

            <div className="modes-behavior-tabs" role="tablist">
              {(
                [
                  ['multiMode', 'Nhiều chế độ', result.behaviors.multiMode.length],
                  ['readOnly', 'Chỉ nghe khi đọc', result.behaviors.readOnly.length],
                  ['backgroundToIntentional', 'Nền → Chủ động', result.behaviors.backgroundToIntentional.length],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={behaviorTab === key}
                  className={'insights-pill' + (behaviorTab === key ? ' is-active' : '')}
                  onClick={() => setBehaviorTab(key)}
                >
                  {label} <span className="num">({vn(count)})</span>
                </button>
              ))}
            </div>

            <p className="modes-footnote t3">
              {behaviorTab === 'readOnly'
                ? 'Bài có ≥ 3 lượt trong kỳ, 100% ở chế độ Đọc và không có lượt Chưa rõ.'
                : behaviorTab === 'multiMode'
                  ? 'Bài xuất hiện ở ≥ 2 chế độ xác định (Thường / Work / Đọc / Ngủ) trong kỳ.'
                  : 'Bài có ≥ 2 lượt nền (Ngủ / Đọc / Work) trước và ≥ 2 lượt Thường chủ động sau ở ≥ 2 ngày khác nhau.'}
            </p>

            {behaviorItems.length === 0 ? (
              <div className="modes-empty t3">Chưa có bài hát nào thỏa điều kiện trong kỳ này.</div>
            ) : (
              <ul className="modes-rank-list">
                {behaviorItems.map(item => {
                  const img = item.trackId ? vm?.artwork?.tracks?.[item.trackId] : undefined;
                  const usedModes = ALL_LISTENING_MODES.filter(m => item.modes[m] > 0);
                  return (
                    <li key={item.trackKey} className="modes-rank-row">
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
                        <span className="insights-timeline-artist t3">{item.artist} · {item.evidence}</span>
                      </button>
                      <div className="modes-behavior-chips">
                        {usedModes.map(m => (
                          <span key={m} className={`insights-mode-chip ${MODE_INFO[m].cls}`}>
                            {MODE_INFO[m].short} {item.modes[m]}
                          </span>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

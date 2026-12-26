import { useEffect, useMemo, useState } from 'react';
import { ini, vn } from '@/lib/fmt';
import {
  computeEraLifecycle,
  computeEraTransitionAnalysis,
  computeNextEraRadar,
  type EraLifecyclePoint,
  type EraLifecycleResult,
  type EraTransitionResult,
  type NextEraRadarResult,
} from '@/lib/era-analytics';
import type { EraSegment, EraWeekInput, MusicalErasResult } from '@/lib/musical-eras';
import { Thumb } from './ui';
import type { VM } from '@/vm';

function fmtHoursShort(sec: number): string {
  if (!(sec > 0)) return '0m';
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const rem = h % 24;
    return rem > 0 ? `${d}d ${rem}h` : `${d}d`;
  }
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${Math.max(1, m)}m`;
}

// ---------------------------------------------------------------------------
// F33 · Era Lifecycle Chart
// ---------------------------------------------------------------------------

export function EraLifecycleChart({
  segment,
  allWeeks,
  coHeadliner,
}: {
  segment: EraSegment;
  allWeeks: EraWeekInput[];
  coHeadliner?: string;
}) {
  const lifecycle: EraLifecycleResult = useMemo(
    () => computeEraLifecycle(segment, allWeeks, coHeadliner),
    [segment, allWeeks, coHeadliner],
  );

  const primary = lifecycle.series[0];
  const secondary = lifecycle.series[1];
  const defaultSelectedIdx = useMemo(() => {
    if (!primary) return 0;
    const peakIdx = primary.phases.peakWeek
      ? primary.points.findIndex(p => p.week === primary.phases.peakWeek)
      : -1;
    if (peakIdx >= 0) return peakIdx;
    for (let i = primary.points.length - 1; i >= 0; i--) {
      if (!primary.points[i].missing) return i;
    }
    return 0;
  }, [primary]);

  const [selectedIdx, setSelectedIdx] = useState<number>(defaultSelectedIdx);
  useEffect(() => {
    setSelectedIdx(defaultSelectedIdx);
  }, [defaultSelectedIdx, segment.id]);

  if (!lifecycle.available || !primary) {
    return (
      <div className="era-sub-empty t3">
        {lifecycle.unavailableReason || 'Thiếu dữ liệu tuần cho kỷ nguyên này.'}
      </div>
    );
  }

  const pts = primary.points;
  const W = 520;
  const H = 152;
  const padL = 32;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allValues: number[] = [];
  for (const s of lifecycle.series) {
    for (const p of s.points) {
      if (p.sharePct !== null) allValues.push(p.sharePct);
    }
  }
  const maxPct = Math.max(40, Math.ceil((Math.max(10, ...allValues) + 5) / 10) * 10);
  const clampedMax = Math.min(100, maxPct);

  const xOf = (idx: number) =>
    pts.length <= 1 ? padL + plotW / 2 : padL + (idx / (pts.length - 1)) * plotW;
  const yOf = (val: number) => padT + plotH - (Math.min(clampedMax, Math.max(0, val)) / clampedMax) * plotH;

  // Build non-connecting segments (break across missing weeks, dashed for provisional tail)
  const buildSegments = (points: EraLifecyclePoint[]) => {
    const solidRuns: string[] = [];
    const dashedRuns: string[] = [];
    let curSolid: string[] = [];

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p.missing || p.sharePct === null) {
        if (curSolid.length >= 2) solidRuns.push(curSolid.join(' '));
        curSolid = [];
        continue;
      }
      const cmd = `${curSolid.length === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.sharePct).toFixed(1)}`;
      if (p.provisional) {
        if (curSolid.length >= 1) {
          const prev = points[i - 1];
          if (prev && !prev.missing && prev.sharePct !== null) {
            dashedRuns.push(
              `M${xOf(i - 1).toFixed(1)},${yOf(prev.sharePct).toFixed(1)} L${xOf(i).toFixed(1)},${yOf(p.sharePct).toFixed(1)}`,
            );
          }
          if (curSolid.length >= 2) solidRuns.push(curSolid.join(' '));
          curSolid = [];
        }
      } else {
        curSolid.push(cmd);
      }
    }
    if (curSolid.length >= 2) solidRuns.push(curSolid.join(' '));
    return { solidRuns, dashedRuns };
  };

  const primaryPaths = buildSegments(primary.points);
  const secondaryPaths = secondary ? buildSegments(secondary.points) : null;
  const activePoint = pts[selectedIdx] || pts[0];
  const activeSecondaryPoint = secondary?.points[selectedIdx];

  const yTicks = [0, Math.round(clampedMax / 2), clampedMax];
  const xStep = Math.max(1, Math.ceil(pts.length / 6));

  return (
    <div className="era-lifecycle">
      <div className="era-lifecycle-head">
        <div className="era-lifecycle-legend">
          <span className="era-legend-item is-primary">
            <i /> {primary.artist}
          </span>
          {secondary && (
            <span className="era-legend-item is-secondary">
              <i /> {secondary.artist}
            </span>
          )}
        </div>
        <span className="era-lifecycle-unit t3 num">
          Tỷ trọng theo tuần · {lifecycle.metricLabel}
        </span>
      </div>

      <div className="era-lifecycle-chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} className="era-lifecycle-svg" role="img" aria-label={`Vòng đời kỷ nguyên ${primary.artist}`}>
          {yTicks.map(v => {
            const y = yOf(v);
            return (
              <g key={v}>
                <line x1={padL} x2={W - padR} y1={y} y2={y} className="era-lc-grid" />
                <text x={padL - 6} y={y + 3} textAnchor="end" className="era-lc-axis num">{v}%</text>
              </g>
            );
          })}

          {secondaryPaths?.solidRuns.map((d, i) => (
            <path key={`s-s-${i}`} d={d} className="era-lc-line is-secondary" />
          ))}
          {secondaryPaths?.dashedRuns.map((d, i) => (
            <path key={`s-d-${i}`} d={d} className="era-lc-line is-secondary is-dashed" />
          ))}

          {primaryPaths.solidRuns.map((d, i) => (
            <path key={`p-s-${i}`} d={d} className="era-lc-line is-primary" />
          ))}
          {primaryPaths.dashedRuns.map((d, i) => (
            <path key={`p-d-${i}`} d={d} className="era-lc-line is-primary is-dashed" />
          ))}

          {pts.map((p, i) => {
            const cx = xOf(i);
            const showLabel = i === 0 || i === pts.length - 1 || i % xStep === 0;
            const isSelected = i === selectedIdx;
            const isPeak = !p.missing && primary.phases.peakWeek === p.week;
            const secPt = secondary?.points[i];
            return (
              <g key={p.week}>
                {showLabel && (
                  <text x={cx} y={H - 6} textAnchor="middle" className="era-lc-axis num">
                    {p.shortLabel}
                  </text>
                )}
                {isSelected && (
                  <line x1={cx} x2={cx} y1={padT} y2={H - padB} className="era-lc-cursor" />
                )}
                {secPt && !secPt.missing && secPt.sharePct !== null && (
                  <circle
                    cx={cx}
                    cy={yOf(secPt.sharePct)}
                    r={isSelected ? 4.2 : 2.8}
                    className={`era-lc-dot is-secondary${secPt.provisional ? ' is-provisional' : ''}`}
                  />
                )}
                {!p.missing && p.sharePct !== null && (
                  <circle
                    cx={cx}
                    cy={yOf(p.sharePct)}
                    r={isSelected ? 5 : isPeak ? 4.2 : 3}
                    className={`era-lc-dot is-primary${isPeak ? ' is-peak' : ''}${p.provisional ? ' is-provisional' : ''}`}
                  />
                )}
                <rect
                  x={cx - Math.max(8, plotW / Math.max(1, pts.length) / 2)}
                  y={padT}
                  width={Math.max(16, plotW / Math.max(1, pts.length))}
                  height={plotH}
                  fill="transparent"
                  className="era-lc-hit"
                  tabIndex={0}
                  role="button"
                  aria-label={`Tuần ${p.dateRangeLabel}: ${p.missing ? 'Thiếu dữ liệu' : `${p.sharePct}%`}`}
                  onClick={() => setSelectedIdx(i)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedIdx(i);
                    }
                  }}
                />
              </g>
            );
          })}
        </svg>
      </div>

      {activePoint && (
        <div className="era-lc-inspect num">
          <span className="era-lc-inspect-date">
            {activePoint.dateRangeLabel}
            {activePoint.provisional ? ' (Tuần hiện tại)' : activePoint.missing ? ' (Thiếu dữ liệu)' : ''}
          </span>
          {!activePoint.missing && activePoint.sharePct !== null ? (
            <span className="era-lc-inspect-vals">
              <strong>{primary.artist}: {activePoint.sharePct}%</strong>
              <span className="t3">
                ({lifecycle.metric === 'duration' ? fmtHoursShort(activePoint.artistDurationSeconds) : `${vn(activePoint.artistPlays)}x`}
                {' / '}
                {lifecycle.metric === 'duration' ? fmtHoursShort(activePoint.totalDurationSeconds) : `${vn(activePoint.totalPlays)}x`})
              </span>
              {activeSecondaryPoint && !activeSecondaryPoint.missing && activeSecondaryPoint.sharePct !== null && (
                <strong className="is-secondary"> · {secondary?.artist}: {activeSecondaryPoint.sharePct}%</strong>
              )}
            </span>
          ) : (
            <span className="t3">Không đủ lượt trong tuần này</span>
          )}
        </div>
      )}

      <div className="era-lc-phases">
        {lifecycle.series.map(s => (
          <div key={s.artist} className="era-lc-phase-row">
            {lifecycle.series.length > 1 && <span className="era-lc-phase-artist">{s.artist}:</span>}
            {s.phases.peakSharePct !== undefined && (
              <span className="era-phase-pill is-peak num">
                {s.phases.peakLabel} · {s.phases.peakSharePct}%
                {s.phases.tiedPeakCount > 1 ? ` (${s.phases.tiedPeakCount} tuần đồng đỉnh)` : ''}
              </span>
            )}
            {s.phases.alreadyLeadingAtStart && !s.phases.insufficientForPhases && (
              <span className="era-phase-pill">Đã dẫn đầu khi Era bắt đầu</span>
            )}
            {s.phases.rise && (
              <span className="era-phase-pill is-rise num">Tăng +{s.phases.rise.gainPct}đ%</span>
            )}
            {s.phases.decline && (
              <span className="era-phase-pill is-decline num">Giảm −{s.phases.decline.dropPct}đ%</span>
            )}
            {s.phases.insufficientForPhases && (
              <span className="era-phase-pill t3">Dưới 3 tuần đầy đủ · chỉ hiện số liệu tuần</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// F37 · Era Transition Analysis Sheet
// ---------------------------------------------------------------------------

export function EraTransitionSheet({
  prevEra,
  nextEra,
  allSegments,
  vm,
  onClose,
  onOpenArtist,
}: {
  prevEra: EraSegment;
  nextEra: EraSegment;
  allSegments: EraSegment[];
  vm: VM;
  onClose: () => void;
  onOpenArtist: (name: string) => void;
}) {
  const analysis: EraTransitionResult = useMemo(
    () => computeEraTransitionAnalysis(prevEra, nextEra, allSegments),
    [prevEra, nextEra, allSegments],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const labelList = [
    analysis.labels.speed,
    analysis.labels.history,
    analysis.labels.structure,
  ].filter(Boolean) as string[];

  return (
    <div className="era-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Giải thích chuyển giao kỷ nguyên" onClick={onClose}>
      <div className="era-sheet" onClick={e => e.stopPropagation()}>
        <div className="era-sheet-head">
          <div className="era-sheet-title-wrap">
            <span className="era-sheet-kicker">Giải thích chuyển giao</span>
            <h3 className="era-sheet-title">
              {analysis.prevHeadliner} <span className="t3">→</span> {analysis.nextHeadliner}
            </h3>
          </div>
          <button type="button" className="era-sheet-close" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </div>

        {!analysis.available ? (
          <div className="era-sub-empty t3">{analysis.unavailableReason}</div>
        ) : (
          <div className="era-sheet-body">
            {labelList.length > 0 && (
              <div className="era-transition-labels">
                {labelList.map(lbl => (
                  <span key={lbl} className="era-phase-pill is-accent">{lbl}</span>
                ))}
              </div>
            )}

            {analysis.v6Decision && (
              <div className="era-transition-box is-decision">
                <span className="lbl">Lý do hệ thống tách kỷ nguyên (v6)</span>
                <p className="era-transition-decision-text">{analysis.v6Decision.reasonLabel}</p>
              </div>
            )}

            <div className="era-transition-box">
              <div className="era-transition-meta-row num">
                <span className="lbl">So sánh mô tả ({analysis.windowWeeks} tuần liền kề · {analysis.metricLabel})</span>
                <span className="era-tvd-badge">TVD {analysis.tvd.toFixed(2)}</span>
              </div>
              <div className="era-transition-windows t3 num">
                <span>Trước: {analysis.prevWindowRange}</span>
                <span>→</span>
                <span>Sau: {analysis.nextWindowRange}</span>
              </div>

              <div className="era-delta-grid">
                <div className="era-delta-col">
                  <span className="lbl">Tăng mạnh nhất</span>
                  {analysis.topRisers.length === 0 ? (
                    <span className="t3">Không có biến động đáng kể</span>
                  ) : analysis.topRisers.map(r => (
                    <button key={r.artist} type="button" className="era-delta-row" onClick={() => onOpenArtist(r.artist)}>
                      <Thumb ini={ini(r.artist)} img={vm?.artwork?.artists?.[r.artist]} round size={22} />
                      <span className="ell">{r.artist}</span>
                      <span className="era-delta-val is-up num">+{r.deltaPct}đ%</span>
                    </button>
                  ))}
                </div>
                <div className="era-delta-col">
                  <span className="lbl">Giảm mạnh nhất</span>
                  {analysis.topFallers.length === 0 ? (
                    <span className="t3">Không có biến động đáng kể</span>
                  ) : analysis.topFallers.map(f => (
                    <button key={f.artist} type="button" className="era-delta-row" onClick={() => onOpenArtist(f.artist)}>
                      <Thumb ini={ini(f.artist)} img={vm?.artwork?.artists?.[f.artist]} round size={22} />
                      <span className="ell">{f.artist}</span>
                      <span className="era-delta-val is-down num">{f.deltaPct}đ%</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {analysis.interveningTransitions.length > 0 && (
              <div className="era-transition-box">
                <span className="lbl">Mốc chuyển tiếp nằm giữa (hiển thị riêng)</span>
                <div className="era-intervening-list">
                  {analysis.interveningTransitions.map(t => (
                    <div key={t.id} className="era-intervening-item num">
                      <strong>{t.artist}</strong>
                      <span className="t3">{t.period} · {vn(t.plays)}x · {vn(t.activeDays)} ngày</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {analysis.retainedTop10.length > 0 && (
              <div className="era-transition-box">
                <span className="lbl">Giữ vững Top 10 ở cả hai kỷ nguyên</span>
                <div className="eras-origin-chips">
                  {analysis.retainedTop10.map(name => (
                    <button key={name} type="button" className="eras-origin-chip" onClick={() => onOpenArtist(name)}>
                      <Thumb ini={ini(name)} img={vm?.artwork?.artists?.[name]} round size={16} />
                      <span>{name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(analysis.firstRecordedTrack || analysis.topAlbumInWindow) && (
              <div className="era-transition-box is-notes">
                <span className="lbl">Ghi nhận mở đầu ở cửa sổ sau (mô tả)</span>
                {analysis.firstRecordedTrack && (
                  <div className="era-note-line">
                    <span className="t3">Bài đầu tiên ghi nhận:</span>{' '}
                    <strong>{analysis.firstRecordedTrack.title}</strong>
                  </div>
                )}
                {analysis.topAlbumInWindow && (
                  <div className="era-note-line">
                    <span className="t3">Album nổi bật nhất:</span>{' '}
                    <strong>{analysis.topAlbumInWindow.album}</strong>{' '}
                    <span className="t3 num">({analysis.topAlbumInWindow.valueLabel})</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// F48 · Next Era Radar Card
// ---------------------------------------------------------------------------

export function NextEraRadarCard({
  result,
  allWeeks,
  vm,
  onOpenArtist,
  defaultExpanded = false,
}: {
  result: MusicalErasResult;
  allWeeks: EraWeekInput[];
  vm: VM;
  onOpenArtist: (name: string) => void;
  defaultExpanded?: boolean;
}) {
  const radar: NextEraRadarResult = useMemo(
    () => computeNextEraRadar(result, allWeeks),
    [result, allWeeks],
  );
  const [expanded, setExpanded] = useState(defaultExpanded);

  if (!radar.available) return null;

  const isStable = radar.status === 'Stable';
  const showBody = defaultExpanded || !isStable || expanded;
  const statusSlug = radar.status.toLowerCase().replace(/\s+/g, '-');
  const topCandidate = radar.challengers[0];

  return (
    <div className={`era-radar-card is-${statusSlug}`} aria-label="Tín hiệu thay đổi kỷ nguyên hiện tại">
      <button
        type="button"
        className="era-radar-head"
        aria-expanded={showBody}
        onClick={() => setExpanded(prev => !prev)}
      >
        <div className="era-radar-head-main">
          <span className="era-radar-title-group">
            <span className="era-radar-dot" aria-hidden="true" />
            <strong className="era-radar-heading">Radar kỷ nguyên</strong>
            <span className="era-radar-meta t3 num">
              {radar.isProvisionalPreview
                ? `Tuần này · ${radar.observedDays}d`
                : radar.latestWeekRange}
              {isStable && <span className="era-radar-caret">{expanded ? ' ▴' : ' ▾'}</span>}
            </span>
          </span>
          {topCandidate && !showBody && (
            <span className="era-radar-top-preview num">
              <Thumb ini={ini(topCandidate.artist)} img={vm?.artwork?.artists?.[topCandidate.artist]} round size={18} />
              <strong className="ell">{topCandidate.artist}</strong>
              <span>{topCandidate.latestSharePct}%</span>
              <span className={topCandidate.deltaPct > 0 ? 'is-up' : topCandidate.deltaPct < 0 ? 'is-down' : 't3'}>
                {topCandidate.deltaPct > 0 ? `+${topCandidate.deltaPct}` : topCandidate.deltaPct}đ%
              </span>
            </span>
          )}
        </div>
        <span className={`era-radar-badge is-${statusSlug}`}>{radar.statusLabelVi}</span>
      </button>

      {showBody && (
        <div className="era-radar-body">
          <div className="era-radar-anchor t3 num">
            <span>Đang dẫn: <strong>{radar.anchorHeadliner}</strong> ({radar.anchorSharePct}%)</span>
            <span>So với {radar.refWeekCount} tuần trước · TVD {radar.tvdToRef.toFixed(2)}</span>
          </div>
          {radar.challengers.length === 0 ? (
            <div className="t3" style={{ fontSize: '12px' }}>Chưa có ứng viên đáng kể ngoài nghệ sĩ dẫn đầu.</div>
          ) : (
            <div className="era-radar-list">
              {radar.challengers.map(ch => (
                <button
                  key={ch.artist}
                  type="button"
                  className="era-radar-row"
                  onClick={() => onOpenArtist(ch.artist)}
                >
                  <Thumb ini={ini(ch.artist)} img={vm?.artwork?.artists?.[ch.artist]} round size={24} />
                  <span className="era-radar-name ell">{ch.artist}</span>
                  <span className="era-radar-metrics num">
                    <strong>{ch.latestSharePct}%</strong>
                    <span className={ch.deltaPct > 0 ? 'is-up' : ch.deltaPct < 0 ? 'is-down' : 't3'}>
                      {ch.deltaPct > 0 ? `+${ch.deltaPct}` : ch.deltaPct}đ%
                    </span>
                    <span className="t3">
                      {ch.gapToLeaderPct > 0 ? `kém ${ch.gapToLeaderPct}đ%` : 'vượt mốc'}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

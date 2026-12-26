import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  computeCachedListeningLongevity,
  formatYmShort,
  type LongevityDayInput,
  type LongevityMonthInput,
  type LongevityWindow,
} from '@/lib/listening-longevity';
import { MAC_DESKTOP } from '@/config';
import { vn, vnToday } from '@/lib/fmt';

export function ListeningLongevityBar({
  trackId,
  title,
  months,
  days,
  addedAt,
  baselinePlays,
}: {
  trackId?: string;
  title: string;
  months: LongevityMonthInput[];
  days?: LongevityDayInput[];
  addedAt?: string | null;
  baselinePlays?: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [windowMode, setWindowMode] = useState<LongevityWindow>(24);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const currentMonth = vnToday().slice(0, 7);

  const revision = useMemo(() => {
    const daySum = (days || []).reduce((s, d) => s + (Number(d.plays) || 0), 0);
    const dayLast = days?.length ? days[days.length - 1].day : '';
    const monthSum = (months || []).reduce((s, m) => s + (Number(m.plays) || 0), 0);
    return `${days?.length || 0}:${daySum}:${dayLast}:${months?.length || 0}:${monthSum}:${addedAt || ''}:${baselinePlays || 0}`;
  }, [days, months, addedAt, baselinePlays]);

  const idKey = trackId || title;

  const summary24 = useMemo(
    () =>
      computeCachedListeningLongevity(
        { trackId: idKey, window: 24, currentMonth, revision },
        { months, days, currentMonth, window: 24, addedAt, baselinePlays },
      ),
    [idKey, currentMonth, revision, months, days, addedAt, baselinePlays],
  );

  const detail = useMemo(
    () =>
      windowMode === 24
        ? summary24
        : computeCachedListeningLongevity(
            { trackId: idKey, window: windowMode, currentMonth, revision },
            { months, days, currentMonth, window: windowMode, addedAt, baselinePlays },
          ),
    [windowMode, summary24, idKey, currentMonth, revision, months, days, addedAt, baselinePlays],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const handleOpen = () => {
    if (MAC_DESKTOP && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const popWidth = 420;
      const popHeight = 480;
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - popWidth - 12));
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const top = spaceBelow >= 280
        ? rect.bottom + 6
        : Math.max(12, rect.top - Math.min(popHeight, rect.top - 12) - 6);
      setPopoverPos({ top, left });
    } else {
      setPopoverPos(null);
    }
    setOpen(true);
  };

  if (summary24.calendarMonths === 0 && summary24.currentMonthPlays === 0) return null;

  const extraCount = Math.max(0, summary24.matchedLabels.length - 1);
  const primary = summary24.primaryLabel;
  const bothSeasonalAndFaded =
    detail.matchedLabels.some(l => l.id === 'Seasonal') &&
    detail.matchedLabels.some(l => l.id === 'Faded');

  const panelBody = (
    <>
      <div className="longevity-head">
        <div>
          <h2 id="longevity-sheet-title">Độ bền nghe</h2>
          <div className="t3 ell">{title}</div>
        </div>
        <button type="button" className="pe-close" aria-label="Đóng" onClick={() => setOpen(false)}>×</button>
      </div>

      <div className="di-window-tabs" role="tablist" aria-label="Cửa sổ thời gian">
        {([[12, '12 tháng'], [24, '24 tháng'], ['all', 'Toàn bộ']] as const).map(([w, label]) => (
          <button
            key={String(w)}
            type="button"
            role="tab"
            aria-selected={windowMode === w}
            className={windowMode === w ? 'on' : ''}
            onClick={() => setWindowMode(w)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="longevity-summary-card">
        <div className="longevity-main-line num">{detail.summaryText}</div>
        <div className="longevity-cov-line t3 num">
          Độ phủ {Math.round(detail.coverage * 100)}%
          {detail.unknownMonths > 0 ? ` · ${vn(detail.unknownMonths)} tháng chưa rõ` : ''}
        </div>
        {detail.matchedLabels.length > 0 && (
          <div className="longevity-labels-list" role="list" aria-label="Nhãn hành vi nghe">
            {detail.matchedLabels.map(lbl => (
              <div key={`${lbl.id}:${lbl.provisional ? 'p' : 'o'}`} className="longevity-label-row" role="listitem">
                <span
                  className={`longevity-icon-pill${lbl.id === detail.primaryLabel?.id ? ' is-primary' : ''}${lbl.provisional ? ' is-provisional' : ''}`}
                  title={lbl.displayName}
                  aria-label={lbl.displayName}
                >
                  <span aria-hidden="true">{lbl.icon}</span>
                  {lbl.provisional && <span className="longevity-provisional-tag">Tạm</span>}
                </span>
                <div className="longevity-label-copy">
                  <div className="longevity-label-reason">{lbl.reason}</div>
                  <div className="longevity-label-window t3 num">{lbl.windowLabel}</div>
                </div>
              </div>
            ))}
            {bothSeasonalAndFaded && (
              <div className="longevity-offseason-note t3">
                ❖ và ↘ cùng đạt: bài hát có thể đang nằm ngoài mùa nghe chính.
              </div>
            )}
          </div>
        )}
      </div>

      <div className="longevity-stats-grid num">
        <div className="longevity-stat">
          <span className="t3">Chuỗi tháng dài nhất</span>
          <strong>{vn(detail.longestActiveStreak)} tháng</strong>
        </div>
        <div className="longevity-stat">
          <span className="t3">Tháng nghe nhiều nhất</span>
          <strong>{detail.topMonth ? `${detail.topMonth.label} (${vn(detail.topMonth.plays)}x)` : '—'}</strong>
        </div>
        <div className="longevity-stat">
          <span className="t3">Tháng xác nhận 0</span>
          <strong>{vn(detail.zeroMonths)} tháng</strong>
        </div>
        <div className="longevity-stat">
          <span className="t3">Tháng hiện tại ({formatYmShort(detail.currentMonth)})</span>
          <strong>{vn(detail.currentMonthPlays)}x</strong>
        </div>
      </div>

      {detail.cells.length > 0 && (
        <div className="longevity-strip-wrap">
          <div className="longevity-legend t3">
            <span>● Có nghe ({detail.activeMonths})</span>
            <span>○ 0 lượt ({detail.zeroMonths})</span>
            {detail.unknownMonths > 0 && <span>? Chưa rõ ({detail.unknownMonths})</span>}
            <span>◆ Hiện tại ({formatYmShort(detail.currentMonth)})</span>
          </div>
          <div className="longevity-month-grid">
            {detail.cells.map(cell => (
              <div
                key={cell.month}
                className={`longevity-cell is-${cell.state}`}
                aria-label={`${cell.label}: ${cell.stateLabel}${cell.plays > 0 ? `, ${cell.plays} lượt` : ''}`}
                title={`${cell.label}: ${cell.stateLabel}${cell.plays > 0 ? ` (${cell.plays} lượt)` : ''}`}
              >
                <span className="longevity-cell-sym" aria-hidden="true">
                  {cell.state === 'active' ? '●' : cell.state === 'zero' ? '○' : '?'}
                </span>
                <span className="longevity-cell-m num">{cell.label}</span>
                <span className="longevity-cell-p num">
                  {cell.state === 'active' ? `${cell.plays}x` : cell.state === 'zero' ? '0' : '?'}
                </span>
              </div>
            ))}
            <div
              className="longevity-cell is-current"
              aria-label={`Tháng hiện tại ${formatYmShort(detail.currentMonth)}: ${detail.currentMonthPlays} lượt`}
              title={`Tháng hiện tại ${formatYmShort(detail.currentMonth)}: ${detail.currentMonthPlays} lượt`}
            >
              <span className="longevity-cell-sym" aria-hidden="true">◆</span>
              <span className="longevity-cell-m num">{formatYmShort(detail.currentMonth)}</span>
              <span className="longevity-cell-p num">{detail.currentMonthPlays}x</span>
            </div>
          </div>
        </div>
      )}
    </>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="longevity-inline-bar"
        onClick={handleOpen}
        aria-expanded={open}
        aria-label={`Độ bền nghe: ${summary24.summaryText}${primary ? `. Nhãn: ${summary24.matchedLabels.map(l => l.displayName).join(', ')}` : ''}`}
      >
        <span className="longevity-inline-text num">{summary24.summaryText}</span>
        <span className="longevity-inline-right">
          {primary && (
            <span
              className={`longevity-badge longevity-icon-badge${primary.provisional ? ' is-provisional' : ''}`}
              title={summary24.matchedLabels.map(l => `${l.icon} ${l.displayName}`).join(' · ')}
            >
              <span aria-hidden="true">{primary.icon}</span>
              {extraCount > 0 && <span className="longevity-badge-plus num">+{extraCount}</span>}
            </span>
          )}
          <span className="t3" aria-hidden="true">›</span>
        </span>
      </button>

      {open && createPortal(
        MAC_DESKTOP && popoverPos ? (
          <div className="longevity-popover-backdrop" onClick={() => setOpen(false)}>
            <section
              className="longevity-popover"
              style={{ top: popoverPos.top, left: popoverPos.left }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="longevity-sheet-title"
              onClick={e => e.stopPropagation()}
            >
              {panelBody}
            </section>
          </div>
        ) : (
          <div className="shortcut-backdrop" onClick={() => setOpen(false)}>
            <section
              className="shortcut-sheet longevity-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="longevity-sheet-title"
              onClick={e => e.stopPropagation()}
            >
              {panelBody}
            </section>
          </div>
        ),
        document.body,
      )}
    </>
  );
}

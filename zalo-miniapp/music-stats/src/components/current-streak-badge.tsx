import {maxCurrentStreakDays, type StreakEntityKind} from '@/lib/song-streak';

export function CurrentStreakBadge({days,min=3,kind='song'}:{days?:number;min?:number;kind?:StreakEntityKind}) {
  const n = Number(days) || 0;
  const threshold = Math.max(3, min);
  if (n < threshold) return null;
  const maxRef = Math.max(n, maxCurrentStreakDays(kind), threshold);
  const ratio = n / maxRef;
  const count: 1 | 2 | 3 = ratio >= 0.85 ? 3 : ratio >= 0.4 ? 2 : 1;
  const color = count === 3 ? 'var(--accent, #ffbe00)' : '#f2d88f';
  const opacity = count === 3 ? 1 : count === 2 ? 0.88 : 0.72;
  const viewBox = count === 3 ? '0 0 26 24' : count === 2 ? '0 0 19 24' : '0 0 12 24';
  const width = count === 3 ? '1.08em' : count === 2 ? '0.79em' : '0.5em';
  return (
    <span
      className={`current-streak-badge is-streak-tier-${count}`}
      style={{ color, opacity }}
      aria-label={`Đang nghe liên tiếp ${n} ngày`}
      title={`Chuỗi hiện tại: ${n} ngày${maxRef > threshold ? ` (kỷ lục ${maxRef} ngày)` : ''}`}
    >
      <svg
        viewBox={viewBox}
        width={width}
        height="1em"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.45}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {count === 1 && <path d="m3.5 6 6 6-6 6" />}
        {count === 2 && (
          <>
            <path d="m3.5 6 6 6-6 6" />
            <path d="m10.5 6 6 6-6 6" />
          </>
        )}
        {count === 3 && (
          <>
            <path d="m3 6 6 6-6 6" />
            <path d="m10 6 6 6-6 6" />
            <path d="m17 6 6 6-6 6" />
          </>
        )}
      </svg>
    </span>
  );
}

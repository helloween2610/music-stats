import {maxCurrentStreakDays} from '@/lib/song-streak';

export function CurrentStreakBadge({days,min=2}:{days?:number;min?:number}) {
  const n = Number(days) || 0;
  if (n < min) return null;
  const maxRef = Math.max(n, maxCurrentStreakDays(), min);
  const ratio = n / maxRef;
  const tier = ratio >= 0.85 ? 4 : ratio >= 0.55 ? 3 : ratio >= 0.3 ? 2 : 1;
  const stroke =
    tier === 4
      ? '#ff9538'
      : tier === 3
        ? '#f2be5c'
        : tier === 2
          ? '#d9c082'
          : '#b5aea0';
  const opacity = tier === 4 ? 1 : tier === 3 ? 0.92 : tier === 2 ? 0.78 : 0.62;
  return (
    <span
      className={`current-streak-badge is-streak-tier-${tier}`}
      style={{ color: stroke, opacity }}
      aria-label={`Đang nghe liên tiếp ${n} ngày`}
      title={`Chuỗi hiện tại: ${n} ngày${maxRef > min ? ` (cao nhất ${maxRef} ngày)` : ''}`}
    >
      <svg
        viewBox="0 0 16 16"
        width="1em"
        height="1em"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M8.6 1.8c.3 2.1-1.4 3.2-2 4.5-.4 1 0 2.1.7 2.7-.2-.9.3-1.8 1.2-2.2 1.8 1.2 3 2.9 3 4.8a3.8 3.8 0 0 1-7.6 0c0-2.5 1.8-4.5 2.7-6.3.6-1.2 1.2-2.4 2-3.5Z" />
      </svg>
    </span>
  );
}

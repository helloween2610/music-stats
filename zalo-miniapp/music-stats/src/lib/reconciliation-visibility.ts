import { vnToday } from './fmt';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

const vnDateFromEpoch = (value: number) => {
  if (!Number.isFinite(value)) return '';
  const ms = Math.abs(value) < 10_000_000_000 ? value * 1000 : value;
  return new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
};

export const reconciliationCompletedVnDate = (row: any): string => {
  const completed = row?.completed_at ?? row?.completedAt ?? row?.played_at ?? row?.playedAt;
  if (typeof completed === 'number' || /^\d+(?:\.\d+)?$/.test(String(completed ?? ''))) {
    return vnDateFromEpoch(Number(completed));
  }
  const text = String(completed ?? '').trim();
  // SQLite's unzoned values are already Vietnam wall-clock values.
  if (/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.test(text)) return text.slice(0, 10);
  if (text) {
    const ms = Date.parse(text);
    if (Number.isFinite(ms)) return vnDateFromEpoch(ms);
  }
  const playDate = String(row?.play_date ?? row?.playDate ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(playDate) ? playDate : '';
};

export const unresolvedReconciliationRowsForVnDay = (rows: readonly any[], today = vnToday()) =>
  rows.filter((row) => reconciliationCompletedVnDate(row) !== today);

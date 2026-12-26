// Monthly snapshots: include the current month and the preceding three months.
export function rankPeriodMonth(period?: string): number | undefined {
  const label = /^T(\d{2})\/(\d{2}|\d{4})$/.exec(period || '');
  const iso = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(period || '');
  const year = label ? Number(label[2]) + (label[2].length === 2 ? 2000 : 0) : iso ? Number(iso[1]) : NaN;
  const month = label ? Number(label[1]) : iso ? Number(iso[2]) : NaN;
  return Number.isInteger(year) && month >= 1 && month <= 12 ? year * 12 + month - 1 : undefined;
}

export function recentRankBaseline(period?: string, today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10)) {
  const baseline = rankPeriodMonth(period), current = rankPeriodMonth(today);
  return baseline != null && current != null && current - baseline >= 0 && current - baseline <= 3;
}

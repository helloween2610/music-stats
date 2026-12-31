// Listening-frequency charts count actual plays with sleep/efficiency deductions, without ranking bonus/penalties.
export function rawChartPlays(row: any): number {
  const value = Number(typeof row === 'number' ? row : row?.rawPlays ?? row?.plays ?? row?.n ?? row?.count ?? 0);
  return Number.isFinite(value) ? Math.max(0, Math.round(value * 1000) / 1000) : 0;
}

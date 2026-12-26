// Listening-frequency charts count actual plays, without ranking adjustments.
export function rawChartPlays(row: any): number {
  const value = Number(typeof row === 'number' ? row : row?.rawPlays ?? row?.plays ?? row?.n ?? row?.count ?? 0);
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

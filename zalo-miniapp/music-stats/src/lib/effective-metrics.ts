type MetricRow = Record<string, unknown> | null | undefined;

const finite = (value: unknown) => {
  if (value === null || value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

// Legacy fields deliberately remain raw for API/audit compatibility. Every
// visible ranking/count should use these accessors so an enabled bonus is
// included when the projection provides it, while older saved payloads keep
// their previous value.
export function effectivePlayCount(row: MetricRow, fallback = 0) {
  // Song all-time projections expose the final weighted score separately.
  // List renderers apply rank_weight once, so return its pre-weight equivalent.
  const weight=finite(row?.rank_weight)??1;
  if(finite(row?.rankingPlays)!=null)return weight>0?Number(row!.rankingPlays)/weight:0;
  return finite(row?.effectivePlays)
    ?? (finite(row?.effectiveMilliPlays) != null ? finite(row?.effectiveMilliPlays)! / 1000 : undefined)
    ?? finite(row?.plays)
    ?? finite(row?.count)
    ?? fallback;
}

export function effectiveDurationMilliseconds(row: MetricRow, fallbackHours = 0) {
  const weight=finite(row?.rank_weight)??1;
  if(finite(row?.rankingDurationMs)!=null)return weight>0?Number(row!.rankingDurationMs)/weight:0;
  return finite(row?.effectiveDurationMs)
    ?? (finite(row?.effectiveHours) != null ? finite(row?.effectiveHours)! * 3_600_000 : undefined)
    ?? (finite(row?.hours) != null ? finite(row?.hours)! * 3_600_000 : undefined)
    ?? (finite(row?.minutes) != null ? finite(row?.minutes)! * 60_000 : undefined)
    ?? fallbackHours * 3_600_000;
}

export function effectiveListeningHours(row: MetricRow, fallbackHours = 0) {
  return effectiveDurationMilliseconds(row, fallbackHours) / 3_600_000;
}

export function hasEffectiveDuration(row: MetricRow) {
  return finite(row?.effectiveDurationMs) != null || finite(row?.effectiveHours) != null;
}


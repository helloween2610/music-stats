/** Ranking-only deductions (Inactivity v2). Raw plays/AP evidence are never rewritten.
 * Inputs: decay_tracks(track_id,dur,weight,baseline,start_day,end_day),
 * decay_activity(track_id,day,milli,duration_ms,is_play),
 * decay_global_days(day).
 * Dates are Vietnam calendar days. Replay on a due day resets the clock.
 * Each anniversary is clamped independently (Jan 31 -> Feb 28 -> Mar 31).
 * Level is evaluated immediately BEFORE each deduction, after prior deductions.
 *
 * Inactivity v2 applies three factors (T, D, A) with single half-up rounding:
 *  - T (Diminishing): k=1 -> 0, k=2..6 -> 1, k=7..12 -> 0.75, k=13..24 -> 0.50, k=25..36 -> 0.25, k>=37 -> 0
 *  - D (Duration Protection): min(1, 600 / s) for s > 0; s <= 0 => pending_duration (0)
 *  - A (Global Activity in [d(k-1), d(k))): n=0 -> 0, n=1..4 -> 0.25, n=5..9 -> 0.50, n=10..14 -> 0.75, n>=15 -> 1
 */
export const INACTIVITY_START = '2024-04-01';
export const INACTIVITY_V2_FROM = '2024-04-01';
export const INACTIVITY_MAX_DECAY_RATIO = 0.10;

export type InactivityV2Input = {
  baseMilli: number;
  periodIndex: number; // k >= 1
  durationSeconds: number | null | undefined; // s
  activeDays: number; // n >= 0 in [d(k-1), d(k))
  availableMilli: number;
  graceMonths?: number; // 0..3 (default 1)
  activityVerified?: boolean;
};

export type InactivityV2Result = {
  requestedMilli: number;
  appliedMilli: number;
  durationDeltaMs: number;
  tFactor: number;
  dFactor: number | null;
  aFactor: number;
  status: 'applied' | 'exempt_first_period' | 'exempt_after_36' | 'exempt_no_activity' | 'zero_base' | 'pending_duration' | 'pending_activity';
};

export function inactivityGraceMonths(burstPlays30d: number): number {
  const n = Math.max(0, Math.floor(Number(burstPlays30d) || 0));
  if (n >= 10) return 0;
  if (n >= 4) return 1;
  if (n >= 2) return 2;
  return 3;
}

export function inactivityTFactorQuarters(k: number, graceMonths = 1): number {
  if (!Number.isInteger(k) || k <= graceMonths || k >= 37) return 0;
  if (k <= 6) return 4;
  if (k <= 12) return 3;
  if (k <= 24) return 2;
  return 1;
}

export function inactivityAFactorQuarters(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n <= 4) return 1;
  if (n <= 9) return 2;
  if (n <= 14) return 3;
  return 4;
}

/** Pure exact integer formula shared across tests, Worker, and UI explanations. */
export function computeInactivityV2(input: InactivityV2Input): InactivityV2Result {
  const B = Math.max(0, Math.round(Number(input.baseMilli) || 0));
  const k = Math.floor(Number(input.periodIndex) || 0);
  const grace = input.graceMonths == null ? 1 : Math.max(0, Math.min(3, Math.floor(input.graceMonths)));
  const avail = Math.max(0, Number(input.availableMilli) || 0);
  const t4 = inactivityTFactorQuarters(k, grace);
  const tFactor = t4 / 4;

  if (k <= grace) {
    return { requestedMilli: 0, appliedMilli: 0, durationDeltaMs: 0, tFactor: 0, dFactor: null, aFactor: 0, status: 'exempt_first_period' };
  }
  if (k >= 37) {
    return { requestedMilli: 0, appliedMilli: 0, durationDeltaMs: 0, tFactor: 0, dFactor: null, aFactor: 0, status: 'exempt_after_36' };
  }
  if (B <= 0 || avail <= 0) {
    return { requestedMilli: 0, appliedMilli: 0, durationDeltaMs: 0, tFactor, dFactor: null, aFactor: 0, status: 'zero_base' };
  }
  if (input.activityVerified === false) {
    return { requestedMilli: 0, appliedMilli: 0, durationDeltaMs: 0, tFactor, dFactor: null, aFactor: 0, status: 'pending_activity' };
  }

  const a4 = inactivityAFactorQuarters(input.activeDays);
  const aFactor = a4 / 4;
  if (a4 === 0) {
    return { requestedMilli: 0, appliedMilli: 0, durationDeltaMs: 0, tFactor, dFactor: null, aFactor: 0, status: 'exempt_no_activity' };
  }

  const s = Number(input.durationSeconds);
  if (!Number.isFinite(s) || s <= 0) {
    return { requestedMilli: 0, appliedMilli: 0, durationDeltaMs: 0, tFactor, dFactor: null, aFactor, status: 'pending_duration' };
  }

  const sMs = Math.round(s * 1000);
  const capMs = 600_000;
  const denomMs = Math.max(capMs, sMs);
  const numerator = B * t4 * a4 * capMs;
  const denominator = 16 * denomMs;
  const requestedMilli = Math.floor((2 * numerator + denominator) / (2 * denominator));
  const appliedMilli = Math.min(requestedMilli, avail);
  const durationDeltaMs = -Math.floor(s * appliedMilli);
  return {
    requestedMilli,
    appliedMilli,
    durationDeltaMs,
    tFactor,
    dFactor: Math.min(1, capMs / sMs),
    aFactor,
    status: 'applied',
  };
}

export const INACTIVITY_SQL = String.raw`
decay_track_totals AS (
  SELECT track_id,SUM(milli) m,SUM(duration_ms) ms FROM decay_activity GROUP BY track_id
), decay_elig AS MATERIALIZED (
  SELECT t.* FROM decay_tracks t LEFT JOIN decay_track_totals a USING(track_id)
  WHERE (t.dur<__SHORT_SEC__ AND (t.baseline*1000+COALESCE(a.m,0))*t.weight>=__MIN_SHORT_MILLI__)
     OR (t.dur>=__SHORT_SEC__ AND (t.baseline*t.dur*1000+COALESCE(a.ms,0))*t.weight>=__MIN_LONG_MS__)
), decay_play_counts AS (
  SELECT a.track_id,a.day,COUNT(*) cnt FROM decay_activity a JOIN decay_elig t USING(track_id) WHERE a.is_play=1 GROUP BY a.track_id,a.day
), decay_anchors AS (
  SELECT track_id,start_day day FROM decay_elig WHERE start_day<=end_day
  UNION
  SELECT a.track_id,a.day FROM decay_play_counts a JOIN decay_elig t USING(track_id)
  WHERE a.day>t.start_day AND a.day<=t.end_day
), decay_burst_days AS (
  SELECT track_id,day,MAX(is_anchor) is_anchor,SUM(cnt) cnt FROM (
    SELECT track_id,day,1 is_anchor,0 cnt FROM decay_anchors
    UNION ALL
    SELECT c.track_id,c.day,0 is_anchor,c.cnt FROM decay_play_counts c JOIN decay_elig t USING(track_id)
    WHERE c.day>=date(t.start_day,'-29 days') AND c.day<=t.end_day
  ) GROUP BY track_id,day
), decay_burst_win AS (
  SELECT track_id,day,is_anchor,
    SUM(cnt) OVER(PARTITION BY track_id ORDER BY CAST(julianday(day) AS INTEGER) RANGE BETWEEN 29 PRECEDING AND CURRENT ROW) burst_plays
  FROM decay_burst_days
), decay_gaps AS MATERIALIZED (
  SELECT track_id,day anchor,
    LEAD(day) OVER(PARTITION BY track_id ORDER BY day) next_play,
    CASE WHEN burst_plays>=10 THEN 0 WHEN burst_plays>=4 THEN 1 WHEN burst_plays>=2 THEN 2 ELSE 3 END grace_months
  FROM decay_burst_win WHERE is_anchor=1
), decay_months(track_id,anchor,next_play,grace_months,n,month_start) AS (
  SELECT g.track_id,g.anchor,g.next_play,g.grace_months,1,date(g.anchor,'start of month','+1 month')
  FROM decay_gaps g JOIN decay_elig t USING(track_id)
  WHERE date(g.anchor,'start of month','+1 month')<=t.end_day
  UNION ALL
  SELECT m.track_id,m.anchor,m.next_play,m.grace_months,m.n+1,date(m.month_start,'+1 month')
  FROM decay_months m JOIN decay_elig t USING(track_id)
  WHERE m.n<36 AND date(m.month_start,'+1 month')<=t.end_day
    AND (m.next_play IS NULL OR date(m.month_start,'+1 month')<=m.next_play)
), decay_dates AS (
  SELECT m.*,date(month_start,'+'||(MIN(CAST(substr(anchor,9,2) AS INTEGER),
    CAST(strftime('%d',date(month_start,'+1 month','-1 day')) AS INTEGER))-1)||' days') day
  FROM decay_months m
), decay_dates_with_prev AS (
  SELECT d.*,LAG(d.day,1,d.anchor) OVER(PARTITION BY d.track_id,d.anchor ORDER BY d.n) prev_day
  FROM decay_dates d
), decay_valid_dates AS MATERIALIZED (
  SELECT d.track_id,d.anchor,d.prev_day,d.day,d.n k FROM decay_dates_with_prev d JOIN decay_elig t USING(track_id)
  WHERE d.n>d.grace_months AND d.n<=36 AND d.day<=t.end_day AND (d.next_play IS NULL OR d.day<d.next_play)
), decay_global_bounds AS MATERIALIZED (
  SELECT date(MIN(prev_day),'-1 day') min_d, MAX(day) max_d FROM decay_valid_dates
), decay_global_cal(day) AS (
  SELECT min_d FROM decay_global_bounds WHERE min_d IS NOT NULL AND max_d IS NOT NULL
  UNION ALL
  SELECT date(day,'+1 day') FROM decay_global_cal,decay_global_bounds WHERE day<max_d
), decay_global_prefix AS MATERIALIZED (
  SELECT c.day,SUM(CASE WHEN g.day IS NOT NULL THEN 1 ELSE 0 END) OVER(ORDER BY c.day) cum
  FROM decay_global_cal c LEFT JOIN decay_global_days g ON g.day=c.day
), decay_daily AS (
  SELECT track_id,day,SUM(milli) milli,SUM(duration_ms) duration_ms FROM (
    SELECT a.track_id,a.day,a.milli,a.duration_ms FROM decay_activity a JOIN decay_elig t USING(track_id)
    UNION ALL SELECT track_id,day,0,0 FROM decay_valid_dates
  ) GROUP BY track_id,day
), decay_running AS MATERIALIZED (
  SELECT track_id,day,SUM(milli) OVER(PARTITION BY track_id ORDER BY day) milli,
    SUM(duration_ms) OVER(PARTITION BY track_id ORDER BY day) duration_ms FROM decay_daily
), decay_due AS MATERIALIZED (
  SELECT d.track_id,d.anchor,d.prev_day,d.day,d.k,t.dur,t.weight,
    COALESCE(p1.cum,0)-COALESCE(p0.cum,0) active_days,
    ROW_NUMBER() OVER(PARTITION BY d.track_id ORDER BY d.day) seq,
    (t.baseline*1000+r.milli)*t.weight available_milli,
    (t.baseline*t.dur*1000+r.duration_ms)*t.weight available_ms
  FROM decay_valid_dates d JOIN decay_elig t USING(track_id)
  JOIN decay_running r ON r.track_id=d.track_id AND r.day=d.day
  LEFT JOIN decay_global_prefix p1 ON p1.day=date(d.day,'-1 day')
  LEFT JOIN decay_global_prefix p0 ON p0.day=date(d.prev_day,'-1 day')
), decay_ledger(track_id,seq,day,anchor,prev_day,k,active_days,level,base_milli,assessed_milli,amount_milli,total_milli,total_ms,policy_version) AS (
  SELECT track_id,0,start_day,start_day,start_day,0,0,0,0,0,0,0.0,0.0,1 FROM decay_elig
  UNION ALL
  SELECT d.track_id,d.seq,d.day,d.anchor,d.prev_day,d.k,d.active_days,__LEVEL__,__BASE__,__ASSESSED__,__AMOUNT__,
    l.total_milli+(__AMOUNT__),l.total_ms+CAST((__AMOUNT__)*d.dur AS INTEGER),
    CASE WHEN d.day>='__V2_FROM__' THEN 2 ELSE 1 END
  FROM decay_ledger l JOIN decay_due d ON d.track_id=l.track_id AND d.seq=l.seq+1
), decay_totals AS (
  SELECT track_id,MAX(total_milli)*CASE WHEN EXISTS(SELECT 1 FROM settings WHERE key='inactivity_enabled_v1' AND value='false') THEN 0 ELSE 1 END inactivity_milli,MAX(total_ms)*CASE WHEN EXISTS(SELECT 1 FROM settings WHERE key='inactivity_enabled_v1' AND value='false') THEN 0 ELSE 1 END inactivity_ms
  FROM decay_ledger GROUP BY track_id
)
`;

export type InactivityFormula = {
  shortMinutes:number;shortLevelStepPlays:number;shortLevel12:number;shortLevel15:number;shortLevel20:number;
  longLevelStepMinutes:number;longLevel12Minutes:number;longLevel15Minutes:number;longLevel20Minutes:number;
};
export function inactivityCTEs(f:InactivityFormula, options?: { v2From?: string }) {
  const v2From = options?.v2From && /^\d{4}-\d{2}-\d{2}$/.test(options.v2From) ? options.v2From : INACTIVITY_V2_FROM;
  const pc='MAX(0,d.available_milli-l.total_milli)/1000.0';
  const minutes='MAX(0,d.available_ms-l.total_ms)/60000.0';
  const level=`CASE WHEN d.dur<${f.shortMinutes*60} THEN CASE
    WHEN ${pc}>=${f.shortLevel20} THEN 20 WHEN ${pc}>=${f.shortLevel15} THEN 15
    WHEN ${pc}>=${f.shortLevel12} THEN 12 WHEN ${pc}>0 THEN CAST((${pc})/${f.shortLevelStepPlays} AS INTEGER)+1 ELSE 0 END
    ELSE CASE WHEN ${minutes}>=${f.longLevel20Minutes} THEN 20 WHEN ${minutes}>=${f.longLevel15Minutes} THEN 15
    WHEN ${minutes}>=${f.longLevel12Minutes} THEN 12 WHEN ${minutes}>0 THEN CAST((${minutes})/${f.longLevelStepMinutes} AS INTEGER)+1 ELSE 0 END END`;
  const rate=`CASE WHEN (${level})>=20 THEN 700 WHEN (${level})>=15 THEN 600 WHEN (${level})>=12 THEN 500 WHEN (${level})>=10 THEN 400 WHEN (${level})=9 THEN 300 WHEN (${level})=8 THEN 200 WHEN (${level})>=5 THEN 100 ELSE 0 END`;
  const t4=`CASE WHEN d.k<=0 OR d.k>=37 THEN 0 WHEN d.k<=6 THEN 4 WHEN d.k<=12 THEN 3 WHEN d.k<=24 THEN 2 ELSE 1 END`;
  const a4=`CASE WHEN d.active_days<=0 THEN 0 WHEN d.active_days<=4 THEN 1 WHEN d.active_days<=9 THEN 2 WHEN d.active_days<=14 THEN 3 ELSE 4 END`;
  const durMs=`CAST(ROUND(d.dur*1000) AS INTEGER)`;
  const denom=`(16*MAX(600000,${durMs}))`;
  const num=`((${rate})*(${t4})*(${a4})*600000)`;
  const v2Requested=`CASE WHEN d.dur<=0 THEN 0 ELSE CAST((2*${num}+${denom})/(2*${denom}) AS INTEGER) END`;
  const requested=`CASE WHEN d.day>='${v2From}' THEN (${v2Requested}) ELSE (${rate}) END`;
  const capRemain=`MAX(0,CAST(d.available_milli*${INACTIVITY_MAX_DECAY_RATIO} AS INTEGER)-l.total_milli)`;
  const amount=`MAX(0,MIN((${requested}),${capRemain},d.available_milli-l.total_milli,CASE WHEN d.dur>0 THEN (d.available_ms-l.total_ms)/d.dur ELSE 0 END))`;
  const applied=`CASE WHEN EXISTS(SELECT 1 FROM settings WHERE key='inactivity:v1:'||d.track_id||':'||d.day) THEN 0 ELSE ${amount} END`;
  return INACTIVITY_SQL
    .replaceAll('__SHORT_SEC__', String(f.shortMinutes * 60))
    .replaceAll('__MIN_SHORT_MILLI__', String(4 * f.shortLevelStepPlays * 1000))
    .replaceAll('__MIN_LONG_MS__', String(4 * f.longLevelStepMinutes * 60000))
    .replaceAll('__V2_FROM__', v2From)
    .replaceAll('__LEVEL__', level)
    .replaceAll('__BASE__', rate)
    .replaceAll('__ASSESSED__', amount)
    .replaceAll('__AMOUNT__', applied);
}

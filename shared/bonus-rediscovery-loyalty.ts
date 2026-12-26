/**
 * Pure deterministic evaluators for:
 *  - B02 (`track_rediscovery`): +500 milli-plays on first non-Sleep/Read return
 *    after >= 180 VN calendar days with >= 10 verified prior detailed plays.
 *  - B03 (`sustained_loyalty`): +300 milli-plays on first non-Sleep/Read play of
 *    day D inside an active epoch when [D-89..D] has >= 12 distinct VN days,
 *    >= 8 distinct ISO weeks, span >= 60 days, track age >= 90 days, and
 *    cooldown >= 90 calendar days since last milestone (including manual revokes).
 *  - Overlap arbitration when B02 or B03 co-occurs with competing rules.
 */

export const REDISCOVERY_MILLI = 500;
export const REDISCOVERY_MIN_PRIOR_PLAYS = 10;
export const REDISCOVERY_MIN_GAP_DAYS = 180;

export const SUSTAINED_LOYALTY_STEP_DAYS = 30;
export const SUSTAINED_LOYALTY_DAYS_PER_STEP = 8;
export const SUSTAINED_LOYALTY_RECENT_MIN_DAYS = 6;
export const SUSTAINED_LOYALTY_RECENT_MIN_WEEKS = 3;
export const SUSTAINED_LOYALTY_BASE_MILLI = 500;
export const SUSTAINED_LOYALTY_INCREMENT_MILLI = 100;
export const SUSTAINED_LOYALTY_COOLDOWN_DAYS = 30;

export function sustainedLoyaltyTier(milestoneIndex: number) {
  const k = Math.max(1, Math.floor(milestoneIndex));
  const windowDays = SUSTAINED_LOYALTY_STEP_DAYS * k;
  const milli = SUSTAINED_LOYALTY_BASE_MILLI + SUSTAINED_LOYALTY_INCREMENT_MILLI * (k - 1);
  const cumulativeMilli = (k * (2 * SUSTAINED_LOYALTY_BASE_MILLI + SUSTAINED_LOYALTY_INCREMENT_MILLI * (k - 1))) / 2;
  return {
    milestoneIndex: k,
    windowDays,
    minAgeDays: windowDays,
    minDays: SUSTAINED_LOYALTY_DAYS_PER_STEP * k,
    minWeeks: Math.round((windowDays * 8) / 90),
    minSpanDays: 20 * k,
    recentMinDays: SUSTAINED_LOYALTY_RECENT_MIN_DAYS,
    recentMinWeeks: SUSTAINED_LOYALTY_RECENT_MIN_WEEKS,
    milli,
    cumulativeMilli,
  };
}

export type TrackPlaySample = {
  id: number;
  day: string; // YYYY-MM-DD in VN (UTC+7)
  completedAt: number; // unix seconds
  isSleepOrRead: boolean;
};

export type RediscoveryResult =
  | {
      eligible: true;
      milli: number;
      gapDays: number;
      priorCount: number;
      priorPlayId: number;
      priorDay: string;
      returnDay: string;
    }
  | {
      eligible: false;
      reason: 'sleep_or_read' | 'no_prior_play' | 'insufficient_prior_plays' | 'gap_too_short' | 'invalid_date';
      gapDays?: number;
      priorCount?: number;
    };

export type SustainedLoyaltyMilestone = {
  playId: number;
  day: string;
  milestoneIndex: number;
  windowDays: number;
  milli: number;
  cumulativeMilli: number;
  distinctDays: number;
  distinctWeeks: number;
  spanDays: number;
  ageDays: number;
  windowStart: string;
  windowEnd: string;
  nextEligibleDay: string;
  representativePlayIds: number[];
};

const DAY_MS = 86_400_000;

/** Parse YYYY-MM-DD as UTC midnight ms; returns NaN if invalid. */
export function parseCalendarDayMs(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : NaN;
}

/** Exact integer VN calendar day difference: dayA - dayB. */
export function diffCalendarDays(dayA: string, dayB: string): number {
  const a = parseCalendarDayMs(dayA);
  const b = parseCalendarDayMs(dayB);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  return Math.round((a - b) / DAY_MS);
}

/** Shift YYYY-MM-DD by delta calendar days. */
export function shiftCalendarDay(day: string, deltaDays: number): string {
  const ms = parseCalendarDayMs(day);
  if (!Number.isFinite(ms)) return day;
  return new Date(ms + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/** ISO-8601 week key "YYYY-Www" (Monday-start) for a VN calendar day. */
export function isoWeekKey(day: string): string {
  const ms = parseCalendarDayMs(day);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  // ISO week date: Thursday of the current week determines ISO week-year.
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  const thu = new Date(ms + (3 - dow) * DAY_MS);
  const isoYear = thu.getUTCFullYear();
  const jan4 = Date.UTC(isoYear, 0, 4);
  const jan4Dow = (new Date(jan4).getUTCDay() + 6) % 7;
  const week1Mon = jan4 - jan4Dow * DAY_MS;
  const week = Math.floor((ms - week1Mon) / (7 * DAY_MS)) + 1;
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

/**
 * Evaluate B02 (`track_rediscovery`) for `currentPlay` given all verified
 * detailed plays of the same track strictly before `currentPlay` (sorted
 * chronologically by completedAt ASC, id ASC).
 */
export function evaluateRediscovery(
  currentPlay: TrackPlaySample,
  priorPlays: readonly TrackPlaySample[],
): RediscoveryResult {
  if (currentPlay.isSleepOrRead) {
    return { eligible: false, reason: 'sleep_or_read' };
  }
  if (!Number.isFinite(parseCalendarDayMs(currentPlay.day))) {
    return { eligible: false, reason: 'invalid_date' };
  }
  const priorCount = priorPlays.length;
  if (priorCount === 0) {
    return { eligible: false, reason: 'no_prior_play', priorCount: 0 };
  }
  if (priorCount < REDISCOVERY_MIN_PRIOR_PLAYS) {
    return { eligible: false, reason: 'insufficient_prior_plays', priorCount };
  }
  const q = priorPlays[priorCount - 1];
  const gapDays = diffCalendarDays(currentPlay.day, q.day);
  if (!Number.isFinite(gapDays)) {
    return { eligible: false, reason: 'invalid_date', priorCount };
  }
  if (gapDays < REDISCOVERY_MIN_GAP_DAYS) {
    return { eligible: false, reason: 'gap_too_short', gapDays, priorCount };
  }
  return {
    eligible: true,
    milli: REDISCOVERY_MILLI,
    gapDays,
    priorCount,
    priorPlayId: q.id,
    priorDay: q.day,
    returnDay: currentPlay.day,
  };
}

/**
 * Evaluate B03 (`sustained_loyalty`) across all verified plays of one track
 * inside a single active epoch `[enabledFrom, disabledAt)`.
 *
 * `manualRevokedDays` holds VN calendar days (YYYY-MM-DD) where a previously
 * awarded B03 milestone was manually revoked by the user — those days still
 * enforce the 90-day cooldown so revoking does not re-award the next day.
 */
export function evaluateSustainedLoyaltyEpoch(
  epochPlays: readonly TrackPlaySample[],
  addedDay: string | null,
  manualRevokedDays: ReadonlySet<string> = new Set(),
): Map<number, SustainedLoyaltyMilestone> {
  const milestones = new Map<number, SustainedLoyaltyMilestone>();
  if (!addedDay || !Number.isFinite(parseCalendarDayMs(addedDay))) return milestones;

  // Keep only non-Sleep/Read plays, sorted chronologically.
  const normalPlays = epochPlays
    .filter(p => !p.isSleepOrRead && Number.isFinite(parseCalendarDayMs(p.day)))
    .sort((a, b) => a.completedAt - b.completedAt || a.id - b.id);
  if (normalPlays.length === 0) return milestones;

  // Group by VN calendar day; first eligible play of each day is the trigger
  // candidate AND the representative play for that day.
  const firstPlayByDay = new Map<string, TrackPlaySample>();
  const orderedDays: string[] = [];
  for (const p of normalPlays) {
    if (!firstPlayByDay.has(p.day)) {
      firstPlayByDay.set(p.day, p);
      orderedDays.push(p.day);
    }
  }

  const revokedSorted = [...manualRevokedDays]
    .filter(d => Number.isFinite(parseCalendarDayMs(d)))
    .sort();
  const consumedRevoked = new Set<string>();
  let lastMilestoneDay: string | null = null;
  let milestoneCount = 0;

  for (let i = 0; i < orderedDays.length; i++) {
    const D = orderedDays[i];

    // Advance milestoneCount & lastMilestoneDay for any manual-revoked milestone on or before D.
    for (const rDay of revokedSorted) {
      if (rDay <= D && !consumedRevoked.has(rDay)) {
        consumedRevoked.add(rDay);
        milestoneCount += 1;
        if (!lastMilestoneDay || rDay > lastMilestoneDay) {
          lastMilestoneDay = rDay;
        }
      }
    }

    // Cooldown: >= 30 calendar days since last milestone (or manual revoke).
    if (lastMilestoneDay && diffCalendarDays(D, lastMilestoneDay) < SUSTAINED_LOYALTY_COOLDOWN_DAYS) {
      continue;
    }

    const tier = sustainedLoyaltyTier(milestoneCount + 1);

    // Track age: D - addedDay >= 30 * k calendar days.
    const ageDays = diffCalendarDays(D, addedDay);
    if (!Number.isFinite(ageDays) || ageDays < tier.minAgeDays) {
      continue;
    }

    // Sliding window [D - (windowDays - 1), D] inclusive.
    const windowStartBound = shiftCalendarDay(D, -(tier.windowDays - 1));
    const daysInWindow: string[] = [];
    for (let j = i; j >= 0; j--) {
      if (orderedDays[j] < windowStartBound) break;
      daysInWindow.push(orderedDays[j]);
    }
    if (daysInWindow.length < tier.minDays) continue;

    const earliestDay = daysInWindow[daysInWindow.length - 1];
    const spanDays = diffCalendarDays(D, earliestDay);
    if (spanDays < tier.minSpanDays) continue;

    const weeks = new Set<string>();
    for (const d of daysInWindow) {
      const wk = isoWeekKey(d);
      if (wk) weeks.add(wk);
    }
    if (weeks.size < tier.minWeeks) continue;

    // Recent 30-day activity guard: prevent stale carryover from earlier bursts.
    const recentStartBound = shiftCalendarDay(D, -(SUSTAINED_LOYALTY_STEP_DAYS - 1));
    const recentDays: string[] = [];
    for (let j = i; j >= 0; j--) {
      if (orderedDays[j] < recentStartBound) break;
      recentDays.push(orderedDays[j]);
    }
    if (recentDays.length < tier.recentMinDays) continue;
    const recentWeeks = new Set<string>();
    for (const d of recentDays) {
      const wk = isoWeekKey(d);
      if (wk) recentWeeks.add(wk);
    }
    if (recentWeeks.size < tier.recentMinWeeks) continue;

    const trigger = firstPlayByDay.get(D)!;
    const representativePlayIds = daysInWindow
      .slice()
      .reverse()
      .map(d => firstPlayByDay.get(d)!.id);

    milestoneCount += 1;
    milestones.set(trigger.id, {
      playId: trigger.id,
      day: D,
      milestoneIndex: tier.milestoneIndex,
      windowDays: tier.windowDays,
      milli: tier.milli,
      cumulativeMilli: tier.cumulativeMilli,
      distinctDays: daysInWindow.length,
      distinctWeeks: weeks.size,
      spanDays,
      ageDays,
      windowStart: earliestDay,
      windowEnd: D,
      nextEligibleDay: shiftCalendarDay(D, SUSTAINED_LOYALTY_COOLDOWN_DAYS),
      representativePlayIds,
    });
    lastMilestoneDay = D;
  }

  return milestones;
}

export type OverlapCandidate = {
  rule: 'track_rediscovery' | 'sustained_loyalty' | 'intentional_start' | 'era_journey' | 'daily_loyalty';
  milli: number;
};

/**
 * Resolve mutually-exclusive overlap groups ONLY when B02 or B03 is present on
 * the same trigger play. Returns the set of winning rule IDs and excluded rules
 * with their winning counterpart.
 */
export function resolveBonusOverlap(candidates: readonly OverlapCandidate[]): {
  winners: Set<OverlapCandidate['rule']>;
  excluded: Map<OverlapCandidate['rule'], OverlapCandidate['rule']>;
  anomaly: boolean;
} {
  const byRule = new Map(candidates.map(c => [c.rule, c]));
  const winners = new Set<OverlapCandidate['rule']>(byRule.keys());
  const excluded = new Map<OverlapCandidate['rule'], OverlapCandidate['rule']>();

  // B02 and B03 are mathematically impossible on the same play (180d gap vs 90d window).
  if (byRule.has('track_rediscovery') && byRule.has('sustained_loyalty')) {
    winners.delete('track_rediscovery');
    winners.delete('sustained_loyalty');
    return { winners, excluded, anomaly: true };
  }

  // Group 1: B02 competes with intentional_start and era_journey.
  if (byRule.has('track_rediscovery')) {
    const group: OverlapCandidate['rule'][] = ['track_rediscovery', 'era_journey', 'intentional_start'];
    const present = group.filter(r => byRule.has(r)).map(r => byRule.get(r)!);
    if (present.length > 1) {
      // Highest milli wins; tie-breaker prefers track_rediscovery.
      present.sort((a, b) =>
        b.milli - a.milli
        || (a.rule === 'track_rediscovery' ? -1 : b.rule === 'track_rediscovery' ? 1 : 0)
      );
      const top = present[0].rule;
      for (const item of present.slice(1)) {
        winners.delete(item.rule);
        excluded.set(item.rule, top);
      }
    }
  }

  // Group 2: B03 competes with daily_loyalty.
  if (byRule.has('sustained_loyalty') && byRule.has('daily_loyalty')) {
    const b03 = byRule.get('sustained_loyalty')!;
    const dl = byRule.get('daily_loyalty')!;
    const top = b03.milli >= dl.milli ? 'sustained_loyalty' : 'daily_loyalty';
    const loser = top === 'sustained_loyalty' ? 'daily_loyalty' : 'sustained_loyalty';
    winners.delete(loser);
    excluded.set(loser, top);
  }

  return { winners, excluded, anomaly: false };
}

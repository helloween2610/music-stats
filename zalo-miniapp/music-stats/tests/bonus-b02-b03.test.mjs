import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateRediscovery,
  evaluateSustainedLoyaltyEpoch,
  isoWeekKey,
  resolveBonusOverlap,
  shiftCalendarDay,
} from '../../../shared/bonus-rediscovery-loyalty.ts';

const mkPlay = (id, day, { hour = 12, isSleepOrRead = false } = {}) => ({
  id,
  day,
  completedAt: Math.floor(Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`) / 1000) - 7 * 3600,
  isSleepOrRead,
});

const prior10 = (lastDay = '2026-01-01') =>
  Array.from({ length: 10 }, (_, i) => mkPlay(i + 1, shiftCalendarDay(lastDay, -(9 - i))));

// --- B02 Rediscovery (R01..R06) ---

test('R01: 10 prior plays, gap 179/180/365/730 days => 0, +500, +500, +500', () => {
  const base = prior10('2025-01-01');
  assert.equal(evaluateRediscovery(mkPlay(20, shiftCalendarDay('2025-01-01', 179)), base).eligible, false);

  for (const gap of [180, 365, 730]) {
    const res = evaluateRediscovery(mkPlay(21, shiftCalendarDay('2025-01-01', gap)), base);
    assert.equal(res.eligible, true);
    assert.equal(res.milli, 500);
    assert.equal(res.gapDays, gap);
    assert.equal(res.priorCount, 10);
  }
});

test('R02: 9 prior plays with 200-day gap or no prior play => not eligible', () => {
  const only9 = prior10('2025-01-01').slice(1);
  const res9 = evaluateRediscovery(mkPlay(20, shiftCalendarDay('2025-01-01', 200)), only9);
  assert.equal(res9.eligible, false);
  assert.equal(res9.reason, 'insufficient_prior_plays');

  const res0 = evaluateRediscovery(mkPlay(20, '2026-01-01'), []);
  assert.equal(res0.eligible, false);
  assert.equal(res0.reason, 'no_prior_play');
});

test('R03 & R04: second play same day or late play 30d earlier cancels B02', () => {
  const base = prior10('2025-01-01');
  const returnDay = shiftCalendarDay('2025-01-01', 200);
  const firstReturn = mkPlay(20, returnDay, { hour: 10 });
  const secondReturn = mkPlay(21, returnDay, { hour: 14 });
  assert.equal(evaluateRediscovery(firstReturn, base).eligible, true);
  // Second play on same day sees firstReturn as q (gap = 0 days) => ineligible.
  assert.equal(evaluateRediscovery(secondReturn, [...base, firstReturn]).eligible, false);

  // Late-arriving play 30 days before returnDay breaks the 180-day gap => re-evaluation revokes.
  const latePlay = mkPlay(19, shiftCalendarDay(returnDay, -30));
  const reeval = evaluateRediscovery(firstReturn, [...base, latePlay]);
  assert.equal(reeval.eligible, false);
  assert.equal(reeval.gapDays, 30);
});

test('R05: Sleep play 20 days before return resets q => not eligible; Sleep as return play itself => ineligible', () => {
  const base = prior10('2025-01-01');
  const returnDay = shiftCalendarDay('2025-01-01', 200);
  const sleepMid = mkPlay(19, shiftCalendarDay(returnDay, -20), { isSleepOrRead: true });
  const resAfterSleep = evaluateRediscovery(mkPlay(20, returnDay), [...base, sleepMid]);
  assert.equal(resAfterSleep.eligible, false);
  assert.equal(resAfterSleep.gapDays, 20);

  const sleepReturn = evaluateRediscovery(mkPlay(20, returnDay, { isSleepOrRead: true }), base);
  assert.equal(sleepReturn.eligible, false);
  assert.equal(sleepReturn.reason, 'sleep_or_read');
});

// --- B03 Sustained Loyalty (Progressive 30d/60d/90d/120d... +0.5x/+0.6x/+0.7x...) ---

// Milestone 1 (30d): >= 8 days, >= 3 ISO weeks, span >= 20d, age >= 30d, recent 30d >= 6d & >= 3w => +500
const tier1Offsets = [-21, -20, -14, -13, -7, -6, -1, 0];

test('L01 & L02: Milestone 1 (30d) threshold boundaries (7/8 days, 2/3 weeks, 19/20 span, 29/30 age, D-30 vs D-29)', () => {
  const D = '2026-06-01'; // Monday
  const plays = tier1Offsets.map((off, idx) => mkPlay(idx + 1, shiftCalendarDay(D, off)));

  // Exact positive fixture: age=30 => Mốc 1 (+500)
  const ok = evaluateSustainedLoyaltyEpoch(plays, shiftCalendarDay(D, -30));
  assert.equal(ok.size, 1);
  const m = ok.get(8);
  assert.equal(m?.milestoneIndex, 1);
  assert.equal(m?.windowDays, 30);
  assert.equal(m?.milli, 500);
  assert.equal(m?.distinctDays, 8);
  assert.equal(m?.spanDays, 21);

  // Age 29 => 0
  assert.equal(evaluateSustainedLoyaltyEpoch(plays, shiftCalendarDay(D, -29)).size, 0);

  // Span 19 (replace D-21, D-20 with D-19, D-18) => 0
  const span19 = plays.map((p, i) => (i === 0 ? mkPlay(1, shiftCalendarDay(D, -19)) : i === 1 ? mkPlay(2, shiftCalendarDay(D, -18)) : p));
  assert.equal(evaluateSustainedLoyaltyEpoch(span19, shiftCalendarDay(D, -30)).size, 0);

  // Only 7 days => 0
  assert.equal(evaluateSustainedLoyaltyEpoch(plays.slice(1), shiftCalendarDay(D, -30)).size, 0);

  // Only 2 ISO weeks with 8 days and span >= 20 => 0
  // 2026-06-05 is Friday (W23); offsets -25..-22 (Mon..Thu W20) & -3..0 (Tue..Fri W23) => 8 days in 2 ISO weeks
  const D_fri = '2026-06-05';
  const plays2w = [-25, -24, -23, -22, -3, -2, -1, 0].map((off, idx) => mkPlay(idx + 1, shiftCalendarDay(D_fri, off)));
  assert.equal(new Set(plays2w.map(p => isoWeekKey(p.day))).size, 2);
  assert.equal(evaluateSustainedLoyaltyEpoch(plays2w, shiftCalendarDay(D_fri, -30)).size, 0);

  // L02: D-30 is outside [D-29..D], D-29 is inside
  const withD30 = [-30, -20, -14, -13, -7, -6, -1, 0].map((off, idx) => mkPlay(idx + 1, shiftCalendarDay(D, off)));
  assert.equal(evaluateSustainedLoyaltyEpoch(withD30, shiftCalendarDay(D, -60)).size, 0);
  const withD29 = [-29, -20, -14, -13, -7, -6, -1, 0].map((off, idx) => mkPlay(idx + 1, shiftCalendarDay(D, off)));
  assert.equal(evaluateSustainedLoyaltyEpoch(withD29, shiftCalendarDay(D, -60)).size, 1);
});

test('L03: 8 days where 1 day has only Read => only 7 eligible days => 0', () => {
  const D = '2026-06-01';
  const plays = tier1Offsets.map((off, idx) =>
    mkPlay(idx + 1, shiftCalendarDay(D, off), { isSleepOrRead: idx === 1 }),
  );
  assert.equal(evaluateSustainedLoyaltyEpoch(plays, shiftCalendarDay(D, -30)).size, 0);
});

test('L04: ISO week key does not split a year-crossing week (Dec 29 .. Jan 4)', () => {
  // 2025-12-29 (Mon) .. 2026-01-04 (Sun) are all 2026-W01
  assert.equal(isoWeekKey('2025-12-29'), '2026-W01');
  assert.equal(isoWeekKey('2025-12-31'), '2026-W01');
  assert.equal(isoWeekKey('2026-01-01'), '2026-W01');
  assert.equal(isoWeekKey('2026-01-04'), '2026-W01');
  assert.equal(isoWeekKey('2026-01-05'), '2026-W02');
});

test('L05 & progressive unbounded escalation: Mốc 1 (30d +0.5x) -> Mốc 2 (60d +0.6x) -> Mốc 3 (90d +0.7x) -> Mốc 4 (120d +0.8x) + recent-30d guard & manual revoke', () => {
  // Steady listening: every 3 days for 150 days (10 days per 30d window >= 8d/step & >= 6d recent)
  const start = '2026-01-01';
  const steadyPlays = [];
  let pid = 1;
  for (let d = 0; d <= 150; d += 3) {
    steadyPlays.push(mkPlay(pid++, shiftCalendarDay(start, d)));
  }
  const res = evaluateSustainedLoyaltyEpoch(steadyPlays, '2025-01-01');
  const list = [...res.values()];
  assert.ok(list.length >= 4);
  assert.equal(list[0].milestoneIndex, 1);
  assert.equal(list[0].windowDays, 30);
  assert.equal(list[0].milli, 500);
  assert.equal(list[0].cumulativeMilli, 500);
  assert.equal(list[1].milestoneIndex, 2);
  assert.equal(list[1].windowDays, 60);
  assert.equal(list[1].milli, 600);
  assert.equal(list[1].cumulativeMilli, 1100);
  assert.equal(list[2].milestoneIndex, 3);
  assert.equal(list[2].windowDays, 90);
  assert.equal(list[2].milli, 700);
  assert.equal(list[2].cumulativeMilli, 1800);
  assert.equal(list[3].milestoneIndex, 4);
  assert.equal(list[3].windowDays, 120);
  assert.equal(list[3].milli, 800);
  assert.equal(list[3].cumulativeMilli, 2600);

  // Recent 30-day guard: 20 plays in month 1, only 3 plays in month 2 => Mốc 1 fires, Mốc 2 does NOT fire
  const burstPlays = [];
  let bpid = 1;
  for (let d = 0; d < 25; d++) burstPlays.push(mkPlay(bpid++, shiftCalendarDay(start, d)));
  burstPlays.push(mkPlay(bpid++, shiftCalendarDay(start, 40)));
  burstPlays.push(mkPlay(bpid++, shiftCalendarDay(start, 48)));
  burstPlays.push(mkPlay(bpid++, shiftCalendarDay(start, 56)));
  const burstRes = evaluateSustainedLoyaltyEpoch(burstPlays, '2025-01-01');
  assert.equal(burstRes.size, 1);

  // Manual revoke on Mốc 1 day consumes Mốc 1 and blocks next-day re-award
  const m1Day = list[0].day;
  const nextDayPlay = mkPlay(9999, shiftCalendarDay(m1Day, 1));
  const resRevoked = evaluateSustainedLoyaltyEpoch([...steadyPlays, nextDayPlay], '2025-01-01', new Set([m1Day]));
  assert.equal(resRevoked.has(9999), false);
});

// --- Overlap Arbitration (X02, X03) ---

test('X02 & X03: B02 beats/ties Era Journey & Intentional Start; B03 beats Daily Loyalty & stacks with Intentional Start', () => {
  const tie = resolveBonusOverlap([
    { rule: 'track_rediscovery', milli: 500 },
    { rule: 'era_journey', milli: 500 },
    { rule: 'intentional_start', milli: 500 },
  ]);
  assert.equal(tie.anomaly, false);
  assert.deepEqual([...tie.winners], ['track_rediscovery']);
  assert.equal(tie.excluded.get('era_journey'), 'track_rediscovery');
  assert.equal(tie.excluded.get('intentional_start'), 'track_rediscovery');

  // Legacy +1000 Era Journey policy beats B02 +500
  const legacyEra = resolveBonusOverlap([
    { rule: 'track_rediscovery', milli: 500 },
    { rule: 'era_journey', milli: 1000 },
  ]);
  assert.deepEqual([...legacyEra.winners], ['era_journey']);
  assert.equal(legacyEra.excluded.get('track_rediscovery'), 'era_journey');

  // B03 (+300) + Daily Loyalty (+100) + Intentional Start (+500) => B03 & Intentional Start win (800 total), Daily Loyalty excluded
  const b03Stack = resolveBonusOverlap([
    { rule: 'sustained_loyalty', milli: 300 },
    { rule: 'daily_loyalty', milli: 100 },
    { rule: 'intentional_start', milli: 500 },
  ]);
  assert.equal(b03Stack.anomaly, false);
  assert.equal(b03Stack.winners.has('sustained_loyalty'), true);
  assert.equal(b03Stack.winners.has('intentional_start'), true);
  assert.equal(b03Stack.winners.has('daily_loyalty'), false);
  assert.equal(b03Stack.excluded.get('daily_loyalty'), 'sustained_loyalty');

  // Impossible B02 + B03 together => anomaly
  const impossible = resolveBonusOverlap([
    { rule: 'track_rediscovery', milli: 500 },
    { rule: 'sustained_loyalty', milli: 300 },
  ]);
  assert.equal(impossible.anomaly, true);
  assert.equal(impossible.winners.size, 0);
});

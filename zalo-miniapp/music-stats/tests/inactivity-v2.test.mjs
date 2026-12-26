import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { computeInactivityV2, inactivityCTEs } from '../../../shared/inactivity-ranking.ts';

const DEFAULT_FORMULA = {
  shortMinutes: 6,
  shortLevelStepPlays: 10,
  shortLevel12: 100,
  shortLevel15: 120,
  shortLevel20: 150,
  longLevelStepMinutes: 60,
  longLevel12Minutes: 600,
  longLevel15Minutes: 720,
  longLevel20Minutes: 900,
};

function daysBetween(startIso, endIso) {
  const out = [];
  let cur = Date.parse(`${startIso}T00:00:00Z`);
  const end = Date.parse(`${endIso}T00:00:00Z`);
  while (cur < end) {
    out.push(new Date(cur).toISOString().slice(0, 10));
    cur += 86_400_000;
  }
  return out;
}

function runV2Sql({
  dur = 600,
  baseline = 200,
  weight = 1.0,
  startDay = '2027-01-01',
  endDay = '2030-06-01',
  plays = [],
  globalDays = null,
  revokedDays = [],
  v2From = '2026-06-01',
}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE decay_tracks(track_id TEXT, dur REAL, weight REAL, baseline INTEGER, start_day TEXT, end_day TEXT);
    CREATE TABLE decay_activity(track_id TEXT, day TEXT, milli INTEGER, duration_ms INTEGER, is_play INTEGER);
    CREATE TABLE decay_global_days(day TEXT PRIMARY KEY);
  `);
  db.prepare('INSERT INTO decay_tracks VALUES (?,?,?,?,?,?)').run('t1', dur, weight, baseline, startDay, endDay);
  // Seed 5 plays at startDay when no explicit anchor burst plays are supplied so default grace = 1 month
  if (!plays.some(p => p.day <= startDay)) {
    for (let i = 0; i < 5; i++) {
      db.prepare('INSERT INTO decay_activity VALUES (?,?,?,?,?)').run('t1', startDay, 0, 0, 1);
    }
  }
  for (const p of plays) {
    db.prepare('INSERT INTO decay_activity VALUES (?,?,?,?,?)').run('t1', p.day, p.milli ?? 1000, (p.milli ?? 1000) * dur, p.isPlay ?? 1);
  }
  const gDays = globalDays ?? daysBetween(startDay, endDay);
  const insG = db.prepare('INSERT OR IGNORE INTO decay_global_days VALUES (?)');
  for (const d of gDays) insG.run(d);
  for (const rd of revokedDays) {
    db.prepare('INSERT INTO settings VALUES (?,?)').run(`inactivity:v1:t1:${rd}`, JSON.stringify({ revokedAt: '2027-05-01T00:00:00Z' }));
  }
  const sql = `WITH RECURSIVE ${inactivityCTEs(DEFAULT_FORMULA, { v2From })}
    SELECT seq, day, anchor, prev_day, k, active_days, level, base_milli, assessed_milli, amount_milli, total_milli, total_ms, policy_version
    FROM decay_ledger WHERE seq > 0 ORDER BY seq`;
  return db.prepare(sql).all();
}

test('§7.1 Arithmetic fixtures: all 13 spec cases match exact integer half-up rounding', () => {
  const cases = [
    [700, 1, 600, 15, 1000, 0],
    [700, 2, 600, 15, 1000, 700],
    [700, 8, 900, 20, 1000, 350],
    [700, 8, 900, 8, 1000, 175],
    [700, 8, 900, 10, 1000, 263],
    [700, 8, 900, 1, 1000, 88],
    [400, 13, 1200, 5, 1000, 50],
    [600, 25, 900, 10, 1000, 75],
    [700, 36, 600, 15, 1000, 175],
    [700, 37, 600, 15, 1000, 0],
    [700, 2, 600, 0, 1000, 0],
    [700, 2, 600, 15, 250, 250],
    [100, 25, 600, 1, 1000, 6],
  ];
  for (const [B, k, s, n, avail, expected] of cases) {
    const res = computeInactivityV2({ baseMilli: B, periodIndex: k, durationSeconds: s, activeDays: n, availableMilli: avail });
    assert.equal(res.appliedMilli, expected, `Failed fixture B=${B} k=${k} s=${s} n=${n} avail=${avail}`);
  }
});

test('§4 Cumulative simulation table: 10m / 15m / 20m tracks at Lv20 over 6, 12, 24, 36, 60 periods match SQL CTE', () => {
  // Always Lv20 (baseline = 500 plays = 5000+ min), >=15 active days/period
  for (const [dur, expectedByK] of [
    [600, { 6: 3500, 12: 6650, 24: 10850, 36: 12950 }],
    [900, { 6: 2335, 12: 4435, 24: 7231, 36: 8635 }],
    [1200, { 6: 1750, 12: 3328, 24: 5428, 36: 6484 }],
  ]) {
    const rows = runV2Sql({ dur, baseline: 500, startDay: '2027-01-10', endDay: '2032-06-10' });
    // Stops at k=36 (no k>=37 rows!)
    assert.equal(rows[rows.length - 1].k, 36);
    assert.equal(rows.length, 35); // k=2..36
    for (const [kStr, expectedTotal] of Object.entries(expectedByK)) {
      const row = rows.find(r => r.k === Number(kStr));
      assert.equal(row?.total_milli, expectedTotal, `dur=${dur} k=${kStr}`);
    }
  }
});

test('§7.2 Integration: leap year 2028-01-31, half-open [prev, due), zero activity, revoke persistence, effectiveFrom split, 0s track', () => {
  // 1. Leap year 2028-01-31 -> 2028-02-29 exempt -> 2028-03-31 period 2, A counts [2028-02-29, 2028-03-31)
  // Put 10 global active days inside [2028-02-29..2028-03-30], plus 1 on 2028-03-31 (must NOT be counted in period 2)
  const leapGlobal = [
    '2028-02-29', '2028-03-01', '2028-03-02', '2028-03-03', '2028-03-04',
    '2028-03-05', '2028-03-06', '2028-03-07', '2028-03-08', '2028-03-09',
    '2028-03-31', // excluded by half-open [prev, due)
  ];
  const leap = runV2Sql({ dur: 600, baseline: 200, startDay: '2028-01-31', endDay: '2028-03-31', globalDays: leapGlobal });
  assert.equal(leap.length, 1);
  assert.equal(leap[0].prev_day, '2028-02-29');
  assert.equal(leap[0].day, '2028-03-31');
  assert.equal(leap[0].active_days, 10); // A = 0.75 => 700 * 0.75 = 525
  assert.equal(leap[0].amount_milli, 525);

  // 2. Zero active days => 0 deduction (no catch-up in next period)
  const zeroAct = runV2Sql({ dur: 600, baseline: 200, startDay: '2027-01-10', endDay: '2027-03-10', globalDays: [] });
  assert.equal(zeroAct[0].active_days, 0);
  assert.equal(zeroAct[0].amount_milli, 0);

  // 3. Revoked period stays 0 across v2
  const rev = runV2Sql({ dur: 600, baseline: 200, startDay: '2027-01-10', endDay: '2027-04-10', revokedDays: ['2027-03-10'] });
  assert.equal(rev[0].day, '2027-03-10');
  assert.equal(rev[0].amount_milli, 0);
  assert.equal(rev[1].day, '2027-04-10');
  assert.equal(rev[1].amount_milli, 700);

  // 4. effectiveFrom split: period before effectiveFrom uses v1 (700), period on/after uses v2 (e.g. 15m track -> 467)
  const split = runV2Sql({ dur: 900, baseline: 200, startDay: '2026-06-01', endDay: '2026-10-01', v2From: '2026-09-01' });
  const pAug = split.find(r => r.day === '2026-08-01');
  const pSep = split.find(r => r.day === '2026-09-01');
  assert.equal(pAug?.policy_version, 1);
  assert.equal(pAug?.amount_milli, 700);
  assert.equal(pSep?.policy_version, 2);
  assert.equal(pSep?.amount_milli, 467);

  // 5. 0s track (pending_duration): no divide-by-zero, 0 deducted
  const zeroDur = runV2Sql({ dur: 0, baseline: 200, startDay: '2027-01-10', endDay: '2027-03-10' });
  assert.equal(zeroDur[0].amount_milli, 0);

  // 6. Sleep play on due day resets clock & exempts next periods (1 play in 30d -> grace = 3 months -> first due at k=4)
  const sleepReset = runV2Sql({
    dur: 600, baseline: 200, startDay: '2027-01-10', endDay: '2027-07-10',
    plays: [{ day: '2027-03-10', milli: 300, isPlay: 1 }],
  });
  assert.equal(sleepReset.length, 1);
  assert.equal(sleepReset[0].day, '2027-07-10');
  assert.equal(sleepReset[0].k, 4);

  // 7. Max Decay Cap = 10%: 60-play 15m track (900m = Lv20, 10% cap = 6000 milli < 8635 uncapped) stops at 6000
  const capped = runV2Sql({ dur: 900, baseline: 60, startDay: '2027-01-10', endDay: '2031-01-10' });
  const maxTotal = Math.max(...capped.map(r => Number(r.total_milli)));
  assert.equal(maxTotal, 6000);
  assert.equal(capped[capped.length - 1].amount_milli, 0);

  // 8. Adaptive grace periods: >=10 plays -> 0m grace (k=1), 2-3 plays -> 2m grace (k=3), <=1 play -> 3m grace (k=4)
  const burst10 = Array.from({ length: 10 }, () => ({ day: '2027-01-10', milli: 0, isPlay: 1 }));
  const r0 = runV2Sql({ dur: 600, baseline: 200, startDay: '2027-01-10', endDay: '2027-02-10', plays: burst10 });
  assert.equal(r0.length, 1);
  assert.equal(r0[0].k, 1);
  assert.equal(r0[0].amount_milli, 700);

  const sparse2 = [{ day: '2027-01-10', milli: 0, isPlay: 1 }, { day: '2027-01-05', milli: 0, isPlay: 1 }];
  const r2 = runV2Sql({ dur: 600, baseline: 200, startDay: '2027-01-10', endDay: '2027-04-10', plays: sparse2 });
  assert.equal(r2.length, 1);
  assert.equal(r2[0].k, 3);
});

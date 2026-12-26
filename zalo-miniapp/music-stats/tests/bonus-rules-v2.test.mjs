import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { sleepCreditMilli, normalizeSleepContext } from '../../../shared/sleep-listening.ts';
import { inactivityCTEs } from '../../../shared/inactivity-ranking.ts';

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

test('Sleep 3/5, Read and Work position credits + fallbacks', () => {
  assert.deepEqual([1, 2, 3, 4].map(p => sleepCreditMilli(3, 'sleep', p)), [500, 300, 100, 100]);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(p => sleepCreditMilli(5, 'sleep', p)), [400, 300, 100, 100, 100, 100]);
  assert.deepEqual([1, 2, 3, 4, 5].map(p => sleepCreditMilli(10, 'read', p)), [700, 600, 500, 500, 500]);
  assert.deepEqual([1, 2, 3, 4, 5].map(p => sleepCreditMilli(10, 'work', p)), [500, 400, 300, 300, 300]);
  assert.equal(sleepCreditMilli(3, 'sleep'), 300);
  assert.equal(sleepCreditMilli(5, 'sleep'), 200);
  assert.equal(sleepCreditMilli(7, 'sleep', 1), 100);
  assert.equal(sleepCreditMilli(10, 'read'), 600);
  assert.equal(sleepCreditMilli(10, 'work'), 400);
  const ctx = normalizeSleepContext({ sessionId: 'sleep:12345678', queueCount: 3, activatedAt: 1700000000, sessionPosition: 2 });
  assert.equal(ctx?.sessionPosition, 2);
  const workCtx = normalizeSleepContext({ sessionId: 'sleep:12345678', queueCount: 8, activatedAt: 1700000000, mode: 'work', sessionPosition: 3 });
  assert.equal(workCtx?.mode, 'work');
  assert.equal(workCtx?.sessionPosition, 3);
});

function runInactivitySql({ dur = 240, baseline = 95, dateAdded = '2026-01-01', startDay = '2027-01-31', endDay = '2027-06-30', plays = [], v2From = '2099-01-01' }) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE decay_tracks(track_id TEXT, dur INTEGER, weight REAL, baseline INTEGER, start_day TEXT, end_day TEXT);
    CREATE TABLE decay_activity(track_id TEXT, day TEXT, milli INTEGER, duration_ms INTEGER, is_play INTEGER);
    CREATE TABLE decay_global_days(day TEXT PRIMARY KEY);
  `);
  db.prepare('INSERT INTO decay_tracks VALUES (?,?,?,?,?,?)').run('t1', dur, 1.0, baseline, startDay, endDay);
  // Seed 5 plays in the 30d window ending at startDay so adaptive grace = 1 month (matches baseline 1-month grace test)
  for (let i = 0; i < 5; i++) {
    db.prepare('INSERT INTO decay_activity VALUES (?,?,?,?,?)').run('t1', startDay, 0, 0, 1);
  }
  for (const p of plays) {
    db.prepare('INSERT INTO decay_activity VALUES (?,?,?,?,?)').run('t1', p.day, p.milli ?? 1000, (p.milli ?? 1000) * dur, p.isPlay ?? 1);
  }
  const sql = `WITH RECURSIVE ${inactivityCTEs(DEFAULT_FORMULA, { v2From })}
    SELECT seq, day, level, assessed_milli, amount_milli, total_milli
    FROM decay_ledger WHERE seq > 0 ORDER BY seq`;
  return db.prepare(sql).all();
}

test('Inactivity: exempts 1st period, clamps month end, resets on due day, uses new level rates', () => {
  // Anchor 2027-01-31 -> 2027-02-28 exempt -> 2027-03-31 first deduction (Lv10 = 400)
  const rows = runInactivitySql({ baseline: 95, startDay: '2027-01-31', endDay: '2027-04-30' });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].day, '2027-03-31');
  assert.equal(rows[0].level, 10);
  assert.equal(rows[0].amount_milli, 400);
  assert.equal(rows[1].day, '2027-04-30');
  assert.equal(rows[1].amount_milli, 400);

  // Leap year 2028-01-31 -> 2028-02-29 exempt -> 2028-03-31 first deduction
  const leap = runInactivitySql({ baseline: 155, startDay: '2028-01-31', endDay: '2028-03-31' });
  assert.equal(leap.length, 1);
  assert.equal(leap[0].day, '2028-03-31');
  assert.equal(leap[0].level, 20);
  assert.equal(leap[0].amount_milli, 700);

  // Replay on due day 2027-03-31 (1 play -> 3-month adaptive grace) -> resets clock, first deducted 2027-07-31
  const replay = runInactivitySql({
    baseline: 125,
    startDay: '2027-01-31',
    endDay: '2027-08-01',
    plays: [{ day: '2027-03-31', milli: 1000, isPlay: 1 }],
  });
  assert.equal(replay.length, 1);
  assert.equal(replay[0].day, '2027-07-31');
  assert.equal(replay[0].level, 15);
  assert.equal(replay[0].amount_milli, 600);

  // Lv12 = 500
  const lv12 = runInactivitySql({ baseline: 105, startDay: '2027-01-10', endDay: '2027-03-10' });
  assert.equal(lv12[0].level, 12);
  assert.equal(lv12[0].amount_milli, 500);
});

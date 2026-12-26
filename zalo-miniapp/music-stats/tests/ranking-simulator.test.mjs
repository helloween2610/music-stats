import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFICIAL_SIMULATOR_SCENARIO,
  runRankingSimulation,
} from '../../../shared/ranking-simulator.ts';

function makeTrack(id, rank, opts = {}) {
  const dur = opts.durationSeconds ?? 240;
  const raw = opts.rawPlays ?? 50;
  const bonusByRule = opts.bonusByRule ?? {};
  const bonus = Object.values(bonusByRule).reduce((a, b) => a + b, 0);
  const inact = opts.inactivityPlays ?? 0;
  const sleep = opts.sleepPlays ?? 0;
  const weight = opts.rankWeight ?? 1;
  return {
    trackId: id,
    title: `Song ${id}`,
    artist: 'Band',
    durationSeconds: dur,
    officialRank: rank,
    rawPlays: raw,
    bonusPlays: bonus,
    bonusByRule,
    inactivityPlays: inact,
    sleepPlays: sleep,
    rankWeight: weight,
    rawDurationMs: raw * dur * 1000,
    bonusDurationMs: bonus * dur * 1000,
    inactivityDurationMs: inact * dur * 1000,
    sleepDurationMs: sleep * dur * 1000,
    effectiveLogMs: (raw + bonus) * dur * 1000,
    sleepLogMs: sleep * dur * 1000,
    daysSinceLastPlay: opts.daysSinceLastPlay ?? 5,
  };
}

test('F68 acceptance: unchanged official parameters produce 0 rank differences and never mutate input', () => {
  const tracks = [
    makeTrack('t1', 1, { rawPlays: 100, bonusByRule: { discovery_streak: 5 } }),
    makeTrack('t2', 2, { rawPlays: 80, bonusByRule: { sustained_loyalty: 4 } }),
    makeTrack('t3', 3, { rawPlays: 60, inactivityPlays: 10 }),
  ];
  const snapshotBefore = JSON.stringify(tracks);

  const res = runRankingSimulation(tracks, OFFICIAL_SIMULATOR_SCENARIO);
  assert.equal(res.movedCount, 0);
  assert.equal(res.enteredTop100Count, 0);
  assert.equal(res.exitedTop100Count, 0);
  assert.equal(JSON.stringify(tracks), snapshotBefore);
});

test('F68 acceptance: disabling one rule removes only that rule; #101 enters Top 100; Raw uses strictly R', () => {
  // Build 101 tracks: #1..#99 have 200..102 raw plays, #100 has 40 raw + 15 discovery_streak, #101 has 48 raw
  const tracks = [];
  for (let i = 1; i <= 99; i++) {
    tracks.push(makeTrack(`t${i}`, i, { rawPlays: 220 - i }));
  }
  tracks.push(makeTrack('t100', 100, { rawPlays: 40, bonusByRule: { discovery_streak: 15, sustained_loyalty: 2 } }));
  tracks.push(makeTrack('t101', 101, { rawPlays: 48, inactivityPlays: 0 }));

  // Disabling ONLY discovery_streak drops t100 from 57 -> 42 (keeps sustained_loyalty=2), so t101 (48) enters Top 100!
  const sim = runRankingSimulation(tracks, {
    ...OFFICIAL_SIMULATOR_SCENARIO,
    disabledBonusRules: ['discovery_streak'],
  });

  const row100 = sim.rows.find(r => r.trackId === 't100');
  const row101 = sim.rows.find(r => r.trackId === 't101');
  assert.equal(row100.after.B, 2);
  assert.equal(row100.exitedTop100, true);
  assert.equal(row101.enteredTop100, true);
  assert.equal(row101.newRank, 100);

  // Raw mode uses strictly R (B=0, I=0, C=0)
  const rawSim = runRankingSimulation(tracks, {
    ...OFFICIAL_SIMULATOR_SCENARIO,
    rawOnly: true,
  });
  assert.equal(rawSim.totalsAfter.B, 0);
  assert.equal(rawSim.totalsAfter.I, 0);
  assert.equal(rawSim.totalsAfter.C, 0);
  assert.equal(rawSim.totalsAfter.E, rawSim.totalsAfter.R);
});

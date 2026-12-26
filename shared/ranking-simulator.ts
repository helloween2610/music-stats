export const RANKING_SIMULATOR_FORMULA_VERSION = 'f68-ranking-simulator-v1';

export interface SimulatorFormula {
  eligibilityPlays: number;
  shortMinutes: number;
  shortLevelStepPlays: number;
  shortLevel12: number;
  shortLevel15: number;
  shortLevel20: number;
  longLevelStepMinutes: number;
  longLevel12Minutes: number;
  longLevel15Minutes: number;
  longLevel20Minutes: number;
  levelScoreBase: number;
}

export const DEFAULT_SIMULATOR_FORMULA: SimulatorFormula = {
  eligibilityPlays: 3,
  shortMinutes: 6,
  shortLevelStepPlays: 10,
  shortLevel12: 100,
  shortLevel15: 120,
  shortLevel20: 150,
  longLevelStepMinutes: 60,
  longLevel12Minutes: 600,
  longLevel15Minutes: 720,
  longLevel20Minutes: 900,
  levelScoreBase: 10000,
};

export interface SimulatorTrackInput {
  trackId: string;
  title: string;
  artist: string;
  durationSeconds: number;
  officialRank: number;
  rawPlays: number;
  bonusPlays: number;
  bonusByRule: Record<string, number>; // ruleId -> bonus plays (in plays)
  inactivityPlays: number;
  sleepPlays: number; // total sleep/work/read reduction in plays
  rankWeight: number; // 0..1 (Nghe kèm)
  rawDurationMs: number;
  bonusDurationMs: number;
  inactivityDurationMs: number;
  sleepDurationMs: number;
  effectiveLogMs: number;
  sleepLogMs: number;
  daysSinceLastPlay: number | null;
}

export interface SimulatorScenario {
  rawOnly: boolean;
  disableAllBonus: boolean;
  disabledBonusRules: string[];
  bonusCapPct: number; // 0..100 (100 = no extra cap)
  disableInactivity: boolean;
  sleepReductionScale: number; // 0..1 (1 = official, 0 = ignore sleep/work/read)
  ignoreRankWeight: boolean;
}

export const OFFICIAL_SIMULATOR_SCENARIO: SimulatorScenario = {
  rawOnly: false,
  disableAllBonus: false,
  disabledBonusRules: [],
  bonusCapPct: 100,
  disableInactivity: false,
  sleepReductionScale: 1,
  ignoreRankWeight: false,
};

export interface SimulatorFiveColumns {
  R: number; // raw plays
  B: number; // bonus plays
  I: number; // inactivity deduction
  C: number; // coefficient reduction (sleep/work/read + rank_weight)
  E: number; // effective ranked plays
}

export interface SimulatorRowResult {
  trackId: string;
  title: string;
  artist: string;
  durationSeconds: number;
  daysSinceLastPlay: number | null;
  oldRank: number;
  newRank: number;
  delta: number; // oldRank - newRank (>0 rose, <0 fell)
  enteredTop100: boolean;
  exitedTop100: boolean;
  before: SimulatorFiveColumns;
  after: SimulatorFiveColumns;
}

export interface SimulatorResult {
  formulaVersion: string;
  baselineMismatches: number;
  totalTracks: number;
  movedCount: number;
  enteredTop100Count: number;
  exitedTop100Count: number;
  longFormAvgDelta: number | null; // tracks with durationSeconds > 600 in Top 100
  dormantAvgDelta: number | null; // tracks with daysSinceLastPlay >= 180 in Top 100
  totalsBefore: SimulatorFiveColumns;
  totalsAfter: SimulatorFiveColumns;
  rows: SimulatorRowResult[];
}

function computeLevel(
  durSec: number,
  rankPc: number,
  rankTs: number,
  f: SimulatorFormula,
): number | null {
  if (durSec < f.shortMinutes * 60) {
    if (rankPc >= f.shortLevel20) return 20;
    if (rankPc >= f.shortLevel15) return 15;
    if (rankPc >= f.shortLevel12) return 12;
    if (rankPc > 0) return Math.floor(rankPc / f.shortLevelStepPlays) + 1;
    return null;
  }
  if (rankTs >= f.longLevel20Minutes) return 20;
  if (rankTs >= f.longLevel15Minutes) return 15;
  if (rankTs >= f.longLevel12Minutes) return 12;
  if (rankTs > 0) return Math.floor(rankTs / f.longLevelStepMinutes) + 1;
  return null;
}

interface EvalTrack {
  input: SimulatorTrackInput;
  cols: SimulatorFiveColumns;
  pc: number;
  rankPc: number;
  rankTs: number;
  rankTsLog: number;
  level: number;
  score: number;
}

function evaluateUniverse(
  tracks: SimulatorTrackInput[],
  scenario: SimulatorScenario,
  formula: SimulatorFormula,
): Map<string, { rank: number; cols: SimulatorFiveColumns }> {
  const disabledSet = new Set(scenario.disabledBonusRules || []);
  const capPct = Math.max(0, Math.min(100, Number(scenario.bonusCapPct ?? 100)));
  const sleepScale = scenario.rawOnly
    ? 0
    : Math.max(0, Math.min(1, Number(scenario.sleepReductionScale ?? 1)));

  const evaluated: EvalTrack[] = [];

  for (const t of tracks) {
    const R = Math.max(0, Number(t.rawPlays || 0));

    // Bonus plays B
    let B = 0;
    if (!scenario.rawOnly && !scenario.disableAllBonus) {
      let removedBonus = 0;
      if (disabledSet.size > 0 && t.bonusByRule) {
        for (const [ruleId, val] of Object.entries(t.bonusByRule)) {
          if (disabledSet.has(ruleId)) removedBonus += Math.max(0, Number(val || 0));
        }
      }
      B = Math.max(0, Number(t.bonusPlays || 0) - removedBonus);
      if (capPct < 100) {
        B = Math.min(B, R * (capPct / 100));
      }
    }

    const pc = R + B;
    if (pc < formula.eligibilityPlays && R < formula.eligibilityPlays) {
      // Keep track in universe at bottom if it was originally ranked, or compute with low score
    }

    const I = scenario.rawOnly || scenario.disableInactivity ? 0 : Math.max(0, Number(t.inactivityPlays || 0));
    const sleepP = Math.max(0, Number(t.sleepPlays || 0)) * sleepScale;
    const weight = scenario.rawOnly || scenario.ignoreRankWeight ? 1 : Math.max(0, Math.min(1, Number(t.rankWeight ?? 1)));

    const afterSleep = Math.max(0, pc - sleepP);
    const afterWeight = afterSleep * weight;
    const E = Math.max(0, afterWeight - I);
    const C = Math.max(0, pc - afterWeight);

    // Duration scaling consistent with allTimeSql
    const bonusDurRatio = t.bonusPlays > 0 ? B / t.bonusPlays : 0;
    const bonusMs = Math.max(0, Number(t.bonusDurationMs || 0)) * bonusDurRatio;
    const effectiveMs = Math.max(0, Number(t.rawDurationMs || 0)) + bonusMs;
    const sleepMs = Math.max(0, Number(t.sleepDurationMs || 0)) * sleepScale;
    const inactMs = scenario.rawOnly || scenario.disableInactivity ? 0 : Math.max(0, Number(t.inactivityDurationMs || 0));
    const rankTs = Math.max(0, (effectiveMs - sleepMs) * weight - inactMs) / 60000;
    const rankTsLog = Math.max(0, (Math.max(0, Number(t.effectiveLogMs || 0)) - Math.max(0, Number(t.sleepLogMs || 0)) * sleepScale) * weight) / 60000;

    const lv = computeLevel(t.durationSeconds, E, rankTs, formula) ?? 0;

    evaluated.push({
      input: t,
      cols: { R, B, I, C, E },
      pc,
      rankPc: E,
      rankTs,
      rankTsLog,
      level: lv,
      score: 0,
    });
  }

  // Group by level and compute RANK() OVER (PARTITION BY lv ORDER BY rank_ts ASC)
  const byLevel = new Map<number, EvalTrack[]>();
  for (const item of evaluated) {
    let arr = byLevel.get(item.level);
    if (!arr) {
      arr = [];
      byLevel.set(item.level, arr);
    }
    arr.push(item);
  }
  for (const [lv, arr] of byLevel.entries()) {
    arr.sort((a, b) => a.rankTs - b.rankTs);
    let rankPos = 1;
    for (let i = 0; i < arr.length; i++) {
      if (i > 0 && Math.abs(arr[i].rankTs - arr[i - 1].rankTs) > 1e-9) {
        rankPos = i + 1;
      }
      arr[i].score = lv * formula.levelScoreBase + rankPos;
    }
  }

  // Final sort: score DESC, rank_ts_log DESC, pc DESC, dur DESC, officialRank ASC
  evaluated.sort(
    (a, b) =>
      b.score - a.score ||
      b.rankTsLog - a.rankTsLog ||
      b.pc - a.pc ||
      b.input.durationSeconds - a.input.durationSeconds ||
      a.input.officialRank - b.input.officialRank,
  );

  const out = new Map<string, { rank: number; cols: SimulatorFiveColumns }>();
  for (let i = 0; i < evaluated.length; i++) {
    out.set(evaluated[i].input.trackId, {
      rank: i + 1,
      cols: evaluated[i].cols,
    });
  }
  return out;
}

function isOfficialScenario(s: SimulatorScenario): boolean {
  return (
    !s.rawOnly &&
    !s.disableAllBonus &&
    (!s.disabledBonusRules || s.disabledBonusRules.length === 0) &&
    Number(s.bonusCapPct ?? 100) >= 100 &&
    !s.disableInactivity &&
    Math.abs(Number(s.sleepReductionScale ?? 1) - 1) < 1e-9 &&
    !s.ignoreRankWeight
  );
}

export function runRankingSimulation(
  tracks: SimulatorTrackInput[],
  scenario: SimulatorScenario,
  formula: SimulatorFormula = DEFAULT_SIMULATOR_FORMULA,
): SimulatorResult {
  const baseline = evaluateUniverse(tracks, OFFICIAL_SIMULATOR_SCENARIO, formula);
  const simulated = isOfficialScenario(scenario)
    ? baseline
    : evaluateUniverse(tracks, scenario, formula);

  let baselineMismatches = 0;
  let movedCount = 0;
  let enteredTop100Count = 0;
  let exitedTop100Count = 0;
  let longFormSum = 0;
  let longFormCnt = 0;
  let dormantSum = 0;
  let dormantCnt = 0;

  const totalsBefore: SimulatorFiveColumns = { R: 0, B: 0, I: 0, C: 0, E: 0 };
  const totalsAfter: SimulatorFiveColumns = { R: 0, B: 0, I: 0, C: 0, E: 0 };

  const rows: SimulatorRowResult[] = [];
  for (const t of tracks) {
    const b = baseline.get(t.trackId);
    const s = simulated.get(t.trackId);
    if (!b || !s) continue;

    if (t.officialRank > 0 && Math.abs(b.rank - t.officialRank) > 0) {
      baselineMismatches += 1;
    }

    const oldRank = b.rank;
    const newRank = s.rank;
    const delta = oldRank - newRank;
    const enteredTop100 = oldRank > 100 && newRank <= 100;
    const exitedTop100 = oldRank <= 100 && newRank > 100;

    if (delta !== 0) movedCount += 1;
    if (enteredTop100) enteredTop100Count += 1;
    if (exitedTop100) exitedTop100Count += 1;

    if (oldRank <= 100 || newRank <= 100) {
      if (t.durationSeconds > 600) {
        longFormSum += delta;
        longFormCnt += 1;
      }
      if (t.daysSinceLastPlay !== null && t.daysSinceLastPlay >= 180) {
        dormantSum += delta;
        dormantCnt += 1;
      }
    }

    totalsBefore.R += b.cols.R;
    totalsBefore.B += b.cols.B;
    totalsBefore.I += b.cols.I;
    totalsBefore.C += b.cols.C;
    totalsBefore.E += b.cols.E;

    totalsAfter.R += s.cols.R;
    totalsAfter.B += s.cols.B;
    totalsAfter.I += s.cols.I;
    totalsAfter.C += s.cols.C;
    totalsAfter.E += s.cols.E;

    rows.push({
      trackId: t.trackId,
      title: t.title,
      artist: t.artist,
      durationSeconds: t.durationSeconds,
      daysSinceLastPlay: t.daysSinceLastPlay,
      oldRank,
      newRank,
      delta,
      enteredTop100,
      exitedTop100,
      before: b.cols,
      after: s.cols,
    });
  }

  rows.sort((a, b) => a.newRank - b.newRank || a.oldRank - b.oldRank);

  return {
    formulaVersion: RANKING_SIMULATOR_FORMULA_VERSION,
    baselineMismatches,
    totalTracks: rows.length,
    movedCount,
    enteredTop100Count,
    exitedTop100Count,
    longFormAvgDelta: longFormCnt > 0 ? Math.round((longFormSum / longFormCnt) * 10) / 10 : null,
    dormantAvgDelta: dormantCnt > 0 ? Math.round((dormantSum / dormantCnt) * 10) / 10 : null,
    totalsBefore,
    totalsAfter,
    rows,
  };
}

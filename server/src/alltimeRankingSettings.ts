export type AllTimeRankingFormula = {
  shortMinutes: number;
  eligibilityPlays: number;
  shortLevelStepPlays: number;
  longLevelStepMinutes: number;
  shortLevel12: number;
  shortLevel15: number;
  shortLevel20: number;
  longLevel12Minutes: number;
  longLevel15Minutes: number;
  longLevel20Minutes: number;
  levelScoreBase: number;
};

export type AllTimeRankingSettings = AllTimeRankingFormula & { updatedAt?: string };

export const ALL_TIME_RANKING_SETTINGS_KEY = "all_time_ranking_formula_v1";
export const DEFAULT_ALL_TIME_RANKING_FORMULA: AllTimeRankingFormula = {
  shortMinutes: 6,
  eligibilityPlays: 3,
  shortLevelStepPlays: 10,
  longLevelStepMinutes: 60,
  shortLevel12: 100,
  shortLevel15: 120,
  shortLevel20: 150,
  longLevel12Minutes: 600,
  longLevel15Minutes: 720,
  longLevel20Minutes: 900,
  levelScoreBase: 10000,
};

const finite = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const integer = (value: unknown, min: number, max: number, fallback: number) =>
  Math.round(Math.min(max, Math.max(min, finite(value, fallback))));

export function normalizeAllTimeRankingFormula(value: unknown): AllTimeRankingFormula {
  const source = value && typeof value === "object" ? value as Partial<AllTimeRankingFormula> : {};
  const shortLevel12 = integer(source.shortLevel12, 2, 10000, 100);
  const shortLevel15 = integer(source.shortLevel15, shortLevel12 + 1, 20000, Math.max(120, shortLevel12 + 1));
  const shortLevel20 = integer(source.shortLevel20, shortLevel15 + 1, 30000, Math.max(150, shortLevel15 + 1));
  const longLevel12Minutes = integer(source.longLevel12Minutes, 2, 100000, 600);
  const longLevel15Minutes = integer(source.longLevel15Minutes, longLevel12Minutes + 1, 120000, Math.max(720, longLevel12Minutes + 1));
  const longLevel20Minutes = integer(source.longLevel20Minutes, longLevel15Minutes + 1, 150000, Math.max(900, longLevel15Minutes + 1));
  return {
    shortMinutes: integer(source.shortMinutes, 1, 60, 6),
    eligibilityPlays: integer(source.eligibilityPlays, 1, 1000, 3),
    shortLevelStepPlays: integer(source.shortLevelStepPlays, 1, 1000, 10),
    longLevelStepMinutes: integer(source.longLevelStepMinutes, 1, 10000, 60),
    shortLevel12,
    shortLevel15,
    shortLevel20,
    longLevel12Minutes,
    longLevel15Minutes,
    longLevel20Minutes,
    levelScoreBase: integer(source.levelScoreBase, 100, 1000000, 10000),
  };
}

function parse(value: string | null | undefined): AllTimeRankingSettings | null {
  if (!value) return null;
  try {
    const source = JSON.parse(value);
    return {
      ...normalizeAllTimeRankingFormula(source),
      updatedAt: typeof source?.updatedAt === "string" ? source.updatedAt : undefined,
    };
  } catch { return null; }
}

export async function getAllTimeRankingSettings(db: D1Database): Promise<AllTimeRankingSettings> {
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key=?1")
      .bind(ALL_TIME_RANKING_SETTINGS_KEY).first<{ value: string }>();
    return parse(row?.value) ?? { ...DEFAULT_ALL_TIME_RANKING_FORMULA };
  } catch {
    return { ...DEFAULT_ALL_TIME_RANKING_FORMULA };
  }
}

export async function saveAllTimeRankingSettings(db: D1Database, input: unknown): Promise<{ settings: AllTimeRankingSettings; changed: boolean }> {
  const current = await getAllTimeRankingSettings(db);
  const formula = normalizeAllTimeRankingFormula(input);
  const comparable = (value: AllTimeRankingSettings) => JSON.stringify(normalizeAllTimeRankingFormula(value));
  if (comparable(current) === JSON.stringify(formula)) return { settings: current, changed: false };
  const settings = { ...formula, updatedAt: new Date().toISOString() };
  await db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES(?1,?2)")
    .bind(ALL_TIME_RANKING_SETTINGS_KEY, JSON.stringify(settings)).run();
  return { settings, changed: true };
}

export function allTimeRankingFormulaSignature(value: AllTimeRankingFormula) {
  return Object.values(normalizeAllTimeRankingFormula(value)).join(":");
}

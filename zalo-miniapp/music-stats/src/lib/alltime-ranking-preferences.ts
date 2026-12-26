import {windowRefreshGate} from './periodic-refresh';
import { API_BASE, API_TOKEN, CAN_WRITE, DATA_SOURCE, IOS_APP } from '@/config';
import { loadLocalSettingInNativeApp } from './ios-bridge';
import { subscribeAppForeground } from './foreground';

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
  updatedAt?: string;
};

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

const KEY = 'music-stats:alltime-ranking-formula:v1';
const listeners = new Set<() => void>();
const finite = (value: unknown, fallback: number) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const integer = (value: unknown, min: number, max: number, fallback: number) =>
  Math.round(Math.min(max, Math.max(min, finite(value, fallback))));

export function normalizeAllTimeRankingFormula(value: unknown): AllTimeRankingFormula {
  const source = value && typeof value === 'object' ? value as Partial<AllTimeRankingFormula> : {};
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
    shortLevel12, shortLevel15, shortLevel20,
    longLevel12Minutes, longLevel15Minutes, longLevel20Minutes,
    levelScoreBase: integer(source.levelScoreBase, 100, 1000000, 10000),
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : undefined,
  };
}

function load() {
  if (typeof window === 'undefined') return normalizeAllTimeRankingFormula(null);
  try { return normalizeAllTimeRankingFormula(JSON.parse(window.localStorage.getItem(KEY) || '{}')); }
  catch { return normalizeAllTimeRankingFormula(null); }
}
let current = load();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let syncing: Promise<void> | undefined;
const refreshGate=windowRefreshGate('stats:alltime-formula-window:v1');
let saveRevision = 0;
let dirty = false;
const publish = () => listeners.forEach(listener => listener());
const store = () => { try { window.localStorage.setItem(KEY, JSON.stringify(current)); } catch {} };

async function request(method: 'GET' | 'POST', body?: unknown) {
  if (DATA_SOURCE !== 'Server') return null;
  if (method === 'GET') {
    const local = await loadLocalSettingInNativeApp('all_time_ranking_formula_v1').catch(() => null);
    if (local) return local as AllTimeRankingFormula;
  }
  const response = await fetch(API_BASE + '/settings/alltime-ranking', {
    method,
    headers: { Authorization: 'Bearer ' + API_TOKEN, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
    keepalive: method === 'POST',
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return (await response.json())?.settings as AllTimeRankingFormula | undefined;
}

function apply(value: unknown) {
  current = normalizeAllTimeRankingFormula(value);
  store(); publish();
}

async function save(revision = saveRevision) {
  if (!CAN_WRITE || DATA_SOURCE !== 'Server' || !dirty) return;
  const snapshot = current;
  try {
    const remote = await request('POST', snapshot);
    if (revision !== saveRevision) { scheduleSave(); return; }
    dirty = false;
    if (remote) apply(remote);
  } catch {}
}

function scheduleSave() {
  if (!CAN_WRITE || DATA_SOURCE !== 'Server') return;
  dirty = true;
  saveRevision += 1;
  clearTimeout(saveTimer);
  const revision = saveRevision;
  saveTimer = setTimeout(() => { void save(revision); }, 180);
}

export function readAllTimeRankingFormula() { return current; }
export function subscribeAllTimeRankingFormula(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function updateAllTimeRankingFormula(patch: Partial<AllTimeRankingFormula>) {
  apply({ ...current, ...patch, updatedAt: undefined }); scheduleSave(); return current;
}
export function resetAllTimeRankingFormula() {
  apply(DEFAULT_ALL_TIME_RANKING_FORMULA); scheduleSave(); return current;
}
export function flushAllTimeRankingFormula() {
  clearTimeout(saveTimer);
  return save();
}
export function syncAllTimeRankingFormula(force = false) {
  if (syncing) return syncing;
  if(!force&&!dirty&&!refreshGate.due())return Promise.resolve();
  syncing = (dirty ? flushAllTimeRankingFormula() : request('GET').then(remote => { if (remote && !dirty) { apply(remote);refreshGate.complete(); } }))
    .catch(() => undefined).finally(() => { syncing = undefined; });
  return syncing;
}

if (typeof window !== 'undefined' && CAN_WRITE) {
  window.addEventListener('pagehide', () => { void flushAllTimeRankingFormula(); });
  window.addEventListener('online', () => { void syncAllTimeRankingFormula(); });
  subscribeAppForeground(() => { void syncAllTimeRankingFormula(); }, {deferMs: IOS_APP ? 600 : 0});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushAllTimeRankingFormula();
  });
}

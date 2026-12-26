export type PlaylistRankingFormula = {
  coverageTarget: number;
  coverageExponent: number;
  recencyExponent: number;
  recencyDays: [number, number, number, number];
  recencyFactors: [number, number, number, number, number];
};

export const DEFAULT_PLAYLIST_RANKING_FORMULA: PlaylistRankingFormula = {
  coverageTarget: 20,
  coverageExponent: 0.5,
  recencyExponent: 1.5,
  recencyDays: [30, 90, 180, 365],
  recencyFactors: [1, 0.55, 0.35, 0.2, 0.1],
};

const KEY = 'music-stats:playlist-ranking-formula:v1';
export const PLAYLIST_RANKING_FORMULA_EDIT_EVENT='music-stats:playlist-ranking-formula-edited';
const listeners = new Set<() => void>();
const finite = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  Math.min(max, Math.max(min, finite(value, fallback)));

export function normalizePlaylistRankingFormula(value: unknown): PlaylistRankingFormula {
  const source = value && typeof value === 'object' ? value as Partial<PlaylistRankingFormula> : {};
  const sourceDays = Array.isArray(source.recencyDays) ? source.recencyDays : DEFAULT_PLAYLIST_RANKING_FORMULA.recencyDays;
  const first = Math.round(clamp(sourceDays[0], 1, 3647, 30));
  const second = Math.round(clamp(sourceDays[1], first + 1, 3648, Math.max(90, first + 1)));
  const third = Math.round(clamp(sourceDays[2], second + 1, 3649, Math.max(180, second + 1)));
  const fourth = Math.round(clamp(sourceDays[3], third + 1, 3650, Math.max(365, third + 1)));
  const sourceFactors = Array.isArray(source.recencyFactors) ? source.recencyFactors : DEFAULT_PLAYLIST_RANKING_FORMULA.recencyFactors;
  return {
    coverageTarget: Math.round(clamp(source.coverageTarget, 1, 100, 20)),
    coverageExponent: clamp(source.coverageExponent, 0.1, 3, 0.5),
    recencyExponent: clamp(source.recencyExponent, 0.1, 5, 1.5),
    recencyDays: [first, second, third, fourth],
    recencyFactors: DEFAULT_PLAYLIST_RANKING_FORMULA.recencyFactors.map((fallback, index) =>
      clamp(sourceFactors[index], 0, 1, fallback)) as PlaylistRankingFormula['recencyFactors'],
  };
}

function load() {
  if (typeof window === 'undefined') return normalizePlaylistRankingFormula(null);
  try { return normalizePlaylistRankingFormula(JSON.parse(window.localStorage.getItem(KEY) || '{}')); }
  catch { return normalizePlaylistRankingFormula(null); }
}

let current = load();

function publish() {
  for (const listener of listeners) listener();
}

function persist(value:PlaylistRankingFormula,removeDefault=false) {
  try {
    if(removeDefault)window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY,JSON.stringify(value));
  } catch {}
}

export function applyPlaylistRankingFormula(value:unknown) {
  const next=normalizePlaylistRankingFormula(value);
  if(JSON.stringify(next)===JSON.stringify(current))return current;
  current=next;
  persist(current);
  publish();
  return current;
}

export function readPlaylistRankingFormula() { return current; }
export function subscribePlaylistRankingFormula(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function updatePlaylistRankingFormula(patch: Partial<PlaylistRankingFormula>) {
  current = normalizePlaylistRankingFormula({ ...current, ...patch });
  persist(current);
  publish();
  try { window.dispatchEvent(new Event(PLAYLIST_RANKING_FORMULA_EDIT_EVENT)); } catch {}
  return current;
}
export function resetPlaylistRankingFormula() {
  current = normalizePlaylistRankingFormula(DEFAULT_PLAYLIST_RANKING_FORMULA);
  persist(current,true);
  publish();
  try { window.dispatchEvent(new Event(PLAYLIST_RANKING_FORMULA_EDIT_EVENT)); } catch {}
  return current;
}

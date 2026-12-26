import { toMs } from './fmt';
import { readAppearancePreferences, subscribeAppearancePreferences } from './appearance-preferences';
import { lastPlayedSeconds } from './last-played';

// Keep covers clear throughout both recent LP bands: green and sage.
// `sageHours` is the upper bound of the second band (24h by default).
let recentPlayHours = readAppearancePreferences().logic.lastPlayed.sageHours;
subscribeAppearancePreferences(value => {
  recentPlayHours = value.logic.lastPlayed.sageHours;
});

export function recentPlayWindowMs() {
  return recentPlayHours * 60 * 60 * 1000;
}

export function playedWithinRecentThreshold(value: unknown, now = Date.now()) {
  let playedAt = toMs(value);
  // Most API timestamps are seconds, while a few native bridges can expose
  // JavaScript milliseconds. Keep both representations safe here.
  const numeric = typeof value === 'number' ? value : /^\d+$/.test(String(value ?? '')) ? Number(value) : NaN;
  if (numeric > 1e12) playedAt = numeric;
  const age = now - playedAt;
  return Number.isFinite(playedAt) && playedAt > 0 && age >= 0 && age < recentPlayWindowMs();
}

export function songPlayedWithinRecentThreshold(song: any, now = Date.now()) {
  return playedWithinRecentThreshold(
    song?.last_played ?? song?.lastPlayedAt ?? song?.lastPlayed,
    now,
  );
}

/**
 * Artwork can use a fixed product window without changing the configurable LP
 * colour bands. The boundary is inclusive: a play exactly at the window is
 * still recent; only artwork older than the window is obscured.
 */
export function songPlayedWithinWindow(song: any, windowMs: number, now = Date.now()) {
  const value=song?.last_played ?? song?.lastPlayedAt ?? song?.lastPlayed;
  const numeric=typeof value==='number' ? value : /^\d+$/.test(String(value ?? '')) ? Number(value) : NaN;
  // Canonical SQLite stores Apple timestamps as unzoned Vietnam-local TEXT.
  // Reuse its shared parser; retain native/JS millisecond numbers verbatim.
  const parsedSeconds=lastPlayedSeconds(value);
  const playedAt=numeric>1e12 ? numeric : parsedSeconds*1000;
  const age=now-playedAt;
  return Number.isFinite(playedAt)&&playedAt>0&&Number.isFinite(windowMs)&&windowMs>=0&&age>=0&&age<=windowMs;
}

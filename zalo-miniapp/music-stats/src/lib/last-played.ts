import { toMs } from './fmt';

export type LastPlayedValue = string | number | null | undefined;

// Apple Music can return an ISO timestamp without an explicit timezone. The
// library export uses Vietnam local time for that shape, matching the existing
// playlist handling.
export function lastPlayedSeconds(value: LastPlayedValue) {
  if (value == null || value === '') return NaN;
  const text = String(value).trim().replace(' ', 'T');
  const unzoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(text);
  const ms = unzoned ? Date.parse(text + '+07:00') : toMs(value);
  return Number.isFinite(ms) ? ms / 1000 : NaN;
}

// Every surface should show the newest known play, regardless of whether it
// arrived from Music.app, server metadata, Last.fm history, or a live playback
// event. Keep the original value so existing formatting remains unchanged.
export function latestLastPlayed(...values: LastPlayedValue[]): string | number | undefined {
  let latest: string | number | undefined;
  let latestSeconds = -Infinity;
  for (const value of values) {
    const seconds = lastPlayedSeconds(value);
    if (!Number.isFinite(seconds) || seconds <= latestSeconds) continue;
    latest = value as string | number;
    latestSeconds = seconds;
  }
  return latest;
}

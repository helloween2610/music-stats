import type { NativeNowPlaying, NativePlayerState } from "./ios-bridge";

export type MeterReading = { state: NativePlayerState | null; key: string };

function sameRecording(a: NativeNowPlaying, b: NativeNowPlaying) {
  if (a.persistentID && b.persistentID) return a.persistentID === b.persistentID;
  if (a.trackID && b.trackID) return a.trackID === b.trackID;
  return a.title === b.title
    && (!a.subtitle || !b.subtitle || a.subtitle === b.subtitle)
    && (!a.album || !b.album || a.album === b.album);
}

// Keep the analysis request and its file identity while native metadata is being enriched.
// Use the live clock, transport and queue even when optional tags are temporarily missing.
export function resolveIOSMeterReading(previous: MeterReading, state: NativePlayerState | null, key: string): MeterReading {
  const before = previous.state?.nowPlaying;
  if (!before?.title || before.title === "Nothing playing") return { state, key };
  const next = state?.nowPlaying;
  if (!state || !next?.title || next.title === "Nothing playing") return previous;
  if (!sameRecording(before, next)) return { state, key };
  const missingMetadata = (!next.persistentID && before.persistentID) || (!next.trackID && before.trackID)
    || (!next.subtitle && before.subtitle) || (!next.album && before.album);
  if (!missingMetadata) return { state, key: previous.key };
  const nowPlaying = {
    ...next,
    persistentID: next.persistentID || before.persistentID,
    trackID: next.trackID || before.trackID,
    subtitle: next.subtitle || before.subtitle,
    album: next.album || before.album,
  };
  return { state: { ...state, nowPlaying }, key: previous.key };
}

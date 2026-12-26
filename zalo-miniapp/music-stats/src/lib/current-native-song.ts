import { useSyncExternalStore } from 'react';
import { nativePlayerSnapshot, subscribeNativePlayer } from '@/lib/native-player';

type SongIdentityLike = {
  id?: unknown;
  tid?: unknown;
  trackID?: unknown;
  trackId?: unknown;
  applePid?: unknown;
  apple_pid?: unknown;
  persistentId?: unknown;
  persistentID?: unknown;
  title?: unknown;
  artist?: unknown;
  subtitle?: unknown;
  album?: unknown;
  originalAlbum?: unknown;
};

type CurrentNativeSong = {
  key: string;
  persistentIds: readonly string[];
  trackIds: readonly string[];
  title: string;
  artist: string;
  album: string;
};

export type CurrentNativePlayback = { remaining: number; playing: boolean };

const EMPTY_CURRENT_NATIVE_SONG: CurrentNativeSong = Object.freeze({
  key: '', persistentIds: Object.freeze([]), trackIds: Object.freeze([]), title: '', artist: '', album: '',
});
const idleSubscribe = () => () => {};
let cachedCurrentNativeSong = EMPTY_CURRENT_NATIVE_SONG;
let cachedRawSongSignature = '';
const EMPTY_CURRENT_NATIVE_PLAYBACK: CurrentNativePlayback = Object.freeze({ remaining: 0, playing: false });
let cachedCurrentNativePlayback = EMPTY_CURRENT_NATIVE_PLAYBACK;

function normalizedText(value: unknown) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('vi')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function normalizedPersistentId(value: unknown) {
  const raw = String(value || '').trim().replace(/^0x/i, '');
  if (!raw) return '';
  if (/^\d+$/.test(raw)) {
    try { return BigInt(raw).toString(16).toUpperCase(); } catch {}
  }
  return raw.toUpperCase();
}

function normalizedTrackId(value: unknown) {
  return String(value || '').trim().toUpperCase();
}

function unique(values: unknown[], normalize: (value: unknown) => string) {
  return [...new Set(values.map(normalize).filter(Boolean))];
}

function currentNativeSongSnapshot(): CurrentNativeSong {
  const now = nativePlayerSnapshot().state?.nowPlaying;
  if (!now?.title || now.title === 'Nothing playing') {
    cachedRawSongSignature = '';
    return EMPTY_CURRENT_NATIVE_SONG;
  }
  const rawSignature = `${now.persistentID ?? ''}\u001f${now.trackID ?? ''}\u001f${now.title}\u001f${now.subtitle ?? ''}\u001f${now.album ?? ''}`;
  if (rawSignature === cachedRawSongSignature && cachedCurrentNativeSong.key) return cachedCurrentNativeSong;
  cachedRawSongSignature = rawSignature;
  const persistentIds = unique([now.persistentID], normalizedPersistentId);
  const trackIds = unique([now.trackID], normalizedTrackId);
  const title = normalizedText(now.title);
  const artist = normalizedText(now.subtitle);
  const album = normalizedText(now.album);
  const key = JSON.stringify([persistentIds, trackIds, title, artist, album]);
  if (cachedCurrentNativeSong.key === key) return cachedCurrentNativeSong;
  cachedCurrentNativeSong = { key, persistentIds, trackIds, title, artist, album };
  return cachedCurrentNativeSong;
}

export function songMatchesCurrentNativeTrack(row: SongIdentityLike, current = currentNativeSongSnapshot()) {
  if (!current.key) return false;
  const persistentIds = unique([
    row.applePid, row.apple_pid, row.persistentId, row.persistentID,
  ], normalizedPersistentId);
  const trackIds = unique([row.tid, row.trackID, row.trackId], normalizedTrackId);
  let comparedIdentity = false;
  if (persistentIds.length && current.persistentIds.length) {
    comparedIdentity = true;
    if (persistentIds.some(id => current.persistentIds.includes(id))) return true;
  }
  if (trackIds.length && current.trackIds.length) {
    comparedIdentity = true;
    if (trackIds.some(id => current.trackIds.includes(id))) return true;
  }
  if (comparedIdentity) return false;

  const title = normalizedText(row.title);
  if (!title || title !== current.title) return false;
  const artist = normalizedText(row.artist || row.subtitle);
  if (artist && current.artist && artist !== current.artist) return false;
  const album = normalizedText(row.originalAlbum || row.album);
  if (album && current.album && album !== current.album) return false;
  return true;
}

// The snapshot deliberately excludes elapsed time and play/pause state. Native
// player ticks therefore do not rerender every visible song row once a second.
export function useCurrentNativeSong(row: SongIdentityLike, enabled = true) {
  const current = useSyncExternalStore(
    enabled ? subscribeNativePlayer : idleSubscribe,
    enabled ? currentNativeSongSnapshot : () => EMPTY_CURRENT_NATIVE_SONG,
    () => EMPTY_CURRENT_NATIVE_SONG,
  );
  return enabled && songMatchesCurrentNativeTrack(row, current);
}

function currentNativePlaybackSnapshot(): CurrentNativePlayback {
  const now = nativePlayerSnapshot().state?.nowPlaying;
  if (!now?.title || now.title === 'Nothing playing') return EMPTY_CURRENT_NATIVE_PLAYBACK;
  const remaining = Math.max(0, Math.ceil((Number(now.duration) || 0) - (Number(now.elapsed) || 0)));
  const playing = now.playing === true;
  if (cachedCurrentNativePlayback.remaining === remaining && cachedCurrentNativePlayback.playing === playing) return cachedCurrentNativePlayback;
  cachedCurrentNativePlayback = { remaining, playing };
  return cachedCurrentNativePlayback;
}

// Only a matching row subscribes to one-second player ticks. All other rows
// retain the stable identity snapshot and avoid list-wide rerenders.
export function useCurrentNativePlayback(enabled: boolean) {
  return useSyncExternalStore(
    enabled ? subscribeNativePlayer : idleSubscribe,
    enabled ? currentNativePlaybackSnapshot : () => EMPTY_CURRENT_NATIVE_PLAYBACK,
    () => EMPTY_CURRENT_NATIVE_PLAYBACK,
  );
}

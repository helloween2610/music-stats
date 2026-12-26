import {ShuffleQueueProjection} from './shuffle-queue';
import {meterSampleElapsed, playerSampleDuration} from './audio-meter-clock';
import { BROWSER_PREVIEW, IOS_APP, MAC_APP, MAC_NATIVE_BRIDGE } from "@/config";
import { loadNativePlayerState, notifyNativePlaybackCompleted, NATIVE_QUEUE_PLANNED_EVENT, NATIVE_QUEUE_PLANNED_STORAGE_KEY, PREVIEW_PLAYER_COMMAND_EVENT, syncCloudPlaysInNativeApp, type NativeNowPlaying, type NativePlayerQueueItem, type NativePlayerState, type NativeQueueItem } from "@/lib/ios-bridge";
import { trackPlaybackCompletion, type PlaybackCompletionTracker } from "@/lib/playback-completion";
import { enqueueNativeCompletedPlay, flushNativeCompletedPlays, scheduleNativeCompletedPlayFlush, startNativeCompletedPlaySync } from '@/lib/native-play-sync';
import { subscribeAppForeground } from '@/lib/foreground';

export type NativePlayerSnapshot = {
  state: NativePlayerState | null;
  loading: boolean;
  error: string;
};

const listeners = new Set<() => void>();
const shuffleQueueProjection = new ShuffleQueueProjection();
const NATIVE_APP = IOS_APP || MAC_APP;
const PREVIEW_PLAYER = BROWSER_PREVIEW && !MAC_NATIVE_BRIDGE;
const previewLastPlayed = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600000).toISOString();
const previewQueue: NativePlayerQueueItem[] = [
  { id: "077656E6388A953B", trackID: "TR02781", title: "Stand Ablaze", artist: "In Flames", album: "Subterranean", year: "1994", statsLine: "88 ▲86", inLibrary: true, dateAdded: "2025-10-05T10:00:00Z", lastPlayed: previewLastPlayed(2), plays: 41, minutes: 188, duration: 275, current: true },
  { id: "32179B07F18FDDA3", trackID: "TR03109", title: "Ride the White Storm", artist: "Atavistia", album: "Old Gods Awaken", year: "2026", statsLine: "63 ▲2", inLibrary: true, dateAdded: "2026-06-11T10:00:00Z", lastPlayed: previewLastPlayed(5), plays: 18, minutes: 126, duration: 421, current: false },
  { id: "A18BD25B08D359D5", trackID: "TR02601", title: "Memento Mori 2.0 (2026 Remaster)", artist: "Aephanemer", album: "Memento Mori 2026 Remaster", year: "2026", statsLine: "185 ▼6", inLibrary: true, dateAdded: "2026-06-16T10:00:00Z", lastPlayed: previewLastPlayed(26), plays: 26, minutes: 198, duration: 453, current: false },
  { id: "B1F7E02DABD4FA9E", trackID: "TR03120", title: "Sleeping Sun", artist: "Nightwish", album: "Oceanborn", year: "1998", statsLine: "102 ▲14", inLibrary: true, dateAdded: "2025-11-16T10:00:00Z", lastPlayed: previewLastPlayed(30), plays: 33, minutes: 133, duration: 244, current: false },
  { id: "PREVIEW_MOONSHIELD", trackID: "TR02782", title: "Moonshield", artist: "In Flames", album: "The Jester Race", year: "1996", statsLine: "82 ▲88", inLibrary: true, dateAdded: "2025-10-05T10:00:00Z", lastPlayed: previewLastPlayed(42), plays: 17, minutes: 86, duration: 302, current: false },
  { id: "PREVIEW_EVER_DYING", trackID: "TR02783", title: "Ever Dying 2.0", artist: "In Flames", album: "Subterranean", year: "1994", statsLine: "150 ▲4", inLibrary: true, dateAdded: "2026-07-16T10:00:00Z", lastPlayed: previewLastPlayed(55), plays: 25, minutes: 153, duration: 366, current: false },
  { id: "PREVIEW_JESTER_RACE", trackID: "TR02784", title: "The Jester Race", artist: "In Flames", album: "The Jester Race", year: "1996", statsLine: "72 ▲19", inLibrary: true, dateAdded: "2024-11-16T10:00:00Z", lastPlayed: previewLastPlayed(68), plays: 19, minutes: 94, duration: 291, current: false },
  { id: "PREVIEW_RESIN", trackID: "TR02785", title: "Resin", artist: "In Flames", album: "Colony", year: "1999", statsLine: "507 ▼3", inLibrary: true, dateAdded: "2023-11-16T10:00:00Z", lastPlayed: previewLastPlayed(80), plays: 14, minutes: 48, duration: 202, current: false },
  { id: "PREVIEW_ARTIFACTS", trackID: "TR02786", title: "Artifacts of the Black Rain", artist: "In Flames", album: "The Jester Race", year: "1996", statsLine: "205 ▲8", inLibrary: true, dateAdded: "2022-11-16T10:00:00Z", lastPlayed: previewLastPlayed(96), plays: 25, minutes: 81, duration: 195, current: false },
];
const previewNowPlaying: NativeNowPlaying = {
  title: previewQueue[0].title, subtitle: previewQueue[0].artist, album: previewQueue[0].album,
  persistentID: previewQueue[0].id, trackID: previewQueue[0].trackID, year: previewQueue[0].year,
  statsLine: previewQueue[0].statsLine, inLibrary: true, plays: previewQueue[0].plays,
  minutes: previewQueue[0].minutes, duration: previewQueue[0].duration, elapsed: 85, playing: true,
};
// Browser-only layout fixture: a longer playlist history without recording plays.
const previewHistory: NativePlayerQueueItem[] = [
  ...previewQueue.slice(1),
  ...[
    { title: "Jotun", album: "Whoracle", year: "1997", duration: 235 },
    { title: "Gyroscope", album: "Whoracle", year: "1997", duration: 206 },
    { title: "December Flower", album: "The Jester Race", year: "1996", duration: 251 },
    { title: "Dead Eternity", album: "The Jester Race", year: "1996", duration: 302 },
    { title: "Subterranean", album: "Subterranean", year: "1994", duration: 347 },
    { title: "The Inborn Lifeless", album: "Subterranean", year: "1994", duration: 219 },
    { title: "Acoustic Medley", album: "The Jester Race", year: "1996", duration: 153 },
  ].map((item, index) => ({ ...item, id: `PREVIEW_HISTORY_${index}`, artist: "In Flames", statsLine: "", inLibrary: true, lastPlayed: previewLastPlayed(100 + index * 4), current: false })),
].map(item => ({ ...item, current: false }));
const previewSystemHistory: NativePlayerQueueItem[] = previewQueue.slice(5).map(item => ({ ...item, current: false }));
const previewState: NativePlayerState = {
  nowPlaying: previewNowPlaying, queue: previewQueue, history: previewHistory, systemHistory: previewSystemHistory,
  currentIndex: 0, queueTitle: "M01 In Flames Plt",
  queueEditable: true, repeatMode: "none", shuffleMode: "off",
};
let snapshot: NativePlayerSnapshot = { state: PREVIEW_PLAYER ? previewState : null, loading: NATIVE_APP && !PREVIEW_PLAYER, error: "" };
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let visibilityListener: (() => void) | null = null;
let clockTimer: ReturnType<typeof setInterval> | null = null;
let stopForegroundRefresh:(()=>void)|null=null;
let request: Promise<void> | null = null;
let requestIncludesQueue = false;
let interactionActive = false;
let deferredSnapshot: NativePlayerSnapshot | null = null;
let queueRefreshNeeded = false;
let consecutiveEmptyRefreshes = 0;
let meterClock: { elapsed: number; at: number; playing: boolean } | null = null;
const PLAYER_POLL_PLAYING_MS = 3000;
const PLAYER_POLL_FALLBACK_MS = 5000;
export function nativeMeterElapsed(): number | null {
  if (!meterClock || PREVIEW_PLAYER || !NATIVE_APP) return null;
  return meterClock.elapsed + (meterClock.playing ? (performance.now() - meterClock.at) / 1000 : 0);
}
const PLAYBACK_TRACKER_KEY='music-stats:playback-completion-tracker:v1';
function loadPlaybackCompletionTracker():PlaybackCompletionTracker|null {
  if(typeof window==='undefined')return null;
  try {
    const value=JSON.parse(window.localStorage.getItem(PLAYBACK_TRACKER_KEY)||'null');
    return value?.identity&&Number.isFinite(value.observedAt)?value:null;
  } catch { return null; }
}
function savePlaybackCompletionTracker(value:PlaybackCompletionTracker|null) {
  try {
    if(value)window.localStorage.setItem(PLAYBACK_TRACKER_KEY,JSON.stringify(value));
    else window.localStorage.removeItem(PLAYBACK_TRACKER_KEY);
  } catch {}
}
let playbackCompletionTracker: PlaybackCompletionTracker | null = loadPlaybackCompletionTracker();
let stopNativeCompletedPlaySync: (()=>void) | null = null;
// Reading player-state lets Swift finalize a transition first. Stage/flush only
// afterwards so a completion created during foreground restoration cannot wait
// for the next focus event.
const flushCompletedPlaysOnFocus = () => {
  void refreshNativePlayer().finally(() => {
    void flushNativeCompletedPlays(true);
    void syncCloudPlaysInNativeApp().catch(() => undefined);
  });
};
function loadSavedPlannedQueue(): { items: NativeQueueItem[]; createdAt: number } | null {
  if(typeof window==='undefined')return null;
  try {
    const saved=JSON.parse(window.sessionStorage.getItem(NATIVE_QUEUE_PLANNED_STORAGE_KEY)||'null');
    return Array.isArray(saved?.items)&&saved.items.length&&Date.now()-Number(saved.createdAt)<30*60_000
      ? {items:saved.items,createdAt:Number(saved.createdAt)} : null;
  } catch { return null; }
}
let plannedQueue: { items: NativeQueueItem[]; createdAt: number } | null = loadSavedPlannedQueue();
const PLANNED_QUEUE_SETTLE_MS = 12000;

function clearPlannedQueue() {
  plannedQueue=null;
  try { window.sessionStorage.removeItem(NATIVE_QUEUE_PLANNED_STORAGE_KEY); } catch {}
}

function queueText(value: unknown) {
  return String(value || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("vi").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function plannedIdentity(item: NativeQueueItem) {
  return item.persistentId?.trim() || (item.storeId?.trim() ? `catalog:${item.storeId.trim()}` : `planned:${queueText(item.artist)}:${queueText(item.album)}:${queueText(item.title)}`);
}

function plannedMatchesQueueItem(item: NativeQueueItem, candidate: NativePlayerQueueItem) {
  const persistentId = item.persistentId?.trim().toUpperCase();
  if (persistentId && candidate.id?.trim().toUpperCase() === persistentId) return true;
  return !!item.title && queueText(item.title) === queueText(candidate.title)
    && (!item.artist || queueText(item.artist) === queueText(candidate.artist))
    && (!item.album || !candidate.album || queueText(item.album) === queueText(candidate.album));
}

function plannedMatchesNowPlaying(item: NativeQueueItem, now: NativeNowPlaying) {
  const persistentId = item.persistentId?.trim().toUpperCase();
  if (persistentId && now.persistentID?.trim().toUpperCase() === persistentId) return true;
  return !!item.title && queueText(item.title) === queueText(now.title)
    && (!item.artist || queueText(item.artist) === queueText(now.subtitle))
    && (!item.album || !now.album || queueText(item.album) === queueText(now.album));
}

function applyPlannedQueue(state: NativePlayerState | null): NativePlayerState | null {
  if (!state || !plannedQueue?.items.length) return state;
  let currentIndex = plannedQueue.items.findIndex(item => plannedMatchesNowPlaying(item, state.nowPlaying));
  if (currentIndex < 0) {
    const stillSameQueue=plannedQueue.items.some(item=>state.queue.some(candidate=>plannedMatchesQueueItem(item,candidate)));
    if (!stillSameQueue && Date.now() - plannedQueue.createdAt > PLANNED_QUEUE_SETTLE_MS) {
      clearPlannedQueue();
      return state;
    }
    currentIndex = Math.max(0,Math.min(state.currentIndex,plannedQueue.items.length-1));
  }
  const usedNativeIndexes = new Set<number>();
  const queue = plannedQueue.items.map((item, index): NativePlayerQueueItem => {
    const nativeIndex = state.queue.findIndex((candidate, candidateIndex) => !usedNativeIndexes.has(candidateIndex) && plannedMatchesQueueItem(item, candidate));
    const nativeItem = nativeIndex >= 0 ? state.queue[nativeIndex] : undefined;
    if (nativeIndex >= 0) usedNativeIndexes.add(nativeIndex);
    return {
      id: plannedIdentity(item), title: item.title || nativeItem?.title || "Unknown Song",
      artist: item.artist || nativeItem?.artist || "", album: item.album || nativeItem?.album || "",
      storeId: item.storeId || nativeItem?.storeId, catalogUrl: item.catalogUrl || nativeItem?.catalogUrl,
      year: item.year || nativeItem?.year || "", statsLine: nativeItem?.statsLine || "", rankComparison: nativeItem?.rankComparison,
      lastPlayed: nativeItem?.lastPlayed, dateAdded: nativeItem?.dateAdded,
      inLibrary: !!item.persistentId, scrobbles: nativeItem?.scrobbles, listeners: nativeItem?.listeners,
      plays: nativeItem?.plays, minutes: nativeItem?.minutes, duration: item.duration || nativeItem?.duration || 0,
      current: index === currentIndex, preservedOnClear: nativeItem?.preservedOnClear,
    };
  });
  const currentPlan=plannedQueue.items[currentIndex];
  const nowPlaying=currentPlan?{
    ...state.nowPlaying,
    storeId:currentPlan.storeId || state.nowPlaying.storeId,
    catalogUrl:currentPlan.catalogUrl || state.nowPlaying.catalogUrl,
    inLibrary:!!currentPlan.persistentId,
  }:state.nowPlaying;
  return { ...state, nowPlaying, queue, currentIndex, queueEditable: false };
}

function handleNativeQueuePlanned(event: Event) {
  shuffleQueueProjection.reset();
  const items = (event as CustomEvent<{ items?: NativeQueueItem[] }>).detail?.items;
  plannedQueue = Array.isArray(items) && items.length ? { items: items.map(item => ({ ...item })), createdAt: Date.now() } : null;
  if (!plannedQueue) {
    clearPlannedQueue();
    // Do NOT re-project the stale pre-replacement snapshot into shuffleQueueProjection,
    // which would repopulate `consumed` with tracks from the previous session of the same playlist.
    return;
  }
  if (snapshot.state) publish({ ...snapshot, state: applyPlannedQueue(snapshot.state) });
}

function hasNativeTrack(state: NativePlayerState | null) {
  const title = state?.nowPlaying?.title?.trim();
  return !!title && title !== "Nothing playing";
}

function publish(next: NativePlayerSnapshot) {
  if (interactionActive) {
    deferredSnapshot = next;
    return;
  }
  snapshot = next.state ? {...next, state: shuffleQueueProjection.project(next.state)} : next;
  listeners.forEach(listener => listener());
}

function sameQueueRows(previous: NativePlayerQueueItem[], next: NativePlayerQueueItem[]) {
  return previous.length === next.length && previous.every((item, index) => {
    const candidate = next[index];
    return candidate && item.id === candidate.id && item.current === candidate.current && item.lastPlayed === candidate.lastPlayed;
  });
}

function retainStableQueueRows(previous: NativePlayerState, next: NativePlayerState): NativePlayerState {
  return {
    ...next,
    queue: sameQueueRows(previous.queue, next.queue) ? previous.queue : next.queue,
    history: sameQueueRows(previous.history, next.history) ? previous.history : next.history,
    systemHistory: sameQueueRows(previous.systemHistory, next.systemHistory) ? previous.systemHistory : next.systemHistory,
  };
}

function playerItemIdentity(state: NativePlayerState | null) {
  const now = state?.nowPlaying;
  return now ? now.persistentID || now.trackID || `${now.subtitle}\u001f${now.album}\u001f${now.title}` : "";
}

function observePlaybackCompletion(state: NativePlayerState | null) {
  // Both native shells record completions transactionally in their process so
  // background/locked/minimized playback is durable. A second JS completion
  // would use a different random event ID and double-count the same play.
  if (IOS_APP || MAC_APP) return;
  const now = state?.nowPlaying;
  const sample = now && playerItemIdentity(state) ? {
    identity: playerItemIdentity(state),
    persistentId: now.persistentID,
    title: now.title,
    artist: now.subtitle,
    album: now.album,
    duration: Math.max(0, Number(now.duration) || 0),
    elapsed: Math.max(0, Number(now.elapsed) || 0),
    playing: !!now.playing,
  } : null;
  const result = trackPlaybackCompletion(playbackCompletionTracker, sample);
  playbackCompletionTracker = result.tracker;
  savePlaybackCompletionTracker(playbackCompletionTracker);
  if (result.completed) {
    const completedAt = Math.floor(Date.now() / 1000);
    notifyNativePlaybackCompleted({
      persistentId: result.completed.persistentId,
      title: result.completed.title,
      artist: result.completed.artist,
      album: result.completed.album,
    }, new Date(completedAt * 1000).toISOString());
    enqueueNativeCompletedPlay({
      persistentId: result.completed.persistentId,
      title: result.completed.title,
      artist: result.completed.artist,
      album: result.completed.album,
      duration: result.completed.duration,
      completedAt,
    });
  }
}

function stabilizeNativeElapsed(_previous: NativePlayerState | null, next: NativePlayerState | null): NativePlayerState | null {
  if (!next) {
    return next;
  }
  // Both visible progress bars use the same precise source as VU.
  // Never hold an extrapolated UI value ahead of a corrected native sample.
  return { ...next, nowPlaying: { ...next.nowPlaying, elapsed: meterSampleElapsed(next.nowPlaying), duration: playerSampleDuration(next.nowPlaying) } };
}

export function nativePlayerSnapshot() {
  return snapshot;
}

export function setNativePlayerInteractionActive(active: boolean) {
  if (interactionActive === active) return;
  interactionActive = active;
  if (!active && deferredSnapshot) {
    const next = deferredSnapshot;
    deferredSnapshot = null;
    publish(next);
  }
  if (!active && clockTimer) scheduleNativePlayerPoll();
}

function scheduleNativePlayerPoll() {
  if (!clockTimer || PREVIEW_PLAYER || !NATIVE_APP) return;
  if (pollTimer) clearTimeout(pollTimer);
  if (document.hidden) {
    pollTimer = null;
    return;
  }
  const onPlayerScreen = typeof location !== 'undefined' && location.pathname === '/player';
  const playing = !!snapshot.state?.nowPlaying.playing;
  const delay = playing && onPlayerScreen ? PLAYER_POLL_PLAYING_MS : PLAYER_POLL_FALLBACK_MS;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    if (document.hidden || interactionActive) {
      scheduleNativePlayerPoll();
      return;
    }
    void refreshNativePlayer({ includeQueue: queueRefreshNeeded }).finally(scheduleNativePlayerPoll);
  }, delay);
}

export async function refreshNativePlayer(options?: { includeQueue: boolean } | Event): Promise<void> {
  if (PREVIEW_PLAYER || !NATIVE_APP) return;
  const includeQueue = !options || !("includeQueue" in options) || options.includeQueue;
  if (request) {
    if (includeQueue && !requestIncludesQueue) return request.then(() => refreshNativePlayer());
    return request;
  }
  requestIncludesQueue = includeQueue;
  request = loadNativePlayerState(includeQueue)
    .then(state => {
      const previous = snapshot.state;
      const previousIdentity = playerItemIdentity(previous);
      const nextIdentity = playerItemIdentity(state);
      const completionTransition = IOS_APP && !!previous && (
        (!!previousIdentity && previousIdentity !== nextIdentity)
        || (!!previous.nowPlaying.playing && !state?.nowPlaying?.playing)
        || (previous.nowPlaying.duration > 0
          && previous.nowPlaying.elapsed >= previous.nowPlaying.duration - 2
          && !!state?.nowPlaying?.playing && (state.nowPlaying.elapsed || 0) < 2)
      );
      observePlaybackCompletion(state);
      if (completionTransition) scheduleNativeCompletedPlayFlush();
      if (!hasNativeTrack(state) && hasNativeTrack(previous)) {
        consecutiveEmptyRefreshes += 1;
        if (consecutiveEmptyRefreshes < 2) {
          publish({ state: previous, loading: false, error: "" });
          return;
        }
      } else {
        consecutiveEmptyRefreshes = 0;
      }
      meterClock = state ? { elapsed: meterSampleElapsed(state.nowPlaying), playing: !!state.nowPlaying.playing, at: performance.now() } : null;
      const stableState = stabilizeNativeElapsed(previous, state);
      const queuePositionChanged = !includeQueue && !!previous && !!stableState && (
        playerItemIdentity(previous) !== playerItemIdentity(stableState) || previous.currentIndex !== stableState.currentIndex
      );
      const refreshedState = !includeQueue && previous && stableState ? retainStableQueueRows(previous, stableState) : stableState;
      publish({ state: applyPlannedQueue(refreshedState), loading: false, error: "" });
      if (includeQueue) queueRefreshNeeded = false;
      if (queuePositionChanged) {
        queueRefreshNeeded = true;
        setTimeout(() => void refreshNativePlayer({ includeQueue: true }), 0);
      }
    })
    .catch(error => {
      if (MAC_APP && meterClock?.playing) {
        meterClock = {elapsed: nativeMeterElapsed() ?? meterClock.elapsed, at: performance.now(), playing: false};
      }
      publish({
        state: snapshot.state, loading: false,
        error: error instanceof Error ? error.message : "Chưa đọc được trình phát.",
      });
    })
    .finally(() => { request = null; });
  return request;
}

function nowPlayingFromQueue(item: NativePlayerQueueItem, playing: boolean): NativeNowPlaying {
  return {
    title: item.title, subtitle: item.artist, album: item.album, persistentID: item.id, trackID: item.trackID,
    year: item.year, statsLine: item.statsLine, rankComparison:item.rankComparison, inLibrary: item.inLibrary, scrobbles: item.scrobbles,
    listeners: item.listeners, plays: item.plays, minutes: item.minutes, duration: item.duration, elapsed: 0, playing,
  };
}

function selectPreviewQueueItem(state: NativePlayerState, index: number) {
  const safeIndex = Math.max(0, Math.min(index, state.queue.length - 1));
  const item = state.queue[safeIndex];
  if (!item) return state;
  const queue = state.queue.map((track, itemIndex) => ({ ...track, current: itemIndex === safeIndex }));
  const history = queue.slice(0, safeIndex).map(track => ({ ...track, current: false }));
  return { ...state, queue, history, currentIndex: safeIndex, nowPlaying: nowPlayingFromQueue(item, true) };
}

function previewCommandQueueIndex(state: NativePlayerState, detail: Record<string, unknown>) {
  const persistentId = String(detail.persistentId || "").trim().toUpperCase();
  const title = queueText(detail.title);
  const artist = queueText(detail.artist);
  const album = queueText(detail.album);
  const matched = state.queue.findIndex(item => {
    if (persistentId && item.id.trim().toUpperCase() === persistentId) return true;
    if (title && queueText(item.title) !== title) return false;
    if (artist && queueText(item.artist) !== artist) return false;
    if (album && queueText(item.album) !== album) return false;
    return !!(title || artist || album);
  });
  return matched >= 0 ? matched : 0;
}

function handlePreviewCommand(event: Event) {
  const state = snapshot.state;
  if (!PREVIEW_PLAYER || !state) return;
  const detail = (event as CustomEvent<Record<string, unknown>>).detail || {};
  let next = state;
  if (detail.type === "control") {
    const action = String(detail.action || "");
    if (action === "playpause") next = { ...state, nowPlaying: { ...state.nowPlaying, playing: !state.nowPlaying.playing } };
    else if (action === "play" || action === "pause") next = { ...state, nowPlaying: { ...state.nowPlaying, playing: action === "play" } };
    else if (action === "next") next = selectPreviewQueueItem(state, state.currentIndex + 1 < state.queue.length ? state.currentIndex + 1 : 0);
    else if (action === "previous") next = selectPreviewQueueItem(state, state.currentIndex > 0 ? state.currentIndex - 1 : state.queue.length - 1);
    else if (action === "repeat") next = { ...state, repeatMode: state.repeatMode === "none" ? "all" : state.repeatMode === "all" ? "one" : "none" };
    else if (action === "shuffle") next = { ...state, shuffleMode: state.shuffleMode === "off" ? "songs" : "off" };
  } else if (detail.type === "seek") {
    next = { ...state, nowPlaying: { ...state.nowPlaying, elapsed: Math.min(state.nowPlaying.duration, Number(detail.position) || 0) } };
  } else if (detail.type === "queue-play") {
    next = selectPreviewQueueItem(state, Number(detail.index) || 0);
  } else if (detail.type === "queue-move") {
    const queue = [...state.queue], from = Number(detail.from), to = Number(detail.to);
    const [item] = queue.splice(from, 1);
    if (item) queue.splice(to, 0, item);
    next = { ...state, queue, currentIndex: queue.findIndex(track => track.current) };
  } else if (detail.type === "queue-remove") {
    const queue = state.queue.filter((_, index) => index !== Number(detail.index));
    next = { ...state, queue, currentIndex: queue.findIndex(track => track.current) };
  } else if (detail.type === "queue-clear-upcoming") {
    const currentIndex = state.queue.findIndex(track => track.current);
    const queue = currentIndex >= 0
      ? state.queue.filter((track, index) => index <= currentIndex || track.preservedOnClear)
      : state.queue;
    next = { ...state, queue, currentIndex };
  } else if (detail.type === "sample-play" || detail.type === "track-action") {
    const action = String(detail.action || "play");
    if (action === "play" || action === "playpause" || action === "shuffle") {
      next = selectPreviewQueueItem(state, action === "shuffle" && detail.randomStart === true && state.queue.length > 0
        ? Math.floor(Math.random() * state.queue.length) : previewCommandQueueIndex(state, detail));
      next = {
        ...next,
        queueTitle: String(detail.queueTitle || state.queueTitle || "Danh sách mẫu"),
        shuffleMode: action === "shuffle" ? "songs" : "off",
        repeatMode: detail.sessionMode?'none':next.repeatMode,
      };
    }
  }
  publish({ state: next, loading: false, error: "" });
}

function start() {
  if ((!NATIVE_APP && !PREVIEW_PLAYER) || clockTimer) return;
  if(!plannedQueue)plannedQueue=loadSavedPlannedQueue();
  if (NATIVE_APP && !PREVIEW_PLAYER) {
    stopNativeCompletedPlaySync ??= startNativeCompletedPlaySync();
    void refreshNativePlayer().finally(() => {
      void flushNativeCompletedPlays(true);
      void syncCloudPlaysInNativeApp().catch(() => undefined);
      scheduleNativePlayerPoll();
    });
  }
  let lastClockTick=performance.now();
  const startClockTimer = () => {
    if (clockTimer) return;
    lastClockTick = performance.now();
    clockTimer = setInterval(() => {
      const tick=performance.now();
      const delta=(tick-lastClockTick)/1000;
      lastClockTick=tick;
      if (document.hidden) return;
      if (interactionActive) return;
      const state = snapshot.state;
      if (!state?.nowPlaying.playing || state.nowPlaying.elapsed >= state.nowPlaying.duration) return;
      publish({ ...snapshot, state: { ...state, nowPlaying: { ...state.nowPlaying, elapsed: Math.min(state.nowPlaying.duration, nativeMeterElapsed() ?? (state.nowPlaying.elapsed + delta)) } } });
    }, 1000);
  };
  const stopClockTimer = () => {
    if (!clockTimer) return;
    clearInterval(clockTimer);
    clockTimer = null;
  };
  if (!document.hidden) startClockTimer();
  if (PREVIEW_PLAYER) window.addEventListener(PREVIEW_PLAYER_COMMAND_EVENT, handlePreviewCommand);
  else {
    window.addEventListener(NATIVE_QUEUE_PLANNED_EVENT, handleNativeQueuePlanned);
    visibilityListener = () => {
      if (document.hidden) {
        stopClockTimer();
        if (pollTimer) clearTimeout(pollTimer);
        pollTimer = null;
      } else {
        startClockTimer();
        scheduleNativePlayerPoll();
      }
    };
    document.addEventListener('visibilitychange', visibilityListener);
    stopForegroundRefresh=subscribeAppForeground(()=>{
      startClockTimer();
      void refreshNativePlayer().finally(scheduleNativePlayerPoll);
      flushCompletedPlaysOnFocus();
    });
  }
}

function stop() {
  if (pollTimer) clearTimeout(pollTimer);
  if (clockTimer) clearInterval(clockTimer);
  pollTimer = null;
  clockTimer = null;
  stopNativeCompletedPlaySync?.();
  stopNativeCompletedPlaySync = null;
  window.removeEventListener(PREVIEW_PLAYER_COMMAND_EVENT, handlePreviewCommand);
  window.removeEventListener(NATIVE_QUEUE_PLANNED_EVENT, handleNativeQueuePlanned);
  if (visibilityListener) document.removeEventListener('visibilitychange', visibilityListener);
  visibilityListener = null;
  stopForegroundRefresh?.();stopForegroundRefresh=null;
}

export function subscribeNativePlayer(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) stop();
  };
}

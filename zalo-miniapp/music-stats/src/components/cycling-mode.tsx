import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  controlNativePlayer,
  playNativeQueueItem,
  seekNativePlayer,
  setNativeCyclingPresentation,
  type NativeNowPlaying,
} from '@/lib/ios-bridge';
import { nativePlayerSnapshot, refreshNativePlayer, subscribeNativePlayer } from '@/lib/native-player';
import { NativePlayerLyrics } from './native-player';

export const OPEN_CYCLING_MODE_EVENT = 'stats:open-cycling-mode';
const SLEEP_TIMEOUT_KEY = 'stats:cycling-sleep-sec:v1';
const SLEEP_OPTIONS = [10, 20, 30, 60, 0] as const;
type SleepSeconds = (typeof SLEEP_OPTIONS)[number];
const TRACK_CHANGE_WAKE_MS = 6000;

export function openCyclingMode() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OPEN_CYCLING_MODE_EVENT));
  }
}

function readSleepSeconds(): SleepSeconds {
  try {
    const item = window.localStorage.getItem(SLEEP_TIMEOUT_KEY);
    if (item === null) return 10;
    const raw = Number(item);
    if (raw === 10 || raw === 20 || raw === 30 || raw === 60 || raw === 0) return raw;
  } catch {}
  return 10;
}

function saveSleepSeconds(value: SleepSeconds) {
  try {
    window.localStorage.setItem(SLEEP_TIMEOUT_KEY, String(value));
  } catch {}
}

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function fmtTotalRemaining(sec: number): string {
  const mins = Math.round(Math.max(0, Number.isFinite(sec) ? sec : 0) / 60);
  if (mins < 1) return '<1p';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? (m > 0 ? `${h}g ${m}p` : `${h}g`) : `${m}p`;
}

function currentElapsed(now: NativeNowPlaying | undefined, tickMs: number): number {
  if (!now) return 0;
  const base = Number.isFinite(now.elapsedPrecise) ? Number(now.elapsedPrecise) : Number(now.elapsed || 0);
  const sampled = Number.isFinite(now.sampledAt) ? Math.max(0, tickMs / 1000 - Number(now.sampledAt)) : 0;
  const duration = Number.isFinite(now.durationPrecise) && Number(now.durationPrecise) > 0
    ? Number(now.durationPrecise)
    : Number(now.duration || 0);
  const raw = Math.max(0, base) + (now.playing ? sampled : 0);
  return duration > 0 ? Math.min(duration, raw) : raw;
}

export function CyclingModeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="3.5" width="16" height="17" rx="3.2" />
      <path d="M8 8.5h8 M8 12.5h5.5 M8 16h8" />
    </svg>
  );
}

export function CyclingModeHost({ notify }: { notify: (message: string) => void }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_CYCLING_MODE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CYCLING_MODE_EVENT, onOpen);
  }, []);

  if (!open) return null;
  return createPortal(<CyclingModeOverlay onClose={() => setOpen(false)} notify={notify} />, document.body);
}

function CyclingModeOverlay({ onClose, notify }: { onClose: () => void; notify: (message: string) => void }) {
  const snapshot = useSyncExternalStore(subscribeNativePlayer, nativePlayerSnapshot, nativePlayerSnapshot);
  const state = snapshot.state;
  const now = state?.nowPlaying;

  const [sleepSec, setSleepSec] = useState<SleepSeconds>(readSleepSeconds);
  const [dimmed, setDimmed] = useState(false);
  const [showLyrics, setShowLyrics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tickMs, setTickMs] = useState(() => Date.now());
  const idleTimerRef = useRef<number | null>(null);
  const dimmedRef = useRef(dimmed);
  dimmedRef.current = dimmed;

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const scheduleSleep = useCallback(
    (delayMs?: number) => {
      clearIdleTimer();
      const targetMs = delayMs ?? (sleepSec > 0 ? sleepSec * 1000 : 0);
      if (targetMs <= 0) return;
      idleTimerRef.current = window.setTimeout(() => {
        setDimmed(true);
      }, targetMs);
    },
    [clearIdleTimer, sleepSec],
  );

  // Sync native iOS idle-timer & brightness whenever open or dimmed changes.
  useEffect(() => {
    void setNativeCyclingPresentation(true, dimmed);
  }, [dimmed]);

  // Ensure native brightness and idle timer are always restored on close/unmount.
  useEffect(() => {
    return () => {
      clearIdleTimer();
      void setNativeCyclingPresentation(false, false);
    };
  }, [clearIdleTimer]);

  // Start / reset auto-sleep timer when awake or sleepSec changes.
  useEffect(() => {
    if (!dimmed) scheduleSleep();
    else clearIdleTimer();
    return clearIdleTimer;
  }, [dimmed, sleepSec, scheduleSleep, clearIdleTimer]);

  // Escape key support for preview/desktop testing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (dimmedRef.current) setDimmed(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Live 1s clock + progress tick (paused while OLED-sleeping to save battery).
  useEffect(() => {
    if (dimmed) return;
    setTickMs(Date.now());
    const id = window.setInterval(() => setTickMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [dimmed]);

  // Auto-wake briefly when the active track changes while OLED-sleeping.
  const trackKey = now ? `${now.persistentID || ''}\u001f${now.trackID || ''}\u001f${now.title || ''}` : '';
  const prevTrackKeyRef = useRef(trackKey);
  useEffect(() => {
    if (!trackKey || trackKey === prevTrackKeyRef.current) return;
    prevTrackKeyRef.current = trackKey;
    if (dimmedRef.current) {
      setDimmed(false);
      if (sleepSec > 0) scheduleSleep(Math.min(TRACK_CHANGE_WAKE_MS, sleepSec * 1000));
    }
  }, [trackKey, sleepSec, scheduleSleep]);

  const allUpcoming = useMemo(() => {
    const queue = state?.queue || [];
    if (!queue.length) return [];
    const currentIdx = (() => {
      const idx = queue.findIndex(item => item.current);
      return idx >= 0 ? idx : (state?.currentIndex ?? -1);
    })();
    return queue
      .map((item, index) => ({ item, index }))
      .filter(({ item, index }) => (item.upcoming ?? index > currentIdx));
  }, [state]);
  const upcoming = useMemo(() => allUpcoming.slice(0, 5), [allUpcoming]);

  const wake = useCallback(() => {
    setDimmed(false);
    scheduleSleep();
  }, [scheduleSleep]);

  const bumpActivity = useCallback(() => {
    if (!dimmedRef.current) scheduleSleep();
  }, [scheduleSleep]);

  const cycleSleepSec = () => {
    const idx = SLEEP_OPTIONS.indexOf(sleepSec);
    const next = SLEEP_OPTIONS[(idx + 1) % SLEEP_OPTIONS.length];
    setSleepSec(next);
    saveSleepSeconds(next);
  };

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    bumpActivity();
    setBusy(true);
    try {
      await fn();
      void refreshNativePlayer();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Chưa điều khiển được trình phát.');
    } finally {
      setBusy(false);
    }
  };

  const duration = now
    ? (Number.isFinite(now.durationPrecise) && Number(now.durationPrecise) > 0 ? Number(now.durationPrecise) : Number(now.duration || 0))
    : 0;
  const elapsed = currentElapsed(now, tickMs);
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (elapsed / duration) * 100)) : 0;
  const remaining = duration > 0 ? Math.max(0, duration - elapsed) : 0;
  const totalRemainingSec = remaining + allUpcoming.reduce((sum, { item }) => sum + Math.max(0, Number(item.duration || 0)), 0);

  return (
    <div
      className="cycling-mode-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Chế độ Tối giản"
      onPointerDown={bumpActivity}
    >
      <header className="cycling-top-bar">
        <button
          type="button"
          className="cycling-close-btn"
          onClick={onClose}
          aria-label="Thoát chế độ Tối giản"
        >
          ✕
        </button>
      </header>

      <section className="cycling-now" aria-label="Bài đang phát">
        <div className="cycling-now-head">
          <div className="cycling-now-heading">
            <div className="cycling-now-title">{now?.title || 'Chưa có bài đang phát'}</div>
            <div className="cycling-now-sub">
              {now?.subtitle && <span className="cycling-now-artist">{now.subtitle}</span>}
              {now?.year && <span className="cycling-now-year">{now.year}</span>}
            </div>
          </div>
          {now?.title && (
            <button
              type="button"
              className={`cycling-lyrics-btn${showLyrics ? ' on' : ''}`}
              aria-label={showLyrics ? 'Ẩn lời bài hát' : 'Mở lời bài hát'}
              aria-pressed={showLyrics}
              onClick={() => { bumpActivity(); setShowLyrics(v => !v); }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 6h11 M3 12h8 M3 18h6 M18 16V5l3 2" />
                <ellipse cx="15.5" cy="17.5" rx="2.5" ry="2" />
              </svg>
            </button>
          )}
        </div>
        <div className="cycling-progress-wrap" aria-hidden="true">
          <div className="cycling-progress-track">
            <div className="cycling-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="cycling-progress-times">
            <span>{fmtSec(elapsed)}</span>
            <span>-{fmtSec(remaining)}</span>
          </div>
        </div>
      </section>

      {showLyrics && now?.title ? (
        <section className="cycling-lyrics-pane" aria-label="Lời bài hát">
          <NativePlayerLyrics
            key={now.trackID || now.persistentID || `${now.subtitle}:${now.title}`}
            trackID={now.trackID}
            title={now.title}
            artist={now.subtitle}
            album={now.album}
            duration={duration}
            elapsed={elapsed}
            synced={true}
            autoScrollOnly={true}
            onSeek={at => {
              bumpActivity();
              void seekNativePlayer(Math.max(0, Math.min(duration || at, at))).then(() => void refreshNativePlayer()).catch(() => {});
            }}
          />
        </section>
      ) : (
      <section className="cycling-upnext" aria-label="Các bài tiếp theo">
        <div className="cycling-upnext-label">
          <span className="cycling-upnext-title">
            <span>TIẾP THEO</span>
            <button
              type="button"
              className={`cycling-shuffle-btn${state?.shuffleMode === 'songs' ? ' on' : ''}`}
              disabled={busy}
              aria-pressed={state?.shuffleMode === 'songs'}
              aria-label={state?.shuffleMode === 'songs' ? 'Tắt phát ngẫu nhiên' : 'Bật phát ngẫu nhiên'}
              onClick={() => void runAction(() => controlNativePlayer('shuffle'))}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
              </svg>
            </button>
          </span>
          {allUpcoming.length > 0 && <span className="cycling-upnext-meta">{allUpcoming.length}♪ -{fmtTotalRemaining(totalRemainingSec)}</span>}
        </div>
        {upcoming.length > 0 ? (
          <div className="cycling-upnext-list">
            {upcoming.map(({ item, index }, i) => (
              <button
                key={`${item.id || item.title}-${index}`}
                type="button"
                className="cycling-upnext-row"
                disabled={busy}
                onClick={() => void runAction(() => playNativeQueueItem(index))}
                aria-label={`Phát ngay bài tiếp theo ${i + 1}: ${item.title} — ${item.artist}`}
              >
                <span className="cycling-upnext-idx">{i + 1}</span>
                <span className="cycling-upnext-copy">
                  <strong>{item.title}</strong>
                  <span>{item.artist}{item.year ? ` · ${item.year}` : ''}</span>
                </span>
                {item.duration > 0 && <span className="cycling-upnext-dur">{fmtSec(item.duration)}</span>}
              </button>
            ))}
          </div>
        ) : (
          <div className="cycling-upnext-empty">Hết danh sách phát tiếp theo</div>
        )}
      </section>
      )}

      <footer className="cycling-controls" aria-label="Điều khiển phát nhạc">
        <button
          type="button"
          className="cycling-ctrl-btn"
          disabled={busy}
          onClick={() => void runAction(() => controlNativePlayer('previous'))}
          aria-label="Bài trước"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 5h2.4v14H6zM18.5 6.2v11.6c0 .8-.9 1.3-1.6.9l-8.5-5.8a1 1 0 0 1 0-1.7l8.5-5.8c.7-.5 1.6 0 1.6.8Z" />
          </svg>
        </button>
        <button
          type="button"
          className={`cycling-ctrl-btn cycling-ctrl-play${now?.playing ? ' playing' : ''}`}
          disabled={busy}
          onClick={() => void runAction(() => controlNativePlayer('playpause'))}
          aria-label={now?.playing ? 'Tạm dừng' : 'Phát'}
        >
          {now?.playing ? (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6.5 5h4v14h-4zm7 0h4v14h-4z" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M7 5.4v13.2c0 .9 1 1.4 1.7.9l10.2-6.6a1.1 1.1 0 0 0 0-1.8L8.7 4.5C8 4 7 4.5 7 5.4Z" />
            </svg>
          )}
        </button>
        <button
          type="button"
          className="cycling-ctrl-btn"
          disabled={busy}
          onClick={() => void runAction(() => controlNativePlayer('next'))}
          aria-label="Bài tiếp theo"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15.6 5H18v14h-2.4zM5.5 6.2v11.6c0 .8.9 1.3 1.6.9l8.5-5.8a1 1 0 0 0 0-1.7L7.1 5.4c-.7-.5-1.6 0-1.6.8Z" />
          </svg>
        </button>
      </footer>

      <div className="cycling-bottom-actions">
        <button
          type="button"
          className={`cycling-chip${sleepSec > 0 ? ' on' : ''}`}
          onClick={cycleSleepSec}
          aria-label={sleepSec > 0 ? `Tự ngủ màn hình sau ${sleepSec} giây` : 'Giữ màn hình luôn sáng'}
        >
          {sleepSec > 0 ? `Ngủ ${sleepSec}s` : 'Luôn sáng'}
        </button>
        <button
          type="button"
          className="cycling-chip"
          onClick={() => setDimmed(true)}
          aria-label="Tắt màn hình OLED ngay"
        >
          Tắt màn
        </button>
      </div>

      {dimmed && (
        <button
          type="button"
          className="cycling-oled-curtain"
          onClick={wake}
          aria-label="Màn hình đang ngủ OLED · chạm bất kỳ đâu để mở lại ngay"
        >
          <span className="cycling-oled-hint">Chạm để mở lại</span>
        </button>
      )}
    </div>
  );
}

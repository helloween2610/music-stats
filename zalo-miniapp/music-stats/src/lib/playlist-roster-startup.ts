export type PlaylistRosterPreparationResult = {
  ready: boolean;
  retryable: boolean;
  stage: string;
};

type Timer = ReturnType<typeof setTimeout>;
type IdleHandle = number;

export type PlaylistRosterStartupOptions = {
  attempt: () => Promise<PlaylistRosterPreparationResult>;
  isOnline: () => boolean;
  isHidden: () => boolean;
  setTimer?: (callback: () => void, delay: number) => Timer;
  clearTimer?: (timer: Timer) => void;
  requestIdle?: (callback: () => void, options: {timeout: number}) => IdleHandle;
  cancelIdle?: (handle: IdleHandle) => void;
  initialDelayMs?: number;
  retryDelaysMs?: number[];
  onStage?: (stage: string, attempt: number) => void;
};

/**
 * Schedule the one-time device roster repair independently of optional page
 * warmup. Timers and idle callbacks are paused while iOS is backgrounded; a
 * foreground/online event resumes the remaining bounded attempts.
 */
export function createPlaylistRosterStartupScheduler(options: PlaylistRosterStartupOptions) {
  const setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
  const clearTimer = options.clearTimer ?? (timer => clearTimeout(timer));
  const delays = [options.initialDelayMs ?? 1_500, ...(options.retryDelaysMs ?? [3_000, 10_000])];
  let timer: Timer | undefined;
  let idle: IdleHandle | undefined;
  let running = false;
  let stopped = false;
  let ready = false;
  let terminal = false;
  let attempts = 0;

  const clearPending = () => {
    if (timer !== undefined) { clearTimer(timer); timer = undefined; }
    if (idle !== undefined) { options.cancelIdle?.(idle); idle = undefined; }
  };
  const runnable = () => !stopped && !ready && !terminal && !running
    && options.isOnline() && !options.isHidden();

  const run = async () => {
    idle = undefined;
    if (!runnable()) return;
    running = true;
    attempts += 1;
    options.onStage?.('attempt', attempts);
    let result: PlaylistRosterPreparationResult;
    try {
      result = await options.attempt();
    } catch {
      result = {ready: false, retryable: true, stage: 'attempt-error'};
    }
    running = false;
    options.onStage?.(result.stage, attempts);
    if (result.ready) { ready = true; clearPending(); return; }
    if (!result.retryable) { terminal = true; clearPending(); return; }
    scheduleNext();
  };

  const enqueue = () => {
    timer = undefined;
    if (!runnable()) return;
    if (options.requestIdle) idle = options.requestIdle(() => { void run(); }, {timeout: 1_500});
    else void run();
  };
  const scheduleNext = (resume = false) => {
    if (!runnable() || timer !== undefined || idle !== undefined || attempts >= delays.length) return;
    const delay = resume ? 0 : (delays[attempts] ?? 0);
    timer = setTimer(enqueue, delay);
    options.onStage?.('scheduled', attempts + 1);
  };

  return {
    start() { scheduleNext(); },
    pause() { clearPending(); options.onStage?.('paused', attempts); },
    resume() { scheduleNext(true); },
    online() { scheduleNext(true); },
    stop() { stopped = true; clearPending(); },
    state() { return {ready, terminal, running, attempts, pending: timer !== undefined || idle !== undefined}; },
  };
}

export type PlayNextMetricAction = 'next' | 'after' | 'last';

type TimerHandle = ReturnType<typeof setTimeout>;
type GestureScheduler = {
  set: (callback: () => void, delay: number) => TimerHandle;
  clear: (handle: TimerHandle) => void;
};

const DEFAULT_SCHEDULER: GestureScheduler = {
  set: (callback, delay) => setTimeout(callback, delay),
  clear: handle => clearTimeout(handle),
};

/**
 * Arbitrates the compact last-played metric without leaking a gesture to its
 * containing song row: tap = Play Next; hold = Play Last on Mac and iPhone.
 */
export function createPlayNextMetricGesture(
  run: (action: PlayNextMetricAction) => void,
  scheduler: GestureScheduler = DEFAULT_SCHEDULER,
  options: { holdMs?: number; moveTolerance?: number; holdAction?: PlayNextMetricAction | null } = {},
) {
  const holdMs = options.holdMs ?? 500;
  const moveTolerance = options.moveTolerance ?? 10;
  let holdTimer: TimerHandle | undefined;
  let origin: { x: number; y: number } | undefined;
  let moved = false;
  let held = false;
  const clearHold = () => {
    if (holdTimer !== undefined) scheduler.clear(holdTimer);
    holdTimer = undefined;
    origin = undefined;
  };
  const fire = (action: PlayNextMetricAction) => run(action);

  return {
    pointerDown(x: number, y: number) {
      clearHold();
      origin = { x, y };
      moved = false;
      held = false;
      holdTimer = scheduler.set(() => {
        holdTimer = undefined;
        origin = undefined;
        held = true;
        const action = options.holdAction === undefined ? 'last' : options.holdAction;
        if (action) fire(action);
      }, holdMs);
    },
    pointerMove(x: number, y: number) {
      if (!origin || Math.hypot(x - origin.x, y - origin.y) <= moveTolerance) return;
      moved = true;
      clearHold();
    },
    pointerUp() {
      clearHold();
    },
    pointerCancel() {
      moved = true;
      clearHold();
    },
    click() {
      if (held || moved) {
        held = false;
        moved = false;
        return;
      }
      fire('next');
    },
    destroy() {
      clearHold();
      moved = false;
      held = false;
    },
  };
}

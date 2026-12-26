import { useEffect, useRef } from 'react';
import {
  readGesturePreferences,
  subscribeGesturePreferences,
  GESTURE_ACTIONS,
  GESTURE_ITEM_ACTIONS,
  type GestureAction,
  type GestureItemAction,
  type GestureId,
  type GesturePreferences,
} from '@/lib/gesture-preferences';
import { recognizeDrawGesture, type DrawPoint } from '@/lib/draw-gesture';
import { MultiswipeTracker, type MultiswipeDirection } from '@/lib/multiswipe-tracker';

type Direction = 'north' | 'south' | 'east' | 'west' | 'northeast' | 'northwest' | 'southeast' | 'southwest';
type Point = { x: number; y: number; eligible: boolean };
type MultiDirection = MultiswipeDirection;
type ResolvedGestureAction = GestureAction | GestureItemAction;

const MIN_DISTANCE = 30;
const SHORT_DIAGONAL_MAX = 125;
const MULTISWIPE_LONG_PRESS = 420;
const ACTION_COOLDOWN = 550;
const TWO_FINGER_DISTANCE = 30;

function directionFor(dx: number, dy: number, minimum = MIN_DISTANCE): Direction | null {
  const x = Math.abs(dx), y = Math.abs(dy);
  if (Math.max(x, y) < minimum) return null;
  if (x > y * 1.8) return dx > 0 ? 'east' : 'west';
  if (y > x * 1.8) return dy > 0 ? 'south' : 'north';
  if (x < minimum * .7 || y < minimum * .7) return null;
  if (dx > 0 && dy > 0) return 'southeast';
  if (dx > 0 && dy < 0) return 'northeast';
  if (dx < 0 && dy > 0) return 'southwest';
  return 'northwest';
}

function twoFingerId(direction: Direction): GestureId {
  return `two_finger_swipe_${direction}` as GestureId;
}

function twoFingerDistanceId(kind: 'pinch' | 'spread'): GestureId {
  return `two_finger_${kind}` as GestureId;
}

function twoFingerAngle(first: Point, second: Point) {
  return Math.atan2(second.y - first.y, second.x - first.x) * 180 / Math.PI;
}

function multiId(sequence: MultiDirection[]): GestureId {
  return `multiswipe_${sequence.join('_')}` as GestureId;
}

function isInteractiveTarget(target: EventTarget | null) {
  const element = target instanceof Element ? target : null;
  if (!element) return false;
  // Song/album/artist/playlist items are buttons or links themselves. Keep them
  // eligible; only controls with an incompatible drag or text-entry gesture are
  // excluded here.
  return Boolean(element.closest('input,textarea,select,[contenteditable="true"],.native-player-scrubber,.page-switcher-toggle,.shortcut-sheet'));
}

function isQueueTarget(target: EventTarget | null) {
  const element = target instanceof Element ? target : null;
  return Boolean(element?.closest('.native-queue-row'));
}

function angleDelta(current: number, previous: number) {
  let delta = current - previous;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;
  return delta;
}

function actionLabel(action: ResolvedGestureAction) {
  return [...GESTURE_ACTIONS, ...GESTURE_ITEM_ACTIONS].find(item => item.value === action)?.label || String(action);
}

export function GlobalGestureHandler({ onAction: _onAction, onFeedback }: { onAction: (action: ResolvedGestureAction) => void; onFeedback?: (message: string) => void }) {
  const preferences = useRef<GesturePreferences>(readGesturePreferences());

  useEffect(() => subscribeGesturePreferences(value => { preferences.current = value; }), []);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof PointerEvent === 'undefined') return;
    const pointers = new Map<number, Point>();
    let twoFingerStart: { x: number; y: number; distance: number; angle: number; rotation: number; moved: boolean; handled: boolean; target: HTMLElement | null } | null = null;
    let single: {
      id: number;
      x: number;
      y: number;
      eligible: boolean;
      target: HTMLElement | null;
      sequence: MultiDirection[];
      pendingSequence: MultiDirection[] | null;
      multiswipe: MultiswipeTracker;
      continuousHandled: boolean;
      armed: boolean;
      path: DrawPoint[];
      armTimer?: ReturnType<typeof setTimeout>;
    } | null = null;
    let lastActionAt = 0;
    let touchMode = false;

    const hasConfiguredMultiswipe = () => Object.entries(preferences.current)
      .some(([id, action]) => id.startsWith('multiswipe_') && action.startsWith('item-') && action !== 'item-none');
    const hasConfiguredDrawGesture = () => false;
    const hasConfiguredLongPressGesture = () => hasConfiguredMultiswipe() || hasConfiguredDrawGesture();
    const hasConfiguredMultiswipeAction = (id: GestureId) => {
      const action = preferences.current[id];
      return Boolean(action?.startsWith('item-') && action !== 'item-none');
    };
    const hasConfiguredContinuation = (sequence: MultiDirection[]) => {
      const prefix = `multiswipe_${sequence.join('_')}_`;
      return Object.entries(preferences.current)
        .some(([id, action]) => id.startsWith(prefix) && action.startsWith('item-') && action !== 'item-none');
    };
    const gestureHost = (target: Element | null) => target?.closest<HTMLElement>('[data-shortcut-key],.native-queue-row,.native-mini-player') || null;
    const multiswipeBlocked = (target: EventTarget | null) => {
      const element = target instanceof Element ? target : null;
      return Boolean(element?.closest('.native-player-page,.native-queue-row'));
    };
    const dispatchGestureEvent = (target: HTMLElement | null, name: string, detail: Record<string, unknown> = {}) => {
      const host = gestureHost(target);
      if (host) host.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: { key: host.dataset.shortcutKey, ...detail } }));
    };
    const clearArmTimer = (gesture: typeof single) => {
      if (gesture?.armTimer) clearTimeout(gesture.armTimer);
      if (gesture) gesture.armTimer = undefined;
    };

    const run = (id: GestureId, event?: Event, target: HTMLElement | null = null) => {
      const action = preferences.current[id];
      if (!action?.startsWith('item-') || action === 'item-none') return false;
      const now = performance.now();
      if (now - lastActionAt < ACTION_COOLDOWN) return false;
      const item = target?.closest<HTMLElement>('[data-shortcut-key]');
      const queue = target?.closest<HTMLElement>('.native-queue-row');
      const queueAction = action === 'item-delete-queue' || action === 'item-clear-queue';
      const host = item || queue;
      if (!host || (queue && !queueAction) || (item && isQueueTarget(item) && !queueAction)) return false;
      host.dispatchEvent(new CustomEvent('gesture-item-action', { bubbles: true, detail: { action, key: host.dataset.shortcutKey } }));
      dispatchGestureEvent(host, 'gesture-multiswipe-complete');
      onFeedback?.(actionLabel(action));
      lastActionAt = now;
      if (event?.cancelable) event.preventDefault();
      return true;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (touchMode) return;
      if (event.pointerType !== 'touch' || isInteractiveTarget(event.target)) return;
      if (!gestureHost(event.target instanceof Element ? event.target : null)) return;
      const eligible = !multiswipeBlocked(event.target);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, eligible });
      if (pointers.size === 1) {
        const nextSingle = {
        id: event.pointerId, x: event.clientX, y: event.clientY,
        eligible,
        target: event.target instanceof Element ? event.target.closest<HTMLElement>('[data-shortcut-key],.native-queue-row,.native-mini-player') : null,
        sequence: [], pendingSequence: null, multiswipe: new MultiswipeTracker(event.clientX, event.clientY),
        continuousHandled: false,
        armed: false,
        path: [{ x: event.clientX, y: event.clientY }],
        };
        single = nextSingle;
      if (hasConfiguredLongPressGesture() && eligible) {
        single.armTimer = setTimeout(() => {
          if (!single || single.id !== event.pointerId || !single.eligible) return;
          single.armed = true;
          dispatchGestureEvent(single.target, 'gesture-multiswipe-armed');
        }, MULTISWIPE_LONG_PRESS);
      }
      }
      if (pointers.size === 2) {
        const values = [...pointers.values()];
        const first = single?.target || (event.target instanceof Element ? event.target.closest<HTMLElement>('[data-shortcut-key],.native-mini-player') : null);
        twoFingerStart = {
          x: (values[0].x + values[1].x) / 2,
          y: (values[0].y + values[1].y) / 2,
          distance: Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y),
          angle: twoFingerAngle(values[0], values[1]),
          rotation: 0,
          moved: false,
          handled: false,
          target: first,
        };
        clearArmTimer(single);
        single = null;
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (touchMode) return;
      const point = pointers.get(event.pointerId);
      if (!point) return;
      point.x = event.clientX;
      point.y = event.clientY;
      if (pointers.size === 1 && single?.id === event.pointerId && !single.armed && Math.hypot(event.clientX - single.x, event.clientY - single.y) > 10) {
        clearArmTimer(single);
      }
      if (pointers.size === 1 && single?.id === event.pointerId) {
        trackContinuousSingle(event.clientX, event.clientY, event);
        if (single.armed && event.cancelable) event.preventDefault();
      }
      if (pointers.size !== 2 || !twoFingerStart || twoFingerStart.handled) return;
      const values = [...pointers.values()];
      const distance = Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y);
      const distanceDelta = distance - twoFingerStart.distance;
      if (Math.abs(distanceDelta) >= TWO_FINGER_DISTANCE) {
        const id = twoFingerDistanceId(distanceDelta < 0 ? 'pinch' : 'spread');
        twoFingerStart.moved = true;
        if (run(id, event)) twoFingerStart.handled = true;
      }
      if (twoFingerStart.handled) return;
      const angle = twoFingerAngle(values[0], values[1]);
      twoFingerStart.rotation += angleDelta(angle, twoFingerStart.angle);
      twoFingerStart.angle = angle;
      if (Math.abs(twoFingerStart.rotation) >= 45) {
        const id: GestureId = twoFingerStart.rotation > 0 ? 'rotate_cw' : 'rotate_ccw';
        twoFingerStart.moved = true;
        if (run(id, event)) twoFingerStart.handled = true;
      }
      if (twoFingerStart.handled) return;
      const dx = (values[0].x + values[1].x) / 2 - twoFingerStart.x;
      const dy = (values[0].y + values[1].y) / 2 - twoFingerStart.y;
      const direction = directionFor(dx, dy);
      if (!direction) return;
      twoFingerStart.moved = true;
      if (run(twoFingerId(direction), event)) twoFingerStart.handled = true;
    };

    const trackContinuousSingle = (x: number, y: number, event: Event) => {
      if (!single || !single.eligible || !single.armed || single.continuousHandled) return;
      const lastPathPoint = single.path[single.path.length - 1];
      if (!lastPathPoint || Math.hypot(x - lastPathPoint.x, y - lastPathPoint.y) >= 3) single.path.push({ x, y });
      const nextSequence = single.multiswipe.move(x, y);
      if (nextSequence) {
        single.sequence = nextSequence;
        if (nextSequence.length > 1) {
          const nextId = multiId(nextSequence);
          const deferUntilRelease = hasConfiguredDrawGesture() || hasConfiguredContinuation(nextSequence);
          if (hasConfiguredMultiswipeAction(nextId)) single.pendingSequence = nextSequence;
          if (!deferUntilRelease && run(nextId, event, single.target)) single.continuousHandled = true;
        }
      }
    };

    const finishSingle = (id: number, endX: number, endY: number, event: Event) => {
      if (!single || single.id !== id || !single.eligible) {
        single = null;
        return;
      }
      clearArmTimer(single);
      const continuousHandled = single.continuousHandled;
      const pendingSequence = single.pendingSequence;
      const wasArmed = single.armed;
      const path = [...single.path, { x: endX, y: endY }];
      const dx = endX - single.x;
      const dy = endY - single.y;
      const distance = Math.hypot(dx, dy);
      const direction = directionFor(dx, dy);
      const startTarget = single.target;
      single = null;
      if (wasArmed) {
        const drawId = recognizeDrawGesture(path);
        const drawHandled = !continuousHandled && drawId
          ? run(drawId, event, startTarget)
          : false;
        const pendingHandled = !continuousHandled && !drawHandled && pendingSequence
          ? run(multiId(pendingSequence), event, startTarget)
          : false;
        if (!continuousHandled && !drawHandled && !pendingHandled && startTarget) dispatchGestureEvent(startTarget, 'gesture-multiswipe-ended', { moved: distance > 10 });
        return;
      }
      if (!direction) return;
      const isDiagonal = direction === 'northeast' || direction === 'northwest' || direction === 'southeast' || direction === 'southwest';
      if (distance <= SHORT_DIAGONAL_MAX && isDiagonal && run('short_diagonal_swipe', event, startTarget)) {
        return;
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      if (touchMode) return;
      const point = pointers.get(event.pointerId);
      if (!point) return;
      if (pointers.size === 2 && twoFingerStart) {
        pointers.delete(event.pointerId);
        if (pointers.size < 2) twoFingerStart = null;
        return;
      }
      pointers.delete(event.pointerId);
      finishSingle(event.pointerId, event.clientX, event.clientY, event);
    };

    const onPointerCancel = (event: PointerEvent) => {
      if (touchMode) return;
      // iOS may cancel a pointer when its scroll view takes ownership. Keep a
      // valid directional stroke so it can still form the first half of a
      // multiswipe instead of silently discarding it.
      if (pointers.size === 1 && single?.id === event.pointerId) finishSingle(event.pointerId, event.clientX, event.clientY, event);
      pointers.delete(event.pointerId);
      single = null;
      twoFingerStart = null;
    };

    const touchTarget = (event: TouchEvent) => event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-shortcut-key],.native-mini-player')
      : null;
    const onTouchStart = (event: TouchEvent) => {
      if (isInteractiveTarget(event.target)) return;
      if (!gestureHost(event.target instanceof Element ? event.target : null)) return;
      // Some iOS WebViews emit pointerdown before touchstart. Discard that
      // provisional pointer state so one finger cannot become two gestures.
      if (!touchMode) {
        pointers.clear();
        single = null;
        twoFingerStart = null;
      }
      touchMode = true;
      for (const touch of Array.from(event.changedTouches)) {
        const eligible = !multiswipeBlocked(event.target);
        pointers.set(touch.identifier, { x: touch.clientX, y: touch.clientY, eligible });
        if (pointers.size === 1) {
          const nextSingle = {
          id: touch.identifier, x: touch.clientX, y: touch.clientY,
          eligible,
          target: event.target instanceof Element ? event.target.closest<HTMLElement>('[data-shortcut-key],.native-queue-row,.native-mini-player') : null,
          sequence: [], pendingSequence: null, multiswipe: new MultiswipeTracker(touch.clientX, touch.clientY),
          continuousHandled: false,
          armed: false,
          path: [{ x: touch.clientX, y: touch.clientY }],
          };
          single = nextSingle;
        if (hasConfiguredLongPressGesture() && eligible) {
          single.armTimer = setTimeout(() => {
            if (!single || single.id !== touch.identifier || !single.eligible) return;
            single.armed = true;
            dispatchGestureEvent(single.target, 'gesture-multiswipe-armed');
          }, MULTISWIPE_LONG_PRESS);
        }
        }
        if (pointers.size === 2) {
          const values = [...pointers.values()];
          twoFingerStart = {
            x: (values[0].x + values[1].x) / 2,
            y: (values[0].y + values[1].y) / 2,
            distance: Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y),
            angle: twoFingerAngle(values[0], values[1]),
            rotation: 0,
            moved: false,
            handled: false,
            target: single?.target || touchTarget(event),
          };
          clearArmTimer(single);
          single = null;
        }
      }
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!touchMode) return;
      for (const touch of Array.from(event.changedTouches)) {
        const point = pointers.get(touch.identifier);
        if (point) { point.x = touch.clientX; point.y = touch.clientY; }
        if (pointers.size === 1 && single?.id === touch.identifier && !single.armed && Math.hypot(touch.clientX - single.x, touch.clientY - single.y) > 10) {
          clearArmTimer(single);
        }
        if (pointers.size === 1 && single?.id === touch.identifier) {
          trackContinuousSingle(touch.clientX, touch.clientY, event);
          if (single.armed && event.cancelable) event.preventDefault();
        }
      }
      if (pointers.size !== 2 || !twoFingerStart || twoFingerStart.handled) return;
      const values = [...pointers.values()];
      const distance = Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y);
      const distanceDelta = distance - twoFingerStart.distance;
      if (Math.abs(distanceDelta) >= TWO_FINGER_DISTANCE) {
        const id = twoFingerDistanceId(distanceDelta < 0 ? 'pinch' : 'spread');
        twoFingerStart.moved = true;
        if (run(id, event)) twoFingerStart.handled = true;
      }
      if (twoFingerStart.handled) return;
      const angle = twoFingerAngle(values[0], values[1]);
      twoFingerStart.rotation += angleDelta(angle, twoFingerStart.angle);
      twoFingerStart.angle = angle;
      if (Math.abs(twoFingerStart.rotation) >= 45) {
        const id: GestureId = twoFingerStart.rotation > 0 ? 'rotate_cw' : 'rotate_ccw';
        twoFingerStart.moved = true;
        if (run(id, event)) twoFingerStart.handled = true;
      }
      if (twoFingerStart.handled) return;
      const dx = (values[0].x + values[1].x) / 2 - twoFingerStart.x;
      const dy = (values[0].y + values[1].y) / 2 - twoFingerStart.y;
      const direction = directionFor(dx, dy);
      if (!direction) return;
      twoFingerStart.moved = true;
      if (run(twoFingerId(direction), event)) twoFingerStart.handled = true;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (!touchMode) return;
      for (const touch of Array.from(event.changedTouches)) {
        if (pointers.size === 2 && twoFingerStart) {
          pointers.delete(touch.identifier);
          if (pointers.size < 2) twoFingerStart = null;
          continue;
        }
        pointers.delete(touch.identifier);
        finishSingle(touch.identifier, touch.clientX, touch.clientY, event);
      }
      if (pointers.size === 0) { touchMode = false; single = null; twoFingerStart = null; }
    };
    const onTouchCancel = (event: TouchEvent) => {
      if (!touchMode) return;
      for (const touch of Array.from(event.changedTouches)) {
        if (pointers.size === 1) finishSingle(touch.identifier, touch.clientX, touch.clientY, event);
        pointers.delete(touch.identifier);
      }
      if (pointers.size === 0) { touchMode = false; single = null; twoFingerStart = null; }
    };

    // Keep both paths registered. iOS versions and embedded WebViews differ
    // in whether a touch produces TouchEvents, PointerEvents, or both.
    window.addEventListener('touchstart', onTouchStart, { capture: true, passive: false });
    window.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
    window.addEventListener('touchcancel', onTouchCancel, { capture: true, passive: false });
    window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: false });
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', onPointerUp, { capture: true, passive: false });
    window.addEventListener('pointercancel', onPointerCancel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('touchstart', onTouchStart, true);
      window.removeEventListener('touchmove', onTouchMove, true);
      window.removeEventListener('touchend', onTouchEnd, true);
      window.removeEventListener('touchcancel', onTouchCancel, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
    };
  }, []);

  return null;
}

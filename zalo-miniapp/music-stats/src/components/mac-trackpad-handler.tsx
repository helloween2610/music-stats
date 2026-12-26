import { useEffect, useRef } from 'react';
import { MAC_DESKTOP } from '@/config';
import { readMacTrackpadPreferences, type MacTrackpadAction, type MacTrackpadGestureId } from '@/lib/mac-trackpad-preferences';
import type { GestureAction, GestureItemAction } from '@/lib/gesture-actions';

export const MAC_TRACKPAD_EVENT = 'stats:mac-trackpad-gesture';
export const MAC_PLAYER_COLLAPSE_EVENT = 'stats:mac-player-collapse';
export const MAC_PLAYER_EXPAND_EVENT = 'stats:mac-player-expand';

type NativeTrackpadDetail = { gesture?: MacTrackpadGestureId };

function horizontalScrollerConsumesGesture(target: EventTarget | null, deltaX: number) {
  let element = target instanceof Element ? target : null;
  while (element && element !== document.documentElement) {
    if (element instanceof HTMLElement && element.scrollWidth > element.clientWidth + 4) {
      const overflow = window.getComputedStyle(element).overflowX;
      if (overflow === 'auto' || overflow === 'scroll') {
        const max = element.scrollWidth - element.clientWidth;
        if ((deltaX > 0 && element.scrollLeft < max - 2) || (deltaX < 0 && element.scrollLeft > 2)) return true;
      }
    }
    element = element.parentElement;
  }
  return false;
}

function blocksTrackpadGesture(target: EventTarget | null) {
  return target instanceof Element && !!target.closest('input,select,textarea,[contenteditable="true"],[role="slider"]');
}

export function runMacTrackpadAction(action: MacTrackpadAction, onAction: (action: GestureAction | GestureItemAction) => void) {
  if (action === 'none' || action === 'item-none') return;
  if (action === 'mac-player-collapse') {
    window.dispatchEvent(new Event(MAC_PLAYER_COLLAPSE_EVENT));
    return;
  }
  if (action === 'mac-player-expand') {
    window.dispatchEvent(new Event(MAC_PLAYER_EXPAND_EVENT));
    return;
  }
  onAction(action);
}

export function MacTrackpadHandler({ onAction }: { onAction: (action: GestureAction | GestureItemAction) => void }) {
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

  useEffect(() => {
    if (!MAC_DESKTOP) return;
    let deltaX = 0;
    let deltaY = 0;
    let blocked = false;
    let wheelTimer = 0;
    let cooldownUntil = 0;
    let gestureScale = 1;

    const run = (gesture: MacTrackpadGestureId) => {
      const now = performance.now();
      if (now < cooldownUntil) return;
      cooldownUntil = now + 360;
      runMacTrackpadAction(readMacTrackpadPreferences()[gesture], onActionRef.current);
    };
    const finishWheel = () => {
      wheelTimer = 0;
      const horizontal = Math.abs(deltaX) >= 96 && Math.abs(deltaX) > Math.abs(deltaY) * 1.35;
      if (!blocked && horizontal) run(deltaX > 0 ? 'two_finger_swipe_left' : 'two_finger_swipe_right');
      deltaX = 0;
      deltaY = 0;
      blocked = false;
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || blocksTrackpadGesture(event.target)) return;
      if (!wheelTimer) blocked = horizontalScrollerConsumesGesture(event.target, event.deltaX);
      deltaX += event.deltaX;
      deltaY += event.deltaY;
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(finishWheel, 110);
    };
    const nativeGesture = (event: Event) => {
      const gesture = (event as CustomEvent<NativeTrackpadDetail>).detail?.gesture;
      if (gesture) run(gesture);
    };
    const gestureStart = (event: Event) => {
      gestureScale = Number((event as Event & { scale?: number }).scale) || 1;
      event.preventDefault();
    };
    const gestureChange = (event: Event) => {
      gestureScale = Number((event as Event & { scale?: number }).scale) || gestureScale;
      event.preventDefault();
    };
    const gestureEnd = (event: Event) => {
      event.preventDefault();
      if (gestureScale <= .9) run('two_finger_pinch');
      else if (gestureScale >= 1.1) run('two_finger_spread');
      gestureScale = 1;
    };

    document.addEventListener('wheel', wheel, { passive: true, capture: true });
    window.addEventListener(MAC_TRACKPAD_EVENT, nativeGesture);
    document.addEventListener('gesturestart', gestureStart, { passive: false } as AddEventListenerOptions);
    document.addEventListener('gesturechange', gestureChange, { passive: false } as AddEventListenerOptions);
    document.addEventListener('gestureend', gestureEnd, { passive: false } as AddEventListenerOptions);
    return () => {
      window.clearTimeout(wheelTimer);
      document.removeEventListener('wheel', wheel, true);
      window.removeEventListener(MAC_TRACKPAD_EVENT, nativeGesture);
      document.removeEventListener('gesturestart', gestureStart);
      document.removeEventListener('gesturechange', gestureChange);
      document.removeEventListener('gestureend', gestureEnd);
    };
  }, []);
  return null;
}

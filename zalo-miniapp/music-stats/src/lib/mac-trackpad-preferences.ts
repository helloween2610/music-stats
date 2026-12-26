import {
  GESTURE_ACTIONS,
  GESTURE_ITEM_ACTIONS,
  type GestureAction,
  type GestureItemAction,
} from '@/lib/gesture-actions';

export type MacTrackpadGestureId =
  | 'two_finger_swipe_right'
  | 'two_finger_swipe_left'
  | 'two_finger_pinch'
  | 'two_finger_spread'
  | 'two_finger_tap_item';

export type MacTrackpadAction = GestureAction | GestureItemAction | 'mac-player-collapse' | 'mac-player-expand';

export type MacTrackpadDefinition = {
  id: MacTrackpadGestureId;
  label: string;
  hint: string;
  scope?: 'item';
};

export type MacTrackpadPreferences = Record<MacTrackpadGestureId, MacTrackpadAction>;

export const MAC_TRACKPAD_ACTIONS: { value: MacTrackpadAction; label: string }[] = [
  ...GESTURE_ACTIONS,
  { value: 'mac-player-collapse', label: 'Thu gọn Now Playing' },
  { value: 'mac-player-expand', label: 'Mở rộng Now Playing' },
];

export const MAC_TRACKPAD_ITEM_ACTIONS: { value: MacTrackpadAction; label: string }[] = GESTURE_ITEM_ACTIONS;

export const MAC_TRACKPAD_DEFINITIONS: MacTrackpadDefinition[] = [
  { id: 'two_finger_swipe_right', label: 'Vuốt hai ngón sang phải', hint: 'Quay lại trang trước' },
  { id: 'two_finger_swipe_left', label: 'Vuốt hai ngón sang trái', hint: 'Mở tìm kiếm' },
  { id: 'two_finger_pinch', label: 'Chụm hai ngón', hint: 'Thu gọn Now Playing' },
  { id: 'two_finger_spread', label: 'Tách hai ngón', hint: 'Mở rộng Now Playing' },
  { id: 'two_finger_tap_item', label: 'Chạm hai ngón trên bài hát', hint: 'Mở menu bài hát; nhấp phải dùng cùng action', scope: 'item' },
];

export const DEFAULT_MAC_TRACKPAD_PREFERENCES: MacTrackpadPreferences = {
  two_finger_swipe_right: 'back',
  two_finger_swipe_left: 'search',
  two_finger_pinch: 'mac-player-collapse',
  two_finger_spread: 'mac-player-expand',
  two_finger_tap_item: 'item-open-menu',
};

const KEY = 'music-stats:mac-trackpad-preferences:v1';
const listeners = new Set<(preferences: MacTrackpadPreferences) => void>();

function normalize(value: unknown): MacTrackpadPreferences {
  const source = value && typeof value === 'object' ? value as Partial<MacTrackpadPreferences> : {};
  const result = { ...DEFAULT_MAC_TRACKPAD_PREFERENCES };
  for (const definition of MAC_TRACKPAD_DEFINITIONS) {
    const action = source[definition.id];
    const options = definition.scope === 'item' ? MAC_TRACKPAD_ITEM_ACTIONS : MAC_TRACKPAD_ACTIONS;
    if (typeof action === 'string' && options.some(option => option.value === action)) result[definition.id] = action;
  }
  return result;
}

function load(): MacTrackpadPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_MAC_TRACKPAD_PREFERENCES };
  try {
    const saved = window.localStorage.getItem(KEY);
    return normalize(saved ? JSON.parse(saved) : DEFAULT_MAC_TRACKPAD_PREFERENCES);
  } catch {
    return { ...DEFAULT_MAC_TRACKPAD_PREFERENCES };
  }
}

let current = load();

function publish(preferences: MacTrackpadPreferences) {
  current = preferences;
  try { window.localStorage.setItem(KEY, JSON.stringify(preferences)); } catch {}
  for (const listener of listeners) listener(preferences);
  return preferences;
}

export function readMacTrackpadPreferences() {
  return current;
}

export function subscribeMacTrackpadPreferences(listener: (preferences: MacTrackpadPreferences) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function updateMacTrackpadPreference(id: MacTrackpadGestureId, action: MacTrackpadAction) {
  return publish(normalize({ ...current, [id]: action }));
}

export function resetMacTrackpadPreferences() {
  return publish({ ...DEFAULT_MAC_TRACKPAD_PREFERENCES });
}

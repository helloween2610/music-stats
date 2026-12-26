import { createPortal } from 'react-dom';
import { useEffect, useMemo, useState } from 'react';
import {
  GESTURE_ACTIONS,
  GESTURE_DEFINITIONS,
  GESTURE_ITEM_ACTIONS,
  readGesturePreferences,
  subscribeGesturePreferences,
  type GestureAction,
  type GestureItemAction,
  type GesturePreferences,
} from '@/lib/gesture-preferences';

const actionLabel = (value: GestureAction | GestureItemAction, item: boolean) => {
  const actions = item ? GESTURE_ITEM_ACTIONS : GESTURE_ACTIONS;
  return actions.find(action => action.value === value)?.label ?? value;
};

export function GestureSummary() {
  const [open, setOpen] = useState(false);
  const [preferences, setPreferences] = useState<GesturePreferences>(readGesturePreferences);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('gesture-summary-open', show);
    return () => window.removeEventListener('gesture-summary-open', show);
  }, []);

  useEffect(() => subscribeGesturePreferences(setPreferences), []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const assigned = useMemo(() => GESTURE_DEFINITIONS
    .map(definition => ({
      definition,
      value: preferences[definition.id],
    }))
    .filter(({ value }) => value !== 'none' && value !== 'item-none')
    .map(({ definition, value }) => ({
      ...definition,
      action: actionLabel(value, definition.scope === 'item'),
    })), [preferences]);

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="gesture-summary-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <section
        className="gesture-summary-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gesture-summary-title"
        onClick={event => event.stopPropagation()}
      >
        <div className="gesture-summary-handle" aria-hidden="true" />
        <div className="gesture-summary-header">
          <div>
            <h2 id="gesture-summary-title">Gesture đã gán</h2>
            <p>Các thao tác đang được dùng trên thiết bị này</p>
          </div>
          <button type="button" className="gesture-summary-close" aria-label="Đóng" onClick={() => setOpen(false)}>×</button>
        </div>
        <div className="gesture-summary-list">
          {assigned.length === 0 ? <p className="gesture-summary-empty">Chưa có gesture được gán</p> : assigned.map(item => (
            <div className="gesture-summary-row" key={item.id}>
              <strong>{item.label}</strong>
              <span>{item.action}</span>
            </div>
          ))}
        </div>
        <button type="button" className="gesture-summary-done" onClick={() => setOpen(false)}>Đóng</button>
      </section>
    </div>,
    document.body,
  );
}

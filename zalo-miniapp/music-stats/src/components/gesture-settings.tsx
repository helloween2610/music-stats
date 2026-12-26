import { useEffect, useState } from 'react';
import {
  GESTURE_ACTIONS,
  GESTURE_ITEM_ACTIONS,
  GESTURE_DEFINITIONS,
  readGesturePreferences,
  resetGesturePreferences,
  subscribeGesturePreferences,
  syncGesturePreferences,
  updateGesturePreference,
  type GestureAction,
  type GestureItemAction,
  type GestureDefinition,
  type GesturePreferences,
  CONFIGURABLE_GESTURES_ENABLED,
} from '@/lib/gesture-preferences';
import { MAC_DESKTOP } from '@/config';
import {
  MAC_TRACKPAD_ACTIONS,
  MAC_TRACKPAD_DEFINITIONS,
  MAC_TRACKPAD_ITEM_ACTIONS,
  readMacTrackpadPreferences,
  resetMacTrackpadPreferences,
  subscribeMacTrackpadPreferences,
  updateMacTrackpadPreference,
  type MacTrackpadAction,
  type MacTrackpadDefinition,
  type MacTrackpadPreferences,
} from '@/lib/mac-trackpad-preferences';

const groups: { id: GestureDefinition['group']; label: string; note: string }[] = [
  { id: 'special', label: 'Vuốt đặc biệt', note: 'Các gesture cảm biến hoặc vuốt chéo ngắn.' },
  { id: 'two-finger', label: 'Gesture 2 ngón', note: 'Chỉ nhận khi có đúng hai ngón chạm màn hình.' },
  { id: 'draw', label: 'Gesture vẽ', note: 'Nhấn giữ rồi vẽ liên tục, không nhấc tay.' },
  { id: 'multiswipe-global', label: 'Multiswipe toàn app', note: 'Nhấn giữ rồi vuốt liên tục; dùng ở mọi màn hình.' },
  { id: 'multiswipe-item', label: 'Multiswipe trên item', note: 'Nhấn giữ rồi vuốt liên tục trên item bắt đầu.' },
];

function GestureRow({ definition, preferences }: { definition: GestureDefinition; preferences: GesturePreferences }) {
  return <label className="gesture-setting-row">
    <span className="gesture-setting-copy">
      <strong>{definition.label}</strong>
      <small>{definition.hint}</small>
    </span>
    <select
      aria-label={`Action cho ${definition.label}`}
      disabled={!CONFIGURABLE_GESTURES_ENABLED}
      value={preferences[definition.id]}
      onChange={event => updateGesturePreference(definition.id, event.target.value as GestureAction | GestureItemAction)}
    >
      {(definition.scope === 'item' ? GESTURE_ITEM_ACTIONS : GESTURE_ACTIONS).map(action => <option key={action.value} value={action.value}>{action.label}</option>)}
    </select>
  </label>;
}

function MacTrackpadRow({ definition, preferences }: { definition: MacTrackpadDefinition; preferences: MacTrackpadPreferences }) {
  return <label className="gesture-setting-row">
    <span className="gesture-setting-copy">
      <strong>{definition.label}</strong>
      <small>{definition.hint}</small>
    </span>
    <select
      aria-label={`Action trackpad cho ${definition.label}`}
      disabled={!CONFIGURABLE_GESTURES_ENABLED}
      value={preferences[definition.id]}
      onChange={event => updateMacTrackpadPreference(definition.id, event.target.value as MacTrackpadAction)}
    >
      {(definition.scope === 'item' ? MAC_TRACKPAD_ITEM_ACTIONS : MAC_TRACKPAD_ACTIONS).map(action => <option key={action.value} value={action.value}>{action.label}</option>)}
    </select>
  </label>;
}

function MacTrackpadSettings() {
  const [preferences, setPreferences] = useState<MacTrackpadPreferences>(readMacTrackpadPreferences);
  useEffect(() => subscribeMacTrackpadPreferences(setPreferences), []);
  return <div className="card gesture-settings mac-trackpad-settings">
    <div className="gesture-settings-head">
      <div>
        <div className="title15">Trackpad · Mac</div>
        <div className="sub13">Thiết lập riêng trên máy Mac này, không đồng bộ với gesture cảm ứng iPhone/iPad.</div>
      </div>
      <button type="button" className="appearance-reset" onClick={() => setPreferences(resetMacTrackpadPreferences())}>Đặt lại</button>
    </div>
    <div className="gesture-settings-note">Vuốt dọc hai ngón luôn dành cho cuộn trang. Trong vùng có cuộn ngang, nội dung được ưu tiên trước thao tác điều hướng.</div>
    <section className="gesture-setting-group">
      <div className="gesture-setting-heading">
        <strong>Gesture trackpad</strong>
        <span>Chỉ áp dụng trong app Mac.</span>
      </div>
      <div className="gesture-setting-list">
        {MAC_TRACKPAD_DEFINITIONS.map(definition => <MacTrackpadRow key={definition.id} definition={definition} preferences={preferences} />)}
      </div>
    </section>
  </div>;
}

export function GestureSettings() {
  const [preferences, setPreferences] = useState<GesturePreferences>(readGesturePreferences);
  useEffect(() => {
    const unsubscribe = subscribeGesturePreferences(setPreferences);
    void syncGesturePreferences().then(setPreferences);
    return unsubscribe;
  }, []);
  return <>{MAC_DESKTOP&&<MacTrackpadSettings/>}<div className="card gesture-settings">
    <div className="gesture-settings-head">
      <div>
        <div className="title15">Gesture</div>
        <div className="sub13">Tạm thời vô hiệu hóa; các thiết lập đã gán vẫn được giữ lại.</div>
      </div>
      <button type="button" className="appearance-reset" onClick={() => setPreferences(resetGesturePreferences())}>Đặt lại</button>
    </div>
    <div className="gesture-settings-note">Toàn bộ gesture có thể cấu hình đang tắt. Khi bật lại, các action cũ sẽ tiếp tục hoạt động mà không cần gán lại.</div>
    {groups.map(group => <section className="gesture-setting-group" key={group.id}>
      <div className="gesture-setting-heading">
        <strong>{group.label}</strong>
        <span>{group.note}</span>
      </div>
      <div className="gesture-setting-list">
        {GESTURE_DEFINITIONS.filter(definition => definition.group === group.id).map(definition => <GestureRow key={definition.id} definition={definition} preferences={preferences} />)}
      </div>
    </section>)}
  </div></>;
}

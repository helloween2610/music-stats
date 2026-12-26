import { API_BASE, API_TOKEN, IOS_APP, MAC_APP } from '@/config';
import { postJson } from '@/lib/api';
import {
  loadLocalBonusEventsInNativeApp,
  loadLocalBonusSettingsInNativeApp,
  loadLocalBonusTrackInNativeApp,
  revokeBonusInNativeApp,
  saveBonusSettingInNativeApp,
  syncBonusCommandsInNativeApp,
  type BonusIntentPayload,
} from '@/lib/ios-bridge';

export const BONUS_RULES = [
  { id: 'intentional_start', label: 'Chủ động bắt đầu', description: '+0.5x khi nhấn Phát hoặc Phát từ đây (từ bài thứ 2), tối đa 3 lần/bài mỗi ngày VN. Các bài nối tiếp không được tính.' },
  { id: 'consecutive_replay', label: 'Nghe lại liên tiếp', description: 'Cùng một bài liền nhau, không giới hạn khoảng cách thời gian: lần 2 0.3x · lần 3 0.2x · từ lần 4 0.1x. Một bài khác hoàn tất sẽ ngắt chuỗi.' },
  { id: 'daily_replay', label: 'Nghe lại trong ngày', description: 'Từ lần nghe thứ 2 trong ngày Việt Nam: +0.1x mỗi lần. Không áp dụng cho các lượt nghe lại liên tiếp.' },
  { id: 'daily_loyalty', label: 'Chuỗi ngày liên tiếp', description: '0.1x mỗi ngày lịch Việt Nam liên tiếp, từ ngày 2; cần ngày thêm thư viện đáng tin cậy và tuổi bài ít nhất 15 ngày.' },
  { id: 'discovery_streak', label: 'Khám phá thành công', description: '0.2x mỗi ngày lịch Việt Nam liên tiếp, từ ngày 2; cần ngày thêm thư viện đáng tin cậy và tuổi bài dưới 15 ngày.' },
  { id: 'sustained_loyalty', label: 'Sở thích bền vững', description: 'Mốc tăng dần không giới hạn mỗi +30 ngày (+0.5x → +0.6x → +0.7x…, mỗi mốc tăng +0.1x): Mốc 1 từ 30 ngày (≥ 8 ngày, ≥ 3 tuần, trải dài 20 ngày); mỗi mốc tiếp theo cần tổng ≥ 8×k ngày và riêng 30 ngày gần nhất ≥ 6 ngày, ≥ 3 tuần.' },
  { id: 'track_rediscovery', label: 'Hồi sinh bài hát', description: '+0.5x khi nghe lại bài có ít nhất 10 lượt chi tiết sau khoảng nghỉ từ 180 ngày lịch VN (không tính lượt ngủ/đọc).' },
  { id: 'era_journey', label: 'Hành trình Eras', description: '+0.5x lượt thưởng cho mỗi bài nghe xong khi phát từ Hành trình âm nhạc (45p / 1h / 1h30p hoặc nhấn giữ Eras).' },
  { id: 'sleep', label: 'Giảm hệ số ngủ / đọc / làm việc', description: 'Tính hệ số thấp hơn theo thứ tự bài trong phiên Nghe ngủ (3 bài: 0.5/0.3/0.1x · 5 bài: 0.4/0.3/0.1x), Read (0.7/0.6/0.5x) và Work (0.5/0.4/0.3x). Tắt quy tắc này sẽ tính đủ 1.0x nhưng vẫn giữ lịch sử.' },
  { id: 'inactivity', label: 'Trừ do không nghe', description: 'Miễn 0–3 tháng đầu tùy mật độ nghe 30 ngày trước khi ngưng (≥10 lượt: 0 tháng · 4–9: 1 tháng · 2–3: 2 tháng · ≤1: 3 tháng). Giảm dần từ kỳ 7 (dừng sau kỳ 36), bảo vệ bài > 10 phút, theo ngày nghe toàn thư viện và trần trừ tối đa 10%.' },
] as const;

export type BonusRule = typeof BONUS_RULES[number]['id'];
export type BonusSettings = Record<BonusRule, boolean>;
export type BonusScope = '7d' | 'month' | 'year' | 'all';

export const DEFAULT_BONUS_SETTINGS: BonusSettings = {
  inactivity: true,
  sleep: true,
  intentional_start: false,
  consecutive_replay: false,
  daily_replay: false,
  daily_loyalty: false,
  discovery_streak: false,
  era_journey: true,
  track_rediscovery: false,
  sustained_loyalty: false,
};

export type BonusTotals = {
  rawPlays: number;
  bonusPlays: number;
  effectivePlays: number;
  rawDurationMs: number;
  bonusDurationMs: number;
  effectiveDurationMs: number;
};

export type BonusEvent = {
  id: string;
  trackId: string;
  rule: BonusRule;
  awardedAt: string;
  bonusMilliPlays: number;
  bonusDurationMs: number;
  enabledContribution?: boolean;
  revokedAt?: string | null;
  description?: string;
};

export type BonusRow = BonusTotals & {
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  latestAwardedAt?: string;
  events?: BonusEvent[];
};

export function normalizeBonusSettings(value: unknown): BonusSettings {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const rows=Array.isArray(input.rules)?input.rules:[];
  const rowMap=new Map(rows.map((row:any)=>[row?.rule_type, row?.enabled===true]));
  return Object.fromEntries(BONUS_RULES.map(rule => [rule.id,
    rowMap.has(rule.id)
      ? rowMap.get(rule.id) === true
      : input[rule.id] !== undefined
        ? input[rule.id] === true
        : (rule.id==='inactivity'||rule.id==='sleep'||rule.id==='era_journey')
  ])) as BonusSettings;
}

export function normalizeBonusTotals(value: any): BonusTotals {
  const number = (input: unknown) => Number.isFinite(Number(input)) ? Number(input) : 0;
  const rawPlays = number(value?.rawPlays ?? value?.raw?.plays ?? number(value?.rawMilliPlays ?? value?.raw?.milliPlays)/1000);
  const bonusPlays = number(value?.bonusPlays ?? value?.bonus?.plays ?? number(value?.bonusMilliPlays ?? value?.bonus?.milliPlays)/1000);
  const rawDurationMs = number(value?.rawDurationMs ?? value?.raw?.durationMs);
  const bonusDurationMs = number(value?.bonusDurationMs ?? value?.bonus?.durationMs);
  return {
    rawPlays,
    bonusPlays,
    effectivePlays: Number.isFinite(Number(value?.effectivePlays ?? value?.effective?.plays)) ? Number(value?.effectivePlays ?? value?.effective?.plays) : rawPlays + bonusPlays,
    rawDurationMs,
    bonusDurationMs,
    effectiveDurationMs: Number.isFinite(Number(value?.effectiveDurationMs ?? value?.effective?.durationMs)) ? Number(value?.effectiveDurationMs ?? value?.effective?.durationMs) : rawDurationMs + bonusDurationMs,
  };
}

export function sortBonusRows(rows: readonly BonusRow[]) {
  return [...rows].sort((left, right) =>
    right.bonusDurationMs - left.bonusDurationMs
    || right.bonusPlays - left.bonusPlays
    || String(right.latestAwardedAt || '').localeCompare(String(left.latestAwardedAt || ''))
    || left.trackId.localeCompare(right.trackId));
}

const commandId = (prefix: string) => `${prefix}:${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}:${Math.random().toString(36).slice(2)}`}`;
const drainNativeBonusCommands=()=>void syncBonusCommandsInNativeApp(API_BASE,API_TOKEN).then(result=>{
  if(Number(result?.acknowledged)>0)void import('@/lib/local-stats-sync').then(module=>module.syncLocalStats(true));
}).catch(()=>undefined);

export function bonusIntent(input: Omit<BonusIntentPayload, 'intentId' | 'createdAt'>): BonusIntentPayload {
  return { ...input, intentId: commandId('bonus-intent'), createdAt: Math.floor(Date.now() / 1000) };
}

export function eraJourneyBonusIntent(items: readonly { persistentId?: string }[]): BonusIntentPayload | undefined {
  const ids = [...new Set(items.map(item => String(item.persistentId || '').trim()).filter(Boolean))];
  if (!ids.length) return undefined;
  return bonusIntent({
    action: 'era-journey',
    persistentId: ids[0],
    queuePersistentIds: ids,
    source: {
      kind: 'section',
      id: 'era_journey',
      sourceIndex: 0,
      occurrenceKey: `era-journey:${Date.now()}`,
    },
  });
}

export async function loadBonusSettings() {
  if (IOS_APP || MAC_APP) {
    const value=await loadLocalBonusSettingsInNativeApp();
    return normalizeBonusSettings(value?.settings ?? value);
  }
  const value = await (await import('@/lib/api')).getFresh('/settings/bonus');
  return normalizeBonusSettings(value);
}

export async function saveBonusSetting(rule: BonusRule, enabled: boolean) {
  const id = commandId('bonus-setting');
  if (IOS_APP || MAC_APP) {
    const value=await saveBonusSettingInNativeApp({ rule, enabled, commandId: id });
    if(value?.error)throw new Error(String(value.error));
    drainNativeBonusCommands();
    return value;
  }
  const response = await postJson('/settings/bonus', { commandId:id, ruleType:rule, enabled });
  if (response.status !== 200) throw new Error(response.data?.error || 'Chưa lưu được cài đặt thưởng.');
  return response.data;
}

export async function loadBonusEvents(options: {from?: string; to?: string; limit?: number} = {}) {
  if (IOS_APP || MAC_APP) return loadLocalBonusEventsInNativeApp(options);
  const query = new URLSearchParams();
  if (options.from) query.set('from', options.from);
  if (options.to) query.set('to', options.to);
  query.set('limit', String(Math.max(1, Math.min(500, options.limit || 100))));
  return (await import('@/lib/api')).getFresh(`/bonus/events?${query}`);
}

export async function loadBonusTrack(trackId: string, options: {from?: string; to?: string} = {}) {
  if (IOS_APP || MAC_APP) return loadLocalBonusTrackInNativeApp(trackId, options);
  const query = new URLSearchParams();
  if (options.from) query.set('from', options.from);
  if (options.to) query.set('to', options.to);
  query.set('trackId',trackId);
  return (await import('@/lib/api')).getFresh(`/bonus/track?${query}`);
}

export type BonusDashboardQuery = {
  from?: string;
  to?: string;
  trackId?: string;
  rule?: string;
  status?: 'effective' | 'revoked' | 'excluded' | 'disabled' | 'all';
  metric?: 'plays' | 'duration';
};

export async function loadBonusDashboard(params: BonusDashboardQuery = {}) {
  const query = new URLSearchParams();
  if (params.from) query.set('from', params.from);
  if (params.to) query.set('to', params.to);
  if (params.trackId) query.set('trackId', params.trackId);
  if (params.rule) query.set('rule', params.rule);
  if (params.status) query.set('status', params.status);
  if (params.metric) query.set('metric', params.metric);
  const qs = query.toString();
  return (await import('@/lib/api')).getFresh(`/bonus/dashboard${qs ? `?${qs}` : ''}`);
}

export async function revokeBonus(eventId: string) {
  const id = commandId('bonus-revoke');
  if (IOS_APP || MAC_APP) {
    const value=await revokeBonusInNativeApp({ eventId, commandId: id });
    if(value?.error)throw new Error(String(value.error));
    drainNativeBonusCommands();
    return value;
  }
  const response = await postJson('/bonus/revoke', { commandId:id, eventId });
  if (response.status !== 200) throw new Error(response.data?.error || 'Chưa thu hồi được thưởng.');
  return response.data;
}

export function bonusRuleLabel(rule: unknown) {
  return rule==='sleep'?'Nghe ngủ':rule==='read'?'Nghe đọc':rule==='work'?'Nghe làm việc':rule==='inactivity'?'Không nghe đủ tháng':BONUS_RULES.find(item => item.id === rule)?.label || 'Thưởng';
}

export function formatBonusEvidenceSummary(rule: string, evidenceRaw?: unknown): string {
  if (!evidenceRaw) return '';
  let ev: Record<string, any> | null = null;
  if (typeof evidenceRaw === 'string') {
    try { ev = JSON.parse(evidenceRaw); } catch { ev = null; }
  } else if (typeof evidenceRaw === 'object') {
    ev = evidenceRaw as Record<string, any>;
  }
  if (!ev) return '';
  if (rule === 'track_rediscovery' && Number.isFinite(Number(ev.gapDays))) {
    const base = `Nghe lại sau ${ev.gapDays} ngày`;
    return Number.isFinite(Number(ev.priorCount)) ? `${base} · ${ev.priorCount} lượt trước đó` : base;
  }
  if (rule === 'sustained_loyalty' && Number.isFinite(Number(ev.distinctDays))) {
    const cumLabel = Number.isFinite(Number(ev.cumulativeMilli))
      ? ` · tổng +${(Number(ev.cumulativeMilli) / 1000).toFixed(1).replace(/\.0$/, '')}x`
      : '';
    const prefix = Number.isFinite(Number(ev.milestoneIndex))
      ? `Mốc ${ev.milestoneIndex}${Number.isFinite(Number(ev.windowDays)) ? ` (${ev.windowDays}d${cumLabel})` : ''} · `
      : '';
    return `${prefix}${ev.distinctDays} ngày nghe · ${ev.distinctWeeks ?? '?'} tuần · trải dài ${ev.spanDays ?? '?'} ngày`;
  }
  return '';
}

export function bonusEventRows(value:any):BonusRow[] {
  if(Array.isArray(value?.trackTotals))return sortBonusRows(value.trackTotals.flatMap((source:any)=>{
    const trackId=String(source?.trackId || source?.track_id || '');
    if(!trackId)return [];
    const totals=normalizeBonusTotals({
      rawPlays:0,rawDurationMs:0,
      bonusPlays:source.bonusPlays,bonusDurationMs:source.bonusDurationMs,
      effectivePlays:source.effectivePlays,effectiveDurationMs:source.effectiveDurationMs,
    });
    return [{...totals,trackId,title:String(source.title || trackId),artist:String(source.artist || 'Chưa rõ nghệ sĩ'),album:source.album,persistentId:source.persistentId,latestAwardedAt:String(source.latestAwardedAt || ''),events:[]}];
  }));
  const source=Array.isArray(value?.rows)?value.rows:Array.isArray(value?.events)?value.events:[];
  const settings=normalizeBonusSettings(value?.settings);
  const grouped=new Map<string,BonusRow>();
  for(const event of source){
    if(event?.revokedAt)continue;
    const trackId=String(event.trackId || event.track_id || '');
    if(!trackId)continue;
    const rule=(event.ruleType || event.rule_type || event.rule) as BonusRule;
    const row:BonusRow=grouped.get(trackId) || {trackId,title:String(event.title || trackId),artist:String(event.artist || 'Chưa rõ nghệ sĩ'),album:event.album,persistentId:event.persistentId,rawPlays:0,bonusPlays:0,effectivePlays:0,rawDurationMs:0,bonusDurationMs:0,effectiveDurationMs:0,events:[]};
    const milli=Number(event.bonusMilliPlays)||0,duration=Number(event.bonusDurationMs)||0;
    row.bonusPlays+=milli/1000;row.bonusDurationMs+=duration;
    if(settings[rule]!==false){row.effectivePlays+=milli/1000;row.effectiveDurationMs+=duration;}
    row.latestAwardedAt=String(event.awardCompletedAt || event.awardedAt || row.latestAwardedAt || '');
    row.events!.push({...event,id:String(event.eventId || event.id),rule,awardedAt:String(event.awardCompletedAt || event.awardedAt || ''),enabledContribution:settings[rule]!==false});
    grouped.set(trackId,row);
  }
  return sortBonusRows([...grouped.values()]);
}

export function bonusHours(milliseconds: unknown) {
  const hours = Math.max(0, Number(milliseconds) || 0) / 3_600_000;
  if (hours >= 10) return `${Math.round(hours)}h`;
  if (hours >= 1) return `${hours.toFixed(1).replace('.0', '')}h`;
  return `${Math.round(hours * 60)}m`;
}

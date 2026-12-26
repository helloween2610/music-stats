export type RankAttributionEntityType = 'song' | 'artist' | 'album';
export type RankAttributionMetric = 'points' | 'hours' | 'plays';
export type RankAttributionPreset = '1m' | '3m' | '6m' | 'custom';

export interface RankSnapshotPeerRow {
  id: string;
  title: string;
  subtitle?: string;
  currentRank: number | null;
  history: Array<{ period: string; rank: number }>;
}

export interface MonthlyListeningPoint {
  month: string; // YYYY-MM
  plays: number;
  minutes: number;
}

export interface RankAttributionBonusEvent {
  id: string;
  rule: string;
  label?: string;
  awardedAt?: string;
  localDate?: string; // YYYY-MM-DD
  bonusMilliPlays: number;
  bonusDurationMs: number;
  revokedAt?: string | null;
  enabledContribution?: boolean;
}

export interface BonusCategorySummary {
  rule: string;
  label: string;
  activeCount: number;
  revokedCount: number;
  activePlays: number;
  activeMinutes: number;
  revokedPlays: number;
}

export interface CrossoverPeer {
  id: string;
  title: string;
  subtitle?: string;
  startRank: number | null;
  endRank: number | null;
  type: 'passed' | 'passedBy' | 'entered' | 'exited';
}

export interface RankHolderAtRank {
  id: string;
  title: string;
  subtitle?: string;
  currentRank: number | null;
  periodRange: string;
  periodCount: number;
  latestOrder: number;
}

export interface RankAttributionInput {
  entityType: RankAttributionEntityType;
  entityId: string;
  title: string;
  subtitle?: string;
  metric: RankAttributionMetric;
  preset: RankAttributionPreset;
  customStartPeriod?: string | null;
  customEndPeriod?: string | null;
  currentRank: number | null;
  entityHistory: Array<{ period: string; rank: number }>;
  peers?: RankSnapshotPeerRow[];
  monthlyListening?: MonthlyListeningPoint[];
  bonusEvents?: RankAttributionBonusEvent[];
  bonusRuleLabels?: Record<string, string>;
  rankScopeLimit?: number;
  todayYm?: string; // YYYY-MM
  maxPeersPerDirection?: number;
}

export interface RankAttributionResult {
  entityType: RankAttributionEntityType;
  entityId: string;
  title: string;
  subtitle?: string;
  metric: RankAttributionMetric;
  metricLabel: string;
  rankScopeLimit: number;
  availablePeriods: string[];
  startPeriod: string | null;
  endPeriod: string | null;
  startDateLabel: string;
  endDateLabel: string;
  sameSnapshot: boolean;
  insufficientSnapshots: boolean;
  startRank: number | null;
  endRank: number | null;
  rankDelta: number | null;
  statusKind: 'up' | 'down' | 'same' | 'entered' | 'exited' | 'unranked' | 'insufficient';
  listeningInRange: {
    plays: number;
    minutes: number;
    coveredMonths: string[];
    hasData: boolean;
  };
  bonusAppliesToMetric: boolean;
  bonusSummary: {
    activeTotalPlays: number;
    activeTotalMinutes: number;
    activeCount: number;
    revokedCount: number;
    categories: BonusCategorySummary[];
  };
  crossovers: {
    passed: CrossoverPeer[];
    passedBy: CrossoverPeer[];
    passedTotal: number;
    passedByTotal: number;
    peerScopeNote: string;
  };
  holdersAtEndRank: {
    rank: number;
    total: number;
    items: RankHolderAtRank[];
  } | null;
  summaryNote: string;
  evidenceLimitations: string[];
}

export const CURRENT_PERIOD_KEY = 'Hiện tại';

const METRIC_LABELS: Record<RankAttributionMetric, string> = {
  points: 'Điểm All time',
  hours: 'Giờ nghe',
  plays: 'Lượt nghe',
};

const DEFAULT_RULE_LABELS: Record<string, string> = {
  intentional_start: 'Chủ động bắt đầu',
  consecutive_replay: 'Nghe lại liên tiếp',
  daily_replay: 'Nghe lại trong ngày',
  daily_loyalty: 'Chuỗi ngày liên tiếp',
  discovery_streak: 'Khám phá thành công',
  era_journey: 'Hành trình Eras',
  track_rediscovery: 'Hồi sinh bài hát',
  sustained_loyalty: 'Sở thích bền vững',
  sleep: 'Giảm hệ số nghe ngủ',
  read: 'Giảm hệ số nghe đọc',
  work: 'Giảm hệ số làm việc',
  inactivity: 'Trừ do không nghe',
};

const positiveRank = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** Parse "T05/24" or "2024-05" to "2024-05". Returns null for unknown strings. */
export function periodToYm(period: string, todayYm?: string): string | null {
  if (period === CURRENT_PERIOD_KEY) {
    return todayYm && /^\d{4}-\d{2}$/.test(todayYm) ? todayYm : new Date().toISOString().slice(0, 7);
  }
  const tMatch = /^T(\d{2})\/(\d{2})$/.exec(period.trim());
  if (tMatch) return `20${tMatch[2]}-${tMatch[1]}`;
  if (/^\d{4}-\d{2}$/.test(period.trim())) return period.trim();
  return null;
}

export function periodOrderValue(period: string): number {
  if (period === CURRENT_PERIOD_KEY) return Number.MAX_SAFE_INTEGER;
  const ym = periodToYm(period);
  if (!ym) return 0;
  const [y, m] = ym.split('-').map(Number);
  return y * 12 + m;
}

export function periodDisplayLabel(period: string | null): string {
  if (!period) return '—';
  if (period === CURRENT_PERIOD_KEY) return 'Hiện tại';
  const tMatch = /^T(\d{2})\/(\d{2})$/.exec(period.trim());
  if (tMatch) return `Cuối T${tMatch[1]}/20${tMatch[2]}`;
  if (/^\d{4}-\d{2}$/.test(period.trim())) return `Cuối T${period.slice(5, 7)}/${period.slice(0, 4)}`;
  return period;
}

function monthEndDate(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${String(lastDay).padStart(2, '0')}`;
}

function extractEventDate(event: RankAttributionBonusEvent): string | null {
  if (event.localDate && /^\d{4}-\d{2}-\d{2}/.test(event.localDate)) return event.localDate.slice(0, 10);
  if (event.awardedAt && /^\d{4}-\d{2}-\d{2}/.test(event.awardedAt)) return event.awardedAt.slice(0, 10);
  if (event.awardedAt) {
    const parsed = Date.parse(event.awardedAt);
    if (Number.isFinite(parsed)) {
      const vn = new Date(parsed + 7 * 3600 * 1000);
      return vn.toISOString().slice(0, 10);
    }
  }
  return null;
}

export function collectAvailablePeriods(
  entityHistory: Array<{ period: string; rank: number }>,
  peers: RankSnapshotPeerRow[] | undefined,
  includeCurrent: boolean,
): string[] {
  const set = new Set<string>();
  for (const point of entityHistory || []) {
    if (point?.period && periodOrderValue(point.period) > 0) set.add(point.period);
  }
  for (const peer of peers || []) {
    for (const point of peer.history || []) {
      if (point?.period && periodOrderValue(point.period) > 0) set.add(point.period);
    }
  }
  const sorted = [...set].filter(p => p !== CURRENT_PERIOD_KEY).sort((a, b) => periodOrderValue(a) - periodOrderValue(b));
  if (includeCurrent) sorted.push(CURRENT_PERIOD_KEY);
  return sorted;
}

export function selectSnapshotRange(
  availablePeriods: string[],
  preset: RankAttributionPreset,
  customStart?: string | null,
  customEnd?: string | null,
): { startPeriod: string | null; endPeriod: string | null; sameSnapshot: boolean; insufficientSnapshots: boolean } {
  if (!availablePeriods.length) {
    return { startPeriod: null, endPeriod: null, sameSnapshot: false, insufficientSnapshots: true };
  }
  if (availablePeriods.length === 1) {
    return { startPeriod: availablePeriods[0], endPeriod: availablePeriods[0], sameSnapshot: true, insufficientSnapshots: true };
  }

  const periodSet = new Set(availablePeriods);
  if (preset === 'custom') {
    const end = customEnd && periodSet.has(customEnd) ? customEnd : availablePeriods[availablePeriods.length - 1];
    const start = customStart && periodSet.has(customStart) ? customStart : availablePeriods[Math.max(0, availablePeriods.length - 2)];
    if (periodOrderValue(start) > periodOrderValue(end)) {
      return { startPeriod: end, endPeriod: start, sameSnapshot: start === end, insufficientSnapshots: false };
    }
    return { startPeriod: start, endPeriod: end, sameSnapshot: start === end, insufficientSnapshots: false };
  }

  const end = availablePeriods[availablePeriods.length - 1];
  const stepsBack = preset === '1m' ? 1 : preset === '3m' ? 3 : 6;
  const startIndex = Math.max(0, availablePeriods.length - 1 - stepsBack);
  const start = availablePeriods[startIndex];
  return { startPeriod: start, endPeriod: end, sameSnapshot: start === end, insufficientSnapshots: false };
}

function rankAtPeriod(
  history: Array<{ period: string; rank: number }>,
  currentRank: number | null,
  period: string | null,
): number | null {
  if (!period) return null;
  if (period === CURRENT_PERIOD_KEY) return positiveRank(currentRank);
  for (const point of history || []) {
    if (point.period === period) return positiveRank(point.rank);
  }
  return null;
}

export function computeRankAttribution(input: RankAttributionInput): RankAttributionResult {
  const rankScopeLimit = input.rankScopeLimit ?? 300;
  const maxPeers = input.maxPeersPerDirection ?? 5;
  const currentRank = positiveRank(input.currentRank);
  const availablePeriods = collectAvailablePeriods(
    input.entityHistory || [],
    input.peers,
    currentRank !== null || (input.peers || []).some(p => positiveRank(p.currentRank) !== null),
  );

  const { startPeriod, endPeriod, sameSnapshot, insufficientSnapshots } = selectSnapshotRange(
    availablePeriods,
    input.preset,
    input.customStartPeriod,
    input.customEndPeriod,
  );

  const startRank = rankAtPeriod(input.entityHistory || [], currentRank, startPeriod);
  const endRank = rankAtPeriod(input.entityHistory || [], currentRank, endPeriod);

  let rankDelta: number | null = null;
  let statusKind: RankAttributionResult['statusKind'] = 'insufficient';
  if (insufficientSnapshots || sameSnapshot || !startPeriod || !endPeriod) {
    statusKind = 'insufficient';
  } else if (startRank !== null && endRank !== null) {
    rankDelta = startRank - endRank;
    statusKind = rankDelta > 0 ? 'up' : rankDelta < 0 ? 'down' : 'same';
  } else if (startRank === null && endRank !== null) {
    statusKind = 'entered';
  } else if (startRank !== null && endRank === null) {
    statusKind = 'exited';
  } else {
    statusKind = 'unranked';
  }

  // Monthly listening in (startYm, endYm] — exclusive of start snapshot month because start snapshot is taken at month end.
  const startYm = startPeriod ? periodToYm(startPeriod, input.todayYm) : null;
  const endYm = endPeriod ? periodToYm(endPeriod, input.todayYm) : null;
  let plays = 0;
  let minutes = 0;
  const coveredMonths: string[] = [];
  if (!sameSnapshot && startYm && endYm && Array.isArray(input.monthlyListening)) {
    for (const row of input.monthlyListening) {
      if (!row?.month || !/^\d{4}-\d{2}$/.test(row.month)) continue;
      if (row.month > startYm && row.month <= endYm) {
        plays += Math.max(0, Number(row.plays) || 0);
        minutes += Math.max(0, Number(row.minutes) || 0);
        coveredMonths.push(row.month);
      }
    }
    coveredMonths.sort();
  }

  // Bonus / deduction breakdown in (startDate, endDate]
  const startCutoffDate = startYm ? monthEndDate(startYm) : null;
  const endCutoffDate = endPeriod === CURRENT_PERIOD_KEY
    ? '9999-12-31'
    : endYm ? monthEndDate(endYm) : null;
  const bonusAppliesToMetric = input.metric === 'points';
  const categoryMap = new Map<string, BonusCategorySummary>();
  let activeTotalPlays = 0;
  let activeTotalMinutes = 0;
  let activeCount = 0;
  let revokedCount = 0;

  if (!sameSnapshot && startCutoffDate && endCutoffDate && Array.isArray(input.bonusEvents)) {
    for (const event of input.bonusEvents) {
      const date = extractEventDate(event);
      if (!date) continue; // Ignore undated baseline events
      if (date <= startCutoffDate || date > endCutoffDate) continue;
      const rule = event.rule || 'other';
      const label = event.label || input.bonusRuleLabels?.[rule] || DEFAULT_RULE_LABELS[rule] || rule;
      const deltaPlays = (Number(event.bonusMilliPlays) || 0) / 1000;
      const deltaMinutes = (Number(event.bonusDurationMs) || 0) / 60000;
      const isRevoked = !!event.revokedAt || event.enabledContribution === false;

      let cat = categoryMap.get(rule);
      if (!cat) {
        cat = { rule, label, activeCount: 0, revokedCount: 0, activePlays: 0, activeMinutes: 0, revokedPlays: 0 };
        categoryMap.set(rule, cat);
      }
      if (isRevoked) {
        cat.revokedCount += 1;
        cat.revokedPlays += deltaPlays;
        revokedCount += 1;
      } else {
        cat.activeCount += 1;
        cat.activePlays += deltaPlays;
        cat.activeMinutes += deltaMinutes;
        activeCount += 1;
        activeTotalPlays += deltaPlays;
        activeTotalMinutes += deltaMinutes;
      }
    }
  }
  const categories = [...categoryMap.values()].sort(
    (a, b) => Math.abs(b.activePlays) - Math.abs(a.activePlays) || b.activeCount - a.activeCount || a.label.localeCompare(b.label, 'vi'),
  );

  // Crossover peers within observable snapshot cohort
  const passedAll: CrossoverPeer[] = [];
  const passedByAll: CrossoverPeer[] = [];
  if (!sameSnapshot && startPeriod && endPeriod && Array.isArray(input.peers) && (startRank !== null || endRank !== null)) {
    for (const peer of input.peers) {
      if (!peer || peer.id === input.entityId) continue;
      const pStart = rankAtPeriod(peer.history || [], peer.currentRank, startPeriod);
      const pEnd = rankAtPeriod(peer.history || [], peer.currentRank, endPeriod);
      if (startRank !== null && endRank !== null && pStart !== null && pEnd !== null) {
        if (pStart < startRank && pEnd > endRank) {
          passedAll.push({ id: peer.id, title: peer.title, subtitle: peer.subtitle, startRank: pStart, endRank: pEnd, type: 'passed' });
        } else if (pStart > startRank && pEnd < endRank) {
          passedByAll.push({ id: peer.id, title: peer.title, subtitle: peer.subtitle, startRank: pStart, endRank: pEnd, type: 'passedBy' });
        }
      } else if (startRank !== null && endRank !== null && pStart === null && pEnd !== null && pEnd < endRank) {
        // Peer entered Top K above our end rank
        passedByAll.push({ id: peer.id, title: peer.title, subtitle: peer.subtitle, startRank: null, endRank: pEnd, type: 'entered' });
      } else if (startRank !== null && endRank !== null && pStart !== null && pStart < startRank && pEnd === null) {
        // Peer exited Top K from above our start rank
        passedAll.push({ id: peer.id, title: peer.title, subtitle: peer.subtitle, startRank: pStart, endRank: null, type: 'exited' });
      }
    }
    passedAll.sort((a, b) => (a.startRank ?? 99999) - (b.startRank ?? 99999) || a.title.localeCompare(b.title, 'vi'));
    passedByAll.sort((a, b) => (a.endRank ?? 99999) - (b.endRank ?? 99999) || a.title.localeCompare(b.title, 'vi'));
  }

  // Items that have ever held the target's endRank (or currentRank) in observable snapshots
  const targetRankForHolders = endRank ?? currentRank;
  let holdersAtEndRank: RankAttributionResult['holdersAtEndRank'] = null;
  if (targetRankForHolders !== null && Array.isArray(input.peers) && input.peers.length > 0) {
    const holders: RankHolderAtRank[] = [];
    for (const peer of input.peers) {
      if (!peer?.id) continue;
      const matchedPeriods: string[] = [];
      for (const pt of peer.history || []) {
        if (positiveRank(pt.rank) === targetRankForHolders && pt.period) matchedPeriods.push(pt.period);
      }
      if (positiveRank(peer.currentRank) === targetRankForHolders) matchedPeriods.push(CURRENT_PERIOD_KEY);
      if (!matchedPeriods.length) continue;
      const uniqueSorted = [...new Set(matchedPeriods)].sort((a, b) => periodOrderValue(a) - periodOrderValue(b));
      const first = uniqueSorted[0];
      const last = uniqueSorted[uniqueSorted.length - 1];
      holders.push({
        id: peer.id,
        title: peer.title,
        subtitle: peer.subtitle,
        currentRank: positiveRank(peer.currentRank),
        periodRange: uniqueSorted.length === 1 ? first : `${first} → ${last}`,
        periodCount: uniqueSorted.length,
        latestOrder: periodOrderValue(last),
      });
    }
    holders.sort((a, b) =>
      (b.id === input.entityId ? 1 : 0) - (a.id === input.entityId ? 1 : 0)
      || b.latestOrder - a.latestOrder
      || (a.currentRank ?? 99999) - (b.currentRank ?? 99999)
      || a.title.localeCompare(b.title, 'vi'),
    );
    if (holders.length > 0) {
      holdersAtEndRank = { rank: targetRankForHolders, total: holders.length, items: holders };
    }
  }

  // Truthful summary note
  let summaryNote = '';
  if (insufficientSnapshots) {
    summaryNote = 'Chưa có đủ 2 mốc snapshot để đối chiếu biến động thứ hạng.';
  } else if (sameSnapshot) {
    summaryNote = 'Hai mốc đang chọn trùng cùng một snapshot. Hãy chọn hai mốc khác nhau.';
  } else if (statusKind === 'entered') {
    summaryNote = `Mới vào Top ${rankScopeLimit} ở vị trí #${endRank} (không có thứ hạng trong snapshot đầu kỳ).`;
  } else if (statusKind === 'exited') {
    summaryNote = `Rời khỏi Top ${rankScopeLimit} so với vị trí #${startRank} ở mốc đầu kỳ.`;
  } else if (statusKind === 'unranked') {
    summaryNote = `Chưa nằm trong Top ${rankScopeLimit} ở cả hai mốc so sánh.`;
  } else if (statusKind === 'down') {
    if (plays > 0 || (bonusAppliesToMetric && activeTotalPlays > 0)) {
      summaryNote = passedByAll.length > 0
        ? `Vẫn có hoạt động nghe trong kỳ nhưng giảm ${Math.abs(rankDelta!)} bậc do các đối thủ khác tăng mạnh hơn.`
        : `Vẫn có hoạt động nghe trong kỳ nhưng giảm ${Math.abs(rankDelta!)} bậc do biến động tương đối trên bảng xếp hạng.`;
    } else if (bonusAppliesToMetric && activeTotalPlays < 0) {
      summaryNote = `Giảm ${Math.abs(rankDelta!)} bậc, có ghi nhận khoản trừ điểm trong kỳ và biến động từ các đối thủ khác.`;
    } else {
      summaryNote = `Không có lượt nghe mới trong kỳ, giảm ${Math.abs(rankDelta!)} bậc so với mốc trước.`;
    }
  } else if (statusKind === 'up') {
    summaryNote = plays > 0
      ? `Tăng ${rankDelta} bậc cùng với hoạt động nghe mới được ghi nhận trong kỳ.`
      : `Tăng ${rankDelta} bậc trong kỳ so sánh (có thể do điều chỉnh thứ hạng tương đối giữa các đối thủ).`;
  } else {
    summaryNote = 'Giữ nguyên thứ hạng giữa hai mốc so sánh.';
  }

  const evidenceLimitations: string[] = [
    'Snapshot lịch sử hiện lưu thứ hạng cuối mỗi tháng (chưa lưu điểm chi tiết từng mốc), nên số liệu nghe & thưởng/trừ bên trên là hoạt động ghi nhận trong kỳ chứ không phải phân rã chính xác của điểm.',
  ];
  if (input.peers && input.peers.length > 0) {
    evidenceLimitations.push(`Danh sách đối thủ vượt qua / bị vượt chỉ tính trong phạm vi Top ${rankScopeLimit} quan sát được.`);
  }
  if (!bonusAppliesToMetric) {
    evidenceLimitations.push(`Metric "${METRIC_LABELS[input.metric]}" không trực tiếp cộng/trừ quy tắc thưởng điểm; sự kiện thưởng/trừ (nếu có) chỉ mang tính tham khảo bổ sung.`);
  }

  return {
    entityType: input.entityType,
    entityId: input.entityId,
    title: input.title,
    subtitle: input.subtitle,
    metric: input.metric,
    metricLabel: METRIC_LABELS[input.metric],
    rankScopeLimit,
    availablePeriods,
    startPeriod,
    endPeriod,
    startDateLabel: periodDisplayLabel(startPeriod),
    endDateLabel: periodDisplayLabel(endPeriod),
    sameSnapshot,
    insufficientSnapshots,
    startRank,
    endRank,
    rankDelta,
    statusKind,
    listeningInRange: {
      plays,
      minutes,
      coveredMonths,
      hasData: coveredMonths.length > 0,
    },
    bonusAppliesToMetric,
    bonusSummary: {
      activeTotalPlays,
      activeTotalMinutes,
      activeCount,
      revokedCount,
      categories,
    },
    crossovers: {
      passed: passedAll.slice(0, maxPeers),
      passedBy: passedByAll.slice(0, maxPeers),
      passedTotal: passedAll.length,
      passedByTotal: passedByAll.length,
      peerScopeNote: `Chỉ trong Top ${rankScopeLimit} quan sát được`,
    },
    holdersAtEndRank,
    summaryNote,
    evidenceLimitations,
  };
}

const MAX_CACHE = 64;
const cache = new Map<string, RankAttributionResult>();

export function getCachedRankAttribution(key: string, compute: () => RankAttributionResult): RankAttributionResult {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const value = compute();
  cache.set(key, value);
  if (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return value;
}

export function clearRankAttributionCache() {
  cache.clear();
}

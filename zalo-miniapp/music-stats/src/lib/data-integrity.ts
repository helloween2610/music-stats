export type IntegrityWindow = '30' | '90' | 'all';
export type IntegrityGroup = 'pending' | 'review' | 'missing';
export type IntegrityIssueCode =
  | 'SYNC_PENDING'
  | 'DUP_SOURCE'
  | 'TIME_CONFLICT'
  | 'ALIAS_CONFLICT'
  | 'COUNT_GAP'
  | 'MISSING_EVIDENCE';

export interface IntegrityPlayRow {
  id: number | string;
  source: 'native' | 'lastfm' | 'lark' | string;
  played_at?: number | null;
  completed_at?: number | null;
  play_date?: string | null;
  hour?: number | null;
  minute?: number | null;
  title: string;
  artist: string;
  track_id?: string | null;
  track_title?: string | null;
  track_artist?: string | null;
  native_event_id?: string | null;
  apple_music_event_id?: string | null;
  native_device?: string | null;
  lastfm_uts?: number | null;
  reconciliation_reviewed_at?: string | null;
  reconciliation_status?: string | null;
}

export interface IntegrityBonusEvidence {
  rule_type: 'intentional_start' | 'sleep' | string;
  track_id?: string | null;
  award_local_date?: string | null;
  award_completed_at?: number | null;
  evidence_json?: string | null;
}

export interface IntegrityDanglingAlias {
  key_artist: string;
  key_title: string;
  track_id: string;
  origin?: string;
}

export interface IntegrityRawInput {
  window: IntegrityWindow;
  range: { from: string; to: string };
  computedAt: string;
  lastSyncAt?: string | null;
  reconciliationCutoff?: number;
  baselineTotal?: number;
  undatedPlays?: number;
  plays: IntegrityPlayRow[];
  bonusEvidence?: IntegrityBonusEvidence[];
  danglingAliases?: IntegrityDanglingAlias[];
  localPendingCount?: number;
  countGapCheckable?: boolean;
}

export interface IntegrityRatio {
  num: number;
  den: number;
  pct: number | null;
}

export interface IntegrityIssue {
  key: string;
  code: IntegrityIssueCode;
  group: IntegrityGroup;
  title: string;
  artist: string;
  playDate: string;
  source: string;
  shortId: string;
  evidenceIds: string[];
  observations: string[];
  rule: string;
  reason: string;
  affectedPlayCount: number;
}

export interface IntegrityReport {
  algorithmVersion: 'integrity-v1';
  computedAt: string;
  window: IntegrityWindow;
  range: { from: string; to: string };
  lastSyncAt: string | null;
  canonicalPlays: number;
  undatedPlays: number;
  baselineTotal: number;
  ratios: {
    verifiedHour: IntegrityRatio;
    knownIntent: IntegrityRatio;
    knownContext: IntegrityRatio;
  };
  groups: Record<IntegrityGroup, IntegrityIssue[]>;
  totals: {
    issueCount: number;
    affectedPlayCount: number;
  };
  uncheckableRules: Array<{ code: IntegrityIssueCode; label: string; note: string }>;
}

function ratio(num: number, den: number): IntegrityRatio {
  return {
    num,
    den,
    pct: den > 0 ? Math.round((num / den) * 1000) / 10 : null,
  };
}

function stableKey(code: IntegrityIssueCode, ids: string[]): string {
  const sorted = [...new Set(ids.filter(Boolean))].sort();
  return `${code}:${sorted.join(',')}`;
}

function shortIdOf(row: IntegrityPlayRow): string {
  const raw = String(row.native_event_id || row.apple_music_event_id || row.id || '');
  return raw.length > 14 ? `${raw.slice(0, 6)}…${raw.slice(-5)}` : raw;
}

/**
 * Pure deterministic evaluator for F28 Listening History Integrity.
 * - Counts each canonical play once regardless of how many source observations attached.
 * - Never flags two distinct back-to-back replays as DUP_SOURCE.
 * - Separates SYNC_PENDING from errors (review).
 * - Reports COUNT_GAP as uncheckable when schema lacks comparable per-window AP totals.
 */
export function evaluateIntegrityReport(input: IntegrityRawInput): IntegrityReport {
  const plays = Array.isArray(input.plays) ? input.plays : [];
  const bonus = Array.isArray(input.bonusEvidence) ? input.bonusEvidence : [];
  const danglingAliases = Array.isArray(input.danglingAliases) ? input.danglingAliases : [];
  const cutoff = Number(input.reconciliationCutoff || 0);

  // Deduplicate by canonical play id so multi-observation native plays count exactly once
  const uniqueMap = new Map<string, IntegrityPlayRow>();
  for (const row of plays) {
    const k = String(row.id);
    if (!uniqueMap.has(k)) uniqueMap.set(k, row);
  }
  const canonical = [...uniqueMap.values()];
  const dated = canonical.filter(p => Boolean(p.play_date && p.play_date.trim()));
  const extraUndated = canonical.length - dated.length;

  // Build lookup indexes for bonus evidence (intent & sleep/read context)
  const intentionalByTrackDate = new Map<string, number[]>();
  const contextByTrackDate = new Map<string, Array<{ at: number; mode: 'sleep' | 'read' }>>();
  for (const ev of bonus) {
    const tid = String(ev.track_id || '');
    const day = String(ev.award_local_date || '');
    const at = Number(ev.award_completed_at || 0);
    if (!tid || !day) continue;
    const key = `${tid}|${day}`;
    if (ev.rule_type === 'intentional_start') {
      const list = intentionalByTrackDate.get(key) || [];
      list.push(at);
      intentionalByTrackDate.set(key, list);
    } else if (ev.rule_type === 'sleep') {
      let mode: 'sleep' | 'read' = 'sleep';
      try {
        const parsed = JSON.parse(String(ev.evidence_json || '{}'));
        if (parsed?.sleepMode === 'read' || parsed?.mode === 'read') mode = 'read';
      } catch {}
      const list = contextByTrackDate.get(key) || [];
      list.push({ at, mode });
      contextByTrackDate.set(key, list);
    }
  }

  let verifiedHourNum = 0;
  let knownIntentNum = 0;
  let knownContextNum = 0;

  const issues: IntegrityIssue[] = [];
  const affectedPlayIds = new Set<string>();

  // Track unique source occurrence references to detect DUP_SOURCE
  const byNativeEvent = new Map<string, IntegrityPlayRow[]>();
  const byAppleEvent = new Map<string, IntegrityPlayRow[]>();

  for (const row of dated) {
    const idStr = String(row.id);
    const ts = Number(row.completed_at || row.played_at || 0);
    const hasHour = ts > 0 || (row.hour !== null && row.hour !== undefined && Number.isFinite(Number(row.hour)));
    if (hasHour) verifiedHourNum++;

    const tid = String(row.track_id || '');
    const day = String(row.play_date || '');
    const key = tid && day ? `${tid}|${day}` : '';

    // Intent: verified intentional_start bonus evidence within 60s of play timestamp
    const intentionalHits = key ? intentionalByTrackDate.get(key) || [] : [];
    const hasIntentionalBonus = ts > 0
      ? intentionalHits.some(at => Math.abs(at - ts) <= 60)
      : intentionalHits.length > 0;
    const hasIntentEvidence = hasIntentionalBonus;
    if (hasIntentEvidence) knownIntentNum++;

    // Context: explicit Sleep/Read mode OR verified native play (normal context recorded by app)
    const contextHits = key ? contextByTrackDate.get(key) || [] : [];
    const hasSleepOrRead = ts > 0
      ? contextHits.some(c => Math.abs(c.at - ts) <= 60)
      : contextHits.length > 0;
    const hasContextEvidence = hasSleepOrRead || (row.source === 'native' && Boolean(row.native_event_id));
    if (hasContextEvidence) knownContextNum++;

    // Collect unique source occurrence maps
    if (row.native_event_id) {
      const k = row.native_event_id.trim();
      const arr = byNativeEvent.get(k) || [];
      arr.push(row);
      byNativeEvent.set(k, arr);
    }
    if (row.apple_music_event_id) {
      const k = row.apple_music_event_id.trim();
      const arr = byAppleEvent.get(k) || [];
      arr.push(row);
      byAppleEvent.set(k, arr);
    }

    // Rule 1: SYNC_PENDING (pending reconciliation after cutoff, not yet merged or reviewed)
    const isUnreconciled =
      !row.reconciliation_reviewed_at &&
      !row.apple_music_event_id &&
      ((row.source === 'native' && !row.lastfm_uts) || row.source === 'lastfm') &&
      (row.reconciliation_status === 'N' || row.reconciliation_status === 'L' || (cutoff > 0 && ts >= cutoff));

    if (isUnreconciled) {
      affectedPlayIds.add(idStr);
      issues.push({
        key: stableKey('SYNC_PENDING', [idStr]),
        code: 'SYNC_PENDING',
        group: 'pending',
        title: row.track_title || row.title,
        artist: row.track_artist || row.artist,
        playDate: day,
        source: row.native_device ? `${row.source}/${row.native_device}` : row.source,
        shortId: shortIdOf(row),
        evidenceIds: [idStr],
        observations: [
          `Nguồn: ${row.source}${row.native_device ? ` (${row.native_device})` : ''}`,
          row.native_event_id ? `Event: ${row.native_event_id}` : 'Chưa gắn Apple Music / Last.fm event đối chiếu',
        ],
        rule: 'SYNC_PENDING',
        reason: 'Lượt nghe đang chờ đối chiếu hoặc xác nhận đồng bộ giữa các nguồn.',
        affectedPlayCount: 1,
      });
    }

    // Rule 3: TIME_CONFLICT (native timestamp vs lastfm_uts exceeds 180s reconciliation tolerance)
    if (row.played_at && row.lastfm_uts && Math.abs(Number(row.played_at) - Number(row.lastfm_uts)) > 180) {
      const deltaSec = Math.abs(Number(row.played_at) - Number(row.lastfm_uts));
      affectedPlayIds.add(idStr);
      issues.push({
        key: stableKey('TIME_CONFLICT', [idStr]),
        code: 'TIME_CONFLICT',
        group: 'review',
        title: row.track_title || row.title,
        artist: row.track_artist || row.artist,
        playDate: day,
        source: row.source,
        shortId: shortIdOf(row),
        evidenceIds: [idStr],
        observations: [
          `played_at: ${row.played_at}`,
          `lastfm_uts: ${row.lastfm_uts}`,
          `Chênh lệch: ${deltaSec}s (vượt ngưỡng 180s)`,
        ],
        rule: 'TIME_CONFLICT',
        reason: 'Thời điểm giữa nguồn native và Last.fm lệch vượt ngưỡng đối chiếu cho phép.',
        affectedPlayCount: 1,
      });
    }

    // Rule 6: MISSING_EVIDENCE (missing verified hour OR unmatched track_id)
    if (!hasHour || !row.track_id) {
      affectedPlayIds.add(idStr);
      const reasons: string[] = [];
      if (!hasHour) reasons.push('thiếu giờ phát xác minh');
      if (!row.track_id) reasons.push('chưa khớp track trong thư viện');
      issues.push({
        key: stableKey('MISSING_EVIDENCE', [idStr]),
        code: 'MISSING_EVIDENCE',
        group: 'missing',
        title: row.track_title || row.title,
        artist: row.track_artist || row.artist,
        playDate: day,
        source: row.source,
        shortId: shortIdOf(row),
        evidenceIds: [idStr],
        observations: [
          `play_date: ${day}`,
          hasHour ? `hour: ${row.hour ?? 'from ts'}` : 'hour: không có',
          row.track_id ? `track_id: ${row.track_id}` : 'track_id: null',
        ],
        rule: 'MISSING_EVIDENCE',
        reason: `Thiếu dữ liệu bằng chứng: ${reasons.join(', ')}.`,
        affectedPlayCount: 1,
      });
    }
  }

  // Rule 2: DUP_SOURCE (two distinct canonical play IDs referencing the same unique source event ID)
  const checkDupMap = (map: Map<string, IntegrityPlayRow[]>, label: string) => {
    for (const [evId, rows] of map) {
      if (rows.length <= 1) continue;
      const ids = rows.map(r => String(r.id));
      ids.forEach(id => affectedPlayIds.add(id));
      const first = rows[0];
      issues.push({
        key: stableKey('DUP_SOURCE', ids),
        code: 'DUP_SOURCE',
        group: 'review',
        title: first.track_title || first.title,
        artist: first.track_artist || first.artist,
        playDate: String(first.play_date || ''),
        source: first.source,
        shortId: evId.length > 14 ? `${evId.slice(0, 6)}…${evId.slice(-5)}` : evId,
        evidenceIds: ids,
        observations: rows.map(r => `play#${r.id} · ${label}=${evId}`),
        rule: 'DUP_SOURCE',
        reason: `Có ${rows.length} bản ghi canonical cùng trỏ tới một ${label} duy nhất.`,
        affectedPlayCount: rows.length,
      });
    }
  };
  checkDupMap(byNativeEvent, 'native_event_id');
  checkDupMap(byAppleEvent, 'apple_music_event_id');

  // Rule 4: ALIAS_CONFLICT (dangling alias whose target track no longer exists)
  for (const alias of danglingAliases) {
    const evId = `${alias.key_artist}|${alias.key_title}|${alias.track_id}`;
    issues.push({
      key: stableKey('ALIAS_CONFLICT', [evId]),
      code: 'ALIAS_CONFLICT',
      group: 'review',
      title: alias.key_title,
      artist: alias.key_artist,
      playDate: '—',
      source: alias.origin || 'alias',
      shortId: alias.track_id.slice(0, 10),
      evidenceIds: [evId],
      observations: [`target track_id: ${alias.track_id} (không tồn tại trong bảng tracks)`],
      rule: 'ALIAS_CONFLICT',
      reason: 'Alias đang trỏ tới track đích đã bị xóa hoặc không còn hiệu lực.',
      affectedPlayCount: 0,
    });
  }

  // Local pending queue count from client device
  if (Number(input.localPendingCount) > 0) {
    issues.push({
      key: stableKey('SYNC_PENDING', ['local-outbox']),
      code: 'SYNC_PENDING',
      group: 'pending',
      title: 'Hàng chờ đồng bộ cục bộ',
      artist: 'Thiết bị này',
      playDate: input.range.to,
      source: 'local',
      shortId: 'outbox',
      evidenceIds: ['local-outbox'],
      observations: [`${input.localPendingCount} mục đang chờ gửi lên server.`],
      rule: 'SYNC_PENDING',
      reason: 'Có lượt nghe hoặc lệnh đồng bộ chưa gửi xong từ thiết bị này.',
      affectedPlayCount: Number(input.localPendingCount),
    });
  }

  const groups: Record<IntegrityGroup, IntegrityIssue[]> = {
    pending: issues.filter(i => i.group === 'pending'),
    review: issues.filter(i => i.group === 'review'),
    missing: issues.filter(i => i.group === 'missing'),
  };

  const uncheckableRules: Array<{ code: IntegrityIssueCode; label: string; note: string }> = [];
  if (!input.countGapCheckable) {
    uncheckableRules.push({
      code: 'COUNT_GAP',
      label: 'Chênh lệch tổng theo kỳ (COUNT_GAP)',
      note: 'Chưa kiểm tra được — Apple Music chỉ cung cấp tổng lifetime nên không đối chiếu trực tiếp với tổng 30/90 ngày.',
    });
  }

  return {
    algorithmVersion: 'integrity-v1',
    computedAt: input.computedAt,
    window: input.window,
    range: input.range,
    lastSyncAt: input.lastSyncAt ?? null,
    canonicalPlays: dated.length,
    undatedPlays: Number(input.undatedPlays || 0) + extraUndated,
    baselineTotal: Number(input.baselineTotal || 0),
    ratios: {
      verifiedHour: ratio(verifiedHourNum, dated.length),
      knownIntent: ratio(knownIntentNum, dated.length),
      knownContext: ratio(knownContextNum, dated.length),
    },
    groups,
    totals: {
      issueCount: issues.length,
      affectedPlayCount: affectedPlayIds.size,
    },
    uncheckableRules,
  };
}

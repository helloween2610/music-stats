import {
  SONG_LIFECYCLE_FORMULA_VERSION,
  SONG_LIFECYCLE_META,
  buildSongLifecycleTimeline,
  evaluateSongLifecycleAt,
  type LifecycleDailyPoint,
  type SongLifecycleState,
} from '../../../../shared/song-lifecycle';
import {
  computePersonalRecords,
  type PersonalRecordPlayRow,
  type PersonalRecordSnapshotRow,
} from '../../../../shared/personal-records';
import {
  DURATION_BUCKETS,
  computeDashboardKpi,
  computeRankImpact,
  durationBucketOf,
  safePct,
  type DurationBucketKey,
} from '../../../../shared/bonus-dashboard-math';
import { buildMusicStory, type StoryPeriodKind } from '../../../../shared/music-story';

const MS_PER_DAY = 86_400_000;
const round1 = (v: number) => Math.round(v * 10) / 10;

function shiftDay(day: string, delta: number): string {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms)) return day;
  return new Date(ms + delta * MS_PER_DAY).toISOString().slice(0, 10);
}

function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / MS_PER_DAY);
}

// 1. /insights/lifecycle
export function buildLocalSongLifecycle(raw: any, asOf: string, entityId?: string | null) {
  if (entityId) {
    const t = raw?.track || null;
    const points: LifecycleDailyPoint[] = (raw?.dailyRows || []).map((r: any) => ({
      date: String(r.play_date),
      plays: Number(r.cnt || 0),
    }));
    const timeline = buildSongLifecycleTimeline(points, asOf, {
      baselinePlays: Number(t?.plays_to_12_2024 || 0),
      earliestDataDate: '2024-04-01',
    });
    return {
      schemaVersion: 1,
      kind: 'song',
      entityId,
      asOf,
      formulaVersion: SONG_LIFECYCLE_FORMULA_VERSION,
      timeline,
    };
  }

  const byTrack = new Map<string, {
    trackId: string; title: string; artist: string; album?: string;
    persistentId?: string; durationSeconds: number; baselinePlays: number;
    points: LifecycleDailyPoint[];
  }>();
  for (const r of raw?.dailyRows || []) {
    const tid = String(r.track_id || '');
    if (!tid) continue;
    let entry = byTrack.get(tid);
    if (!entry) {
      entry = {
        trackId: tid,
        title: String(r.title || ''),
        artist: String(r.artist || ''),
        album: r.album ? String(r.album) : undefined,
        persistentId: r.apple_pid ? String(r.apple_pid) : undefined,
        durationSeconds: Number(r.duration_s || 0),
        baselinePlays: Number(r.plays_to_12_2024 || 0),
        points: [],
      };
      byTrack.set(tid, entry);
    }
    entry.points.push({ date: String(r.play_date), plays: Number(r.cnt || 0) });
  }

  const effByTrack = new Map<string, { eff7d: number; eff15d: number; eff30d: number; effPrev30d: number; effMonth: number; effAll: number }>();
  for (const er of raw?.effRows || []) {
    effByTrack.set(String(er.track_id), {
      eff7d: round1(Number(er.eff_7d || 0)),
      eff15d: round1(Number(er.eff_15d || 0)),
      eff30d: round1(Number(er.eff_30d || 0)),
      effPrev30d: round1(Number(er.eff_prev30d || 0)),
      effMonth: round1(Number(er.eff_month || 0)),
      effAll: round1(Number(er.eff_all || 0)),
    });
  }

  const countsByState: Record<SongLifecycleState, number> = {
    obsession: 0, peak: 0, growing: 0, revival: 0, discovery: 0,
    evergreen: 0, stable: 0, cooling: 0, dormant: 0, unclassified: 0,
  };
  const cutoff7d = shiftDay(asOf, -6);
  const cutoff15d = shiftDay(asOf, -14);
  const cutoffMonth = `${asOf.slice(0, 7)}-01`;
  const prevAsOf = shiftDay(asOf, -1);

  const items: any[] = [];
  for (const entry of byTrack.values()) {
    const snap = evaluateSongLifecycleAt(entry.points, asOf, {
      baselinePlays: entry.baselinePlays,
      earliestDataDate: '2024-04-01',
    });
    if (!snap) continue;
    const prevSnap = evaluateSongLifecycleAt(entry.points, prevAsOf, {
      baselinePlays: entry.baselinePlays,
      earliestDataDate: '2024-04-01',
    });
    let plays7d = 0;
    let plays15d = 0;
    let playsMonth = 0;
    let playsAll = entry.baselinePlays || 0;
    for (const pt of entry.points) {
      playsAll += pt.plays;
      if (pt.date >= cutoff7d) plays7d += pt.plays;
      if (pt.date >= cutoff15d) plays15d += pt.plays;
      if (pt.date >= cutoffMonth) playsMonth += pt.plays;
    }
    const eff = effByTrack.get(entry.trackId);
    countsByState[snap.state] += 1;
    items.push({
      trackId: entry.trackId,
      title: entry.title,
      prevState: prevSnap?.state ?? null,
      plays7d,
      plays15d,
      playsMonth,
      playsAll,
      eff7d: eff ? eff.eff7d : plays7d,
      eff15d: eff ? eff.eff15d : plays15d,
      eff30d: eff ? eff.eff30d : snap.n,
      effPrev30d: eff ? eff.effPrev30d : snap.p,
      effMonth: eff ? eff.effMonth : playsMonth,
      effAll: eff ? round1((entry.baselinePlays || 0) + eff.effAll) : playsAll,
      artist: entry.artist,
      album: entry.album,
      persistentId: entry.persistentId,
      durationSeconds: entry.durationSeconds,
      ...snap,
    });
  }

  items.sort(
    (a, b) =>
      SONG_LIFECYCLE_META[a.state as SongLifecycleState].order -
        SONG_LIFECYCLE_META[b.state as SongLifecycleState].order ||
      b.n - a.n ||
      b.a - a.a ||
      b.lastPlayDate.localeCompare(a.lastPlayDate) ||
      a.trackId.localeCompare(b.trackId),
  );

  return {
    schemaVersion: 1,
    kind: 'song',
    asOf,
    formulaVersion: SONG_LIFECYCLE_FORMULA_VERSION,
    totalTracks: items.length,
    countsByState,
    items,
  };
}

// 2. /insights/personal-records
export function buildLocalPersonalRecords(raw: any, asOf: string) {
  const currentYm = asOf.slice(0, 7);
  const toYm = (label: string): string | null => {
    const m = /^T(\d{2})\/(\d{2})$/.exec(String(label || '').trim());
    return m ? `20${m[2]}-${m[1]}` : null;
  };
  const snapshots: PersonalRecordSnapshotRow[] = [];
  const presentSet = new Set<string>();
  const top100CountByPeriod = new Map<string, number>();

  for (const r of raw?.snapshots || []) {
    const ym = toYm(r.period);
    if (!ym || ym >= currentYm) continue;
    const rank = Number(r.rank || 0);
    if (!(rank >= 1)) continue;
    if (rank <= 100) top100CountByPeriod.set(ym, (top100CountByPeriod.get(ym) || 0) + 1);
    snapshots.push({
      period: ym,
      rank,
      trackId: r.entity_id ? String(r.entity_id) : null,
      label: String(r.title || r.label || '').trim(),
      artist: String(r.artist || '').trim(),
      album: r.album ? String(r.album).trim() : null,
      durationSeconds: Number(r.duration_s || 0),
      releaseYear: Number.isFinite(Number(r.release_year)) && Number(r.release_year) > 0 ? Number(r.release_year) : null,
      dateAdded: typeof r.date_added === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date_added) ? r.date_added : null,
    });
  }
  for (const [ym, cnt] of top100CountByPeriod.entries()) {
    if (cnt >= 50) presentSet.add(ym);
  }
  const albumTrackCounts: Record<string, number> = {};
  for (const r of raw?.albumCounts || []) {
    if (r.akey) albumTrackCounts[String(r.akey)] = Number(r.cnt || 0);
  }
  const listeningPlays: PersonalRecordPlayRow[] = (raw?.plays || []).map((r: any) => ({
    playDate: String(r.play_date || ''),
    playedAt: Number.isFinite(Number(r.played_at)) ? Number(r.played_at) : null,
    trackId: r.track_id ? String(r.track_id) : null,
    title: String(r.title || '').trim(),
    artist: String(r.artist || '').trim(),
    album: r.album ? String(r.album).trim() : null,
    durationSeconds: Number(r.duration_s || 0),
  }));

  return computePersonalRecords({
    snapshots,
    presentPeriods: [...presentSet].sort(),
    albumTrackCounts,
    listeningPlays,
  });
}

// 3. /bonus/dashboard
const BONUS_RULES = [
  'intentional_start',
  'consecutive_replay',
  'daily_replay',
  'daily_loyalty',
  'discovery_streak',
  'era_journey',
  'track_rediscovery',
  'sustained_loyalty',
] as const;

export function buildLocalBonusDashboard(
  raw: any,
  params: { from: string; to: string; today: string; trackFilter: string; ruleFilter: string; statusFilter: string; metric: 'plays' | 'duration' },
) {
  const { from, to, today, trackFilter, ruleFilter, statusFilter, metric } = params;
  const spanDays = Math.max(1, diffDays(to, from) + 1);
  const granularity: 'day' | 'month' = spanDays <= 90 ? 'day' : 'month';
  const settingsPayload = raw?.settings || { sleep: true, inactivity: true, rules: [] };
  const enabledMap = new Map<string, boolean>([
    ['sleep', Boolean(settingsPayload.sleep)],
    ['inactivity', Boolean(settingsPayload.inactivity)],
    ...(Array.isArray(settingsPayload.rules)
      ? settingsPayload.rules.map((r: any) => [String(r.rule_type), Number(r.enabled) === 1] as [string, boolean])
      : []),
  ]);

  let rawMilli = 0, rawDurationMs = 0, missingDurationCount = 0;
  let bonusMilli = 0, bonusDurationMs = 0;
  let sleepMilli = 0, sleepDurationMs = 0;
  let readMilli = 0, readDurationMs = 0;
  let workMilli = 0, workDurationMs = 0;
  let inactivityMilli = 0, inactivityDurationMs = 0;

  type TrackAgg = {
    trackId: string; title: string; artist: string; album: string; persistentId?: string;
    dur: number; weight: number;
    rawMilli: number; rawDurationMs: number;
    bonusMilli: number; bonusDurationMs: number;
    sleepReadMilli: number; sleepReadDurationMs: number;
    inactivityMilli: number; inactivityDurationMs: number;
    rules: Set<string>;
  };
  const trackMap = new Map<string, TrackAgg>();
  const ensureTrack = (row: any): TrackAgg => {
    const id = String(row.trackId);
    let agg = trackMap.get(id);
    if (!agg) {
      agg = {
        trackId: id, title: String(row.title || id), artist: String(row.artist || ''),
        album: String(row.album || ''), persistentId: row.persistentId || undefined,
        dur: Number(row.dur) || 0, weight: Number(row.weight) || 1,
        rawMilli: 0, rawDurationMs: 0, bonusMilli: 0, bonusDurationMs: 0,
        sleepReadMilli: 0, sleepReadDurationMs: 0, inactivityMilli: 0, inactivityDurationMs: 0,
        rules: new Set<string>(),
      };
      trackMap.set(id, agg);
    }
    return agg;
  };

  for (const r of raw?.rawRows || []) {
    const agg = ensureTrack(r);
    const plays = Number(r.plays) || 0;
    const m = plays * 1000;
    const dMs = plays * agg.dur * 1000;
    agg.rawMilli += m;
    agg.rawDurationMs += dMs;
    rawMilli += m;
    rawDurationMs += dMs;
    if (agg.dur <= 0) missingDurationCount += plays;
  }

  type RuleAgg = { id: string; kind: 'bonus' | 'coefficient' | 'penalty'; enabled: boolean; events: number; tracks: Set<string>; milli: number; durationMs: number };
  const ruleIds: { id: string; kind: 'bonus' | 'coefficient' | 'penalty' }[] = [
    ...BONUS_RULES.map(id => ({ id, kind: 'bonus' as const })),
    { id: 'sleep', kind: 'coefficient' },
    { id: 'read', kind: 'coefficient' },
    { id: 'work', kind: 'coefficient' },
    { id: 'inactivity', kind: 'penalty' },
  ];
  const ruleMap = new Map<string, RuleAgg>(
    ruleIds.map(r => [r.id, {
      id: r.id, kind: r.kind,
      enabled: r.id === 'read' || r.id === 'work' ? Boolean(enabledMap.get('sleep')) : Boolean(enabledMap.get(r.id)),
      events: 0, tracks: new Set<string>(), milli: 0, durationMs: 0,
    }]),
  );

  type BucketAgg = { bucket: string; bonusMilli: number; bonusDurationMs: number; penaltyMilli: number; penaltyDurationMs: number; coeffReductionMilli: number; coeffReductionDurationMs: number };
  const timelineMap = new Map<string, BucketAgg>();
  const ensureBucket = (day: string) => {
    const b = granularity === 'day' ? day : day.slice(0, 7);
    let row = timelineMap.get(b);
    if (!row) {
      row = { bucket: b, bonusMilli: 0, bonusDurationMs: 0, penaltyMilli: 0, penaltyDurationMs: 0, coeffReductionMilli: 0, coeffReductionDurationMs: 0 };
      timelineMap.set(b, row);
    }
    return row;
  };

  const ledger: any[] = [];
  for (const b of raw?.bonusRows || []) {
    const isRevoked = Boolean(b.revokedAt);
    const isExcluded = isRevoked && (b.revokeReason === 'overlap_excluded' || b.revokeReason === 'evidence_changed');
    const isEnabled = Number(b.ruleEnabled) === 1;
    const status = isExcluded ? 'excluded' : isRevoked ? 'revoked' : !isEnabled ? 'disabled' : 'effective';
    const m = Number(b.bonusMilliPlays) || 0;
    const dMs = Number(b.bonusDurationMs) || 0;
    if (status === 'effective') {
      bonusMilli += m;
      bonusDurationMs += dMs;
      const agg = ensureTrack(b);
      agg.bonusMilli += m;
      agg.bonusDurationMs += dMs;
      agg.rules.add(String(b.ruleType));
      const ra = ruleMap.get(b.ruleType);
      if (ra) { ra.events += 1; ra.tracks.add(String(b.trackId)); ra.milli += m; ra.durationMs += dMs; }
      const tb = ensureBucket(String(b.awardLocalDate));
      tb.bonusMilli += m;
      tb.bonusDurationMs += dMs;
    }
    ledger.push({
      eventId: b.eventId, date: b.awardLocalDate, completedAt: Number(b.awardCompletedAt) || 0,
      trackId: b.trackId, title: b.title, artist: b.artist, rule: b.ruleType, kind: 'bonus',
      milli: m, durationMs: dMs, status, reason: b.revokeReason || null, evidenceJson: b.evidenceJson || null,
    });
  }

  for (const s of raw?.sleepRows || []) {
    const isRead = s.sleepMode === 'read';
    const isWork = s.sleepMode === 'work';
    const ruleId = isWork ? 'work' : isRead ? 'read' : 'sleep';
    const isRevoked = Boolean(s.revokedAt);
    const isEnabled = Boolean(enabledMap.get('sleep'));
    const status = isRevoked ? 'revoked' : !isEnabled ? 'disabled' : 'effective';
    const m = Math.max(0, Number(s.deductionMilli) || 0);
    const dMs = Math.max(0, Number(s.deductionDurationMs) || 0);
    const creditMilli = Math.max(0, 1000 - m);
    const creditDurationMs = Math.max(0, Math.round(creditMilli * (Number(s.dur) || 0)));
    if (status === 'effective' && m > 0) {
      if (isWork) { workMilli += m; workDurationMs += dMs; }
      else if (isRead) { readMilli += m; readDurationMs += dMs; }
      else { sleepMilli += m; sleepDurationMs += dMs; }
      const agg = ensureTrack(s);
      agg.sleepReadMilli += m;
      agg.sleepReadDurationMs += dMs;
      agg.rules.add(ruleId);
      const ra = ruleMap.get(ruleId)!;
      ra.events += 1; ra.tracks.add(String(s.trackId)); ra.milli += m; ra.durationMs += dMs;
      const tb = ensureBucket(String(s.awardLocalDate));
      tb.coeffReductionMilli += m;
      tb.coeffReductionDurationMs += dMs;
    }
    ledger.push({
      eventId: s.eventId, date: s.awardLocalDate, completedAt: Number(s.awardCompletedAt) || 0,
      trackId: s.trackId, title: s.title, artist: s.artist, rule: ruleId, kind: 'coefficient',
      milli: creditMilli, durationMs: creditDurationMs,
      reductionMilli: m, reductionDurationMs: dMs,
      status, reason: s.revokeReason || null,
      sessionId: s.sessionId || null, queueCount: s.queueCount ?? null, sessionPosition: s.sessionPosition ?? null,
      sleepMode: s.sleepMode || null,
    });
  }

  for (const inc of raw?.inactivityRows || []) {
    const isRevoked = Boolean(inc.revokedAt);
    const isEnabled = Boolean(enabledMap.get('inactivity'));
    const status = isRevoked ? 'revoked' : !isEnabled ? 'disabled' : 'effective';
    const m = Math.max(0, Math.round(Number(inc.deductionMilli) || 0));
    const dMs = Math.max(0, Math.round(Number(inc.deductionDurationMs) || 0));
    if (status === 'effective' && m > 0) {
      inactivityMilli += m;
      inactivityDurationMs += dMs;
      const agg = ensureTrack(inc);
      agg.inactivityMilli += m;
      agg.inactivityDurationMs += dMs;
      agg.rules.add('inactivity');
      const ra = ruleMap.get('inactivity')!;
      ra.events += 1; ra.tracks.add(String(inc.trackId)); ra.milli += m; ra.durationMs += dMs;
      const tb = ensureBucket(String(inc.awardLocalDate));
      tb.penaltyMilli += m;
      tb.penaltyDurationMs += dMs;
    }
    ledger.push({
      eventId: inc.eventId, date: inc.awardLocalDate, completedAt: Number(inc.awardCompletedAt) || 0,
      trackId: inc.trackId, title: inc.title, artist: inc.artist, rule: 'inactivity', kind: 'penalty',
      milli: -m, durationMs: -dMs, status, reason: inc.revokeReason || null, level: inc.level ?? null,
    });
  }

  const summary = {
    ...computeDashboardKpi({
      rawMilli, rawDurationMs, bonusMilli, bonusDurationMs,
      sleepMilli, sleepDurationMs, readMilli, readDurationMs, workMilli, workDurationMs,
      inactivityMilli, inactivityDurationMs,
    }),
    missingDurationCount,
  };

  const byRule = ruleIds.map(r => {
    const ra = ruleMap.get(r.id)!;
    const sameSignPlays = r.kind === 'bonus' ? bonusMilli : r.kind === 'coefficient' ? summary.coeffReductionMilli : summary.penaltyMilli;
    const sameSignDur = r.kind === 'bonus' ? bonusDurationMs : r.kind === 'coefficient' ? summary.coeffReductionDurationMs : summary.penaltyDurationMs;
    return {
      id: ra.id, kind: ra.kind, enabled: ra.enabled, events: ra.events,
      distinctTracks: ra.tracks.size, milli: ra.milli, durationMs: ra.durationMs,
      sharePlaysPct: safePct(ra.milli, sameSignPlays),
      shareDurPct: safePct(ra.durationMs, sameSignDur),
    };
  });

  const timeline = [...timelineMap.values()]
    .filter(b => b.bonusMilli > 0 || b.penaltyMilli > 0)
    .sort((a, b) => a.bucket.localeCompare(b.bucket))
    .map(b => ({ ...b, netMilli: b.bonusMilli - b.penaltyMilli, netDurationMs: b.bonusDurationMs - b.penaltyDurationMs }));

  const trackRows = [...trackMap.values()].map(t => {
    const penaltyMilli = t.inactivityMilli;
    const penaltyDurationMs = t.inactivityDurationMs;
    const coeffReductionMilli = t.sleepReadMilli;
    const coeffReductionDurationMs = t.sleepReadDurationMs;
    const rawScore = (metric === 'duration' ? t.rawDurationMs : t.rawMilli) * t.weight;
    const preW = metric === 'duration'
      ? (t.rawDurationMs + t.bonusDurationMs - t.sleepReadDurationMs)
      : (t.rawMilli + t.bonusMilli - t.sleepReadMilli);
    const inact = metric === 'duration' ? t.inactivityDurationMs : t.inactivityMilli;
    return {
      ...t,
      rules: [...t.rules],
      penaltyMilli,
      penaltyDurationMs,
      coeffReductionMilli,
      coeffReductionDurationMs,
      netMilli: t.bonusMilli - penaltyMilli,
      netDurationMs: t.bonusDurationMs - penaltyDurationMs,
      rawScore,
      effectiveScore: Math.max(0, preW * t.weight - inact),
      deltaRank: 0,
    };
  });

  if (!trackFilter) {
    const activeSongs = trackRows.filter(t => t.rawScore > 0 || t.effectiveScore > 0);
    const rawOrder = [...activeSongs].sort((a, b) => b.rawScore - a.rawScore || a.trackId.localeCompare(b.trackId));
    const effOrder = [...activeSongs].sort((a, b) => b.effectiveScore - a.effectiveScore || a.trackId.localeCompare(b.trackId));
    const rawRankMap = new Map<string, number>();
    rawOrder.forEach((t, i) => rawRankMap.set(t.trackId, i + 1));
    effOrder.forEach((t, i) => {
      const rr = rawRankMap.get(t.trackId);
      if (rr != null) t.deltaRank = rr - (i + 1);
    });
  }

  const mVal = (row: (typeof trackRows)[number], field: 'bonus' | 'penalty' | 'net') =>
    metric === 'duration'
      ? (field === 'bonus' ? row.bonusDurationMs : field === 'penalty' ? row.penaltyDurationMs : row.netDurationMs)
      : (field === 'bonus' ? row.bonusMilli : field === 'penalty' ? row.penaltyMilli : row.netMilli);

  const affectedTracks = {
    mostRewarded: [...trackRows].filter(t => t.bonusMilli > 0).sort((a, b) => mVal(b, 'bonus') - mVal(a, 'bonus')).slice(0, 50),
    mostPenalized: [...trackRows].filter(t => t.penaltyMilli > 0).sort((a, b) => mVal(b, 'penalty') - mVal(a, 'penalty')).slice(0, 50),
    topNetGain: [...trackRows].filter(t => t.netMilli > 0).sort((a, b) => mVal(b, 'net') - mVal(a, 'net')).slice(0, 50),
    topNetDrop: [...trackRows].filter(t => t.netMilli < 0).sort((a, b) => mVal(a, 'net') - mVal(b, 'net')).slice(0, 50),
  };

  const durMap = new Map<DurationBucketKey, { trackCount: number; rawMilli: number; rawDurationMs: number; bonusMilli: number; bonusDurationMs: number; penaltyMilli: number; penaltyDurationMs: number }>(
    DURATION_BUCKETS.map(b => [b.key, { trackCount: 0, rawMilli: 0, rawDurationMs: 0, bonusMilli: 0, bonusDurationMs: 0, penaltyMilli: 0, penaltyDurationMs: 0 }]),
  );
  for (const t of trackRows) {
    const bucket = durMap.get(durationBucketOf(t.dur))!;
    bucket.trackCount += 1;
    bucket.rawMilli += t.rawMilli;
    bucket.rawDurationMs += t.rawDurationMs;
    bucket.bonusMilli += t.bonusMilli;
    bucket.bonusDurationMs += t.bonusDurationMs;
    bucket.penaltyMilli += t.penaltyMilli;
    bucket.penaltyDurationMs += t.penaltyDurationMs;
  }
  const byDuration = DURATION_BUCKETS.map(b => {
    const d = durMap.get(b.key)!;
    return {
      key: b.key, label: b.label, ...d,
      bonusInflationPlaysPct: safePct(d.bonusMilli, d.rawMilli),
      penaltyRatioPlaysPct: safePct(d.penaltyMilli, d.rawMilli),
      bonusInflationDurPct: safePct(d.bonusDurationMs, d.rawDurationMs),
      penaltyRatioDurPct: safePct(d.penaltyDurationMs, d.rawDurationMs),
    };
  });

  const rankImpact = trackFilter ? null : (() => {
    const songCandidates = trackRows.map(t => ({
      id: t.trackId, title: t.title, subtitle: t.artist,
      rawScore: t.rawScore, effectiveScore: t.effectiveScore,
    }));
    const artistAgg = new Map<string, { raw: number; eff: number }>();
    const albumAgg = new Map<string, { title: string; artist: string; raw: number; eff: number }>();
    for (const s of songCandidates) {
      const a = artistAgg.get(s.subtitle) || { raw: 0, eff: 0 };
      a.raw += s.rawScore; a.eff += s.effectiveScore;
      artistAgg.set(s.subtitle, a);
    }
    for (const t of trackRows) {
      if (!t.album) continue;
      const key = `${t.artist}::${t.album}`;
      const cur = albumAgg.get(key) || { title: t.album, artist: t.artist, raw: 0, eff: 0 };
      cur.raw += t.rawScore; cur.eff += t.effectiveScore;
      albumAgg.set(key, cur);
    }
    return {
      songs: computeRankImpact(songCandidates, 100),
      artists: computeRankImpact([...artistAgg.entries()].map(([name, v]) => ({ id: name, title: name, rawScore: v.raw, effectiveScore: v.eff })), 24),
      albums: computeRankImpact([...albumAgg.entries()].map(([id, v]) => ({ id, title: v.title, subtitle: v.artist, rawScore: v.raw, effectiveScore: v.eff })), 21),
    };
  })();

  const filteredLedger = ledger
    .filter(item => (!ruleFilter || item.rule === ruleFilter) && (statusFilter === 'all' || item.status === statusFilter))
    .sort((a, b) => b.completedAt - a.completedAt || String(b.eventId).localeCompare(String(a.eventId)))
    .slice(0, 300);

  return {
    period: { from, to, todayVn: today, spanDays, granularity, syncedAt: new Date().toISOString() },
    metric,
    trackId: trackFilter || null,
    settings: settingsPayload,
    summary,
    byRule,
    timeline,
    affectedTracks,
    byDuration,
    rankImpact,
    ledger: filteredLedger,
    ledgerTotal: ledger.length,
  };
}

// 4. /memories/story bounds + builder
export function computeLocalStoryBounds(kind: StoryPeriodKind, key: string, asOf: string) {
  let from: string;
  let naturalEnd: string;
  let compareFrom: string;
  let compareNaturalEnd: string;
  if (kind === 'month') {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    const y = Number(m?.[1] || asOf.slice(0, 4));
    const mo = Number(m?.[2] || asOf.slice(5, 7));
    from = `${y}-${String(mo).padStart(2, '0')}-01`;
    naturalEnd = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
    const prevDate = new Date(Date.UTC(y, mo - 2, 1));
    const py = prevDate.getUTCFullYear();
    const pm = prevDate.getUTCMonth() + 1;
    compareFrom = `${py}-${String(pm).padStart(2, '0')}-01`;
    compareNaturalEnd = new Date(Date.UTC(py, pm, 0)).toISOString().slice(0, 10);
  } else if (kind === 'quarter') {
    const m = /^(\d{4})-Q([1-4])$/.exec(key);
    const y = Number(m?.[1] || asOf.slice(0, 4));
    const q = Number(m?.[2] || Math.ceil(Number(asOf.slice(5, 7)) / 3));
    const startMo = (q - 1) * 3 + 1;
    const endMo = startMo + 2;
    from = `${y}-${String(startMo).padStart(2, '0')}-01`;
    naturalEnd = new Date(Date.UTC(y, endMo, 0)).toISOString().slice(0, 10);
    const pq = q === 1 ? 4 : q - 1;
    const py = q === 1 ? y - 1 : y;
    const pStart = (pq - 1) * 3 + 1;
    compareFrom = `${py}-${String(pStart).padStart(2, '0')}-01`;
    compareNaturalEnd = new Date(Date.UTC(py, pStart + 2, 0)).toISOString().slice(0, 10);
  } else {
    const y = Number(/^\d{4}$/.test(key) ? key : asOf.slice(0, 4));
    from = `${y}-01-01`;
    naturalEnd = `${y}-12-31`;
    compareFrom = `${y - 1}-01-01`;
    compareNaturalEnd = `${y - 1}-12-31`;
  }
  const to = naturalEnd > asOf ? asOf : naturalEnd;
  const elapsedDays = Math.max(0, diffDays(to, from));
  const compareToCandidate = to < naturalEnd ? shiftDay(compareFrom, elapsedDays) : compareNaturalEnd;
  const compareTo = compareToCandidate > compareNaturalEnd ? compareNaturalEnd : compareToCandidate;
  return { from, to, naturalEnd, compareFrom, compareTo };
}

export function buildLocalMusicStory(raw: any, kind: StoryPeriodKind, key: string, bounds: ReturnType<typeof computeLocalStoryBounds>) {
  const curSummary = raw?.summary || {};
  const compareArtists = (raw?.compareArtists || []).map((r: any) => ({
    artist: String(r.artist || '').trim(),
    plays: Number(r.plays || 0),
  }));
  const compareTotalPlays = compareArtists.reduce((s: number, a: any) => s + a.plays, 0);
  const peakDay = raw?.peakDay;
  const comeback = raw?.comeback;
  return buildMusicStory({
    periodKind: kind,
    periodKey: key,
    from: bounds.from,
    to: bounds.to,
    naturalEnd: bounds.naturalEnd,
    compareFrom: compareTotalPlays > 0 ? bounds.compareFrom : null,
    compareTo: compareTotalPlays > 0 ? bounds.compareTo : null,
    revision: String(raw?.revision || 'v0'),
    totalPlays: Number(curSummary.plays || 0),
    totalDurationSeconds: Number(curSummary.dur_s || 0),
    activeDays: Number(curSummary.active_days || 0),
    distinctTracks: Number(curSummary.distinct_tracks || 0),
    distinctArtists: Number(curSummary.distinct_artists || 0),
    compareTotalPlays,
    artists: (raw?.artists || []).map((r: any) => ({
      artist: String(r.artist || '').trim(),
      plays: Number(r.plays || 0),
    })),
    compareArtists,
    topTracks: (raw?.topTracks || []).map((r: any) => ({
      trackId: String(r.track_id || ''),
      title: String(r.title || ''),
      artist: String(r.artist || ''),
      plays: Number(r.plays || 0),
    })),
    peakDay: peakDay?.date ? { date: String(peakDay.date), plays: Number(peakDay.plays || 0) } : null,
    topComeback: comeback?.track_id
      ? {
          trackId: String(comeback.track_id),
          title: String(comeback.title || ''),
          artist: String(comeback.artist || ''),
          gapDays: Number(comeback.gap_days || 0),
          playDate: String(comeback.play_date || ''),
        }
      : null,
  });
}

// 5. /history/longevity-index (exact longevity-v2 parity)
type LongevityIconEntry = { id: 'Rediscovered' | 'Evergreen' | 'Obsession' | 'Seasonal' | 'Faded'; icon: string; displayName: string; provisional?: boolean };

function ymdToEpochDay(ymd: string): number {
  return Math.floor(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) / MS_PER_DAY);
}
function epochDayToYmd(epochDay: number): string {
  const d = new Date(epochDay * MS_PER_DAY);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
function shiftYm(ym: string, deltaMonths: number): string {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function listMonthsInclusive(fromYm: string, toYm: string): string[] {
  if (!fromYm || !toYm || fromYm > toYm) return [];
  const out: string[] = [];
  let cur = fromYm;
  let guard = 0;
  while (cur <= toYm && guard++ < 600) {
    out.push(cur);
    cur = shiftYm(cur, 1);
  }
  return out;
}
function findBestSliding90(sortedDays: ReadonlyArray<{ epochDay: number; plays: number }>, rangeStart: number, rangeEndExcl: number) {
  if (rangeEndExcl - rangeStart < 90) return null;
  const inRange = sortedDays.filter(d => d.epochDay >= rangeStart && d.epochDay < rangeEndExcl && d.plays > 0);
  if (inRange.length === 0) return { maxPlays: 0, startDay: rangeEndExcl - 90, endDayInclusive: rangeEndExcl - 1 };
  let left = 0, sum = 0, best = 0, bestStart = inRange[0].epochDay, bestEnd = inRange[0].epochDay;
  for (let right = 0; right < inRange.length; right++) {
    sum += inRange[right].plays;
    while (inRange[right].epochDay - inRange[left].epochDay >= 90) { sum -= inRange[left].plays; left++; }
    if (sum > best || (sum === best && inRange[right].epochDay >= bestEnd)) {
      best = sum; bestStart = inRange[left].epochDay; bestEnd = inRange[right].epochDay;
    }
  }
  return { maxPlays: best, startDay: bestStart, endDayInclusive: bestEnd };
}

function evaluateLongevityTrack(
  sortedDays: ReadonlyArray<{ epochDay: number; plays: number; ym: string }>,
  currentMonth: string,
  covered: Set<string>,
  addedAt: string | null,
  baselinePlays: number,
): LongevityIconEntry[] {
  const lastCompleted = shiftYm(currentMonth, -1);
  const currentMonthStartDay = ymdToEpochDay(`${currentMonth}-01`);
  const playsByMonth = new Map<string, number>();
  for (const d of sortedDays) playsByMonth.set(d.ym, (playsByMonth.get(d.ym) || 0) + d.plays);
  const activeMonthsList = [...playsByMonth.entries()].filter(([, p]) => p > 0).map(([m]) => m).sort();
  const firstDatedMonth = activeMonthsList[0];
  if (!firstDatedMonth || firstDatedMonth > lastCompleted) return [];

  const lookback24 = shiftYm(lastCompleted, -23);
  const eval24StartYm = lookback24 > firstDatedMonth ? lookback24 : firstDatedMonth;
  const eval24Months = listMonthsInclusive(eval24StartYm, lastCompleted);
  const fullMonths = listMonthsInclusive(firstDatedMonth, lastCompleted);
  let e24Active = 0, e24Zero = 0;
  for (const m of eval24Months) {
    if ((playsByMonth.get(m) || 0) > 0) e24Active++;
    else if (covered.has(m)) e24Zero++;
  }
  const e24Known = e24Active + e24Zero;
  const e24Cov = eval24Months.length > 0 ? e24Known / eval24Months.length : 0;

  const matchedOfficial: LongevityIconEntry[] = [];
  const matchedProvisional: LongevityIconEntry[] = [];

  // Rediscovered
  {
    const recent2 = fullMonths.slice(-2);
    const recentStart = Math.max(0, fullMonths.length - 2);
    const firstActiveOffset = recent2.findIndex(m => (playsByMonth.get(m) || 0) > 0);
    if (firstActiveOffset >= 0) {
      let ptr = recentStart + firstActiveOffset - 1;
      let zeroGap = 0;
      while (ptr >= 0 && (playsByMonth.get(fullMonths[ptr]) || 0) === 0 && covered.has(fullMonths[ptr])) { zeroGap++; ptr--; }
      const hadPlayBefore = ptr >= 0 && fullMonths.slice(0, ptr + 1).some(m => (playsByMonth.get(m) || 0) > 0);
      if (zeroGap >= 6 && hadPlayBefore) matchedOfficial.push({ id: 'Rediscovered', icon: '↺', displayName: 'Rediscovered' });
    }
  }
  // Evergreen
  if (e24Known >= 12 && e24Cov >= 0.8 && e24Active / e24Known >= 0.75 && eval24Months.slice(-3).some(m => (playsByMonth.get(m) || 0) > 0)) {
    matchedOfficial.push({ id: 'Evergreen', icon: '∞', displayName: 'Evergreen' });
  }
  // Obsession
  {
    const obsStartDay = ymdToEpochDay(`${eval24StartYm}-01`);
    let totalInRange = 0;
    for (const d of sortedDays) if (d.epochDay >= obsStartDay && d.epochDay < currentMonthStartDay) totalInRange += d.plays;
    if (totalInRange >= 20) {
      const best90 = findBestSliding90(sortedDays, obsStartDay, currentMonthStartDay);
      if (best90 && best90.maxPlays / totalInRange >= 0.7) {
        if (e24Known >= 12 && e24Cov >= 0.8) {
          matchedOfficial.push({ id: 'Obsession', icon: '✦', displayName: 'Obsession' });
        } else if (addedAt && /^\d{4}-\d{2}-\d{2}/.test(addedAt) && baselinePlays <= 0) {
          const addedYmd = addedAt.slice(0, 10);
          const addedDay = ymdToEpochDay(addedYmd);
          const monthsSinceAdded = listMonthsInclusive(addedYmd.slice(0, 7), lastCompleted).length;
          const daysObserved = currentMonthStartDay - addedDay;
          if (!sortedDays.some(d => d.epochDay < addedDay) && monthsSinceAdded < 12 && daysObserved >= 90 && e24Cov >= 0.8) {
            matchedProvisional.push({ id: 'Obsession', icon: '✧', displayName: 'Obsession · Tạm thời', provisional: true });
          }
        }
      }
    }
  }
  // Seasonal
  if (covered.size >= 24) {
    const lastY = Number(lastCompleted.slice(0, 4)), lastM = Number(lastCompleted.slice(5, 7));
    for (let startMonth = 1; startMonth <= 12; startMonth++) {
      const endMonth = ((startMonth + 1) % 12) + 1;
      const endYear2 = endMonth <= lastM ? lastY : lastY - 1;
      const endYm2 = `${endYear2}-${String(endMonth).padStart(2, '0')}`;
      const endYm1 = shiftYm(endYm2, -12);
      const y2 = listMonthsInclusive(shiftYm(endYm2, -11), endYm2);
      const y1 = listMonthsInclusive(shiftYm(endYm1, -11), endYm1);
      if (y2.length !== 12 || y1.length !== 12 || !y2.every(m => covered.has(m)) || !y1.every(m => covered.has(m))) continue;
      const y1Plays = y1.reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      const y2Plays = y2.reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      if (y1Plays < 10 || y2Plays < 10) continue;
      const s1Plays = y1.slice(-3).reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      const s2Plays = y2.slice(-3).reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      if (s1Plays / y1Plays >= 0.6 && s2Plays / y2Plays >= 0.6) {
        matchedOfficial.push({ id: 'Seasonal', icon: '❖', displayName: 'Seasonal' });
        break;
      }
    }
  }
  // Faded
  {
    const r2Start = currentMonthStartDay - 90;
    const r1Start = currentMonthStartDay - 180;
    const reqMonths = listMonthsInclusive(epochDayToYmd(r1Start).slice(0, 7), epochDayToYmd(currentMonthStartDay - 1).slice(0, 7));
    if (reqMonths.length > 0 && reqMonths.every(m => covered.has(m)) && sortedDays[0].epochDay < r1Start) {
      const peakFloor = Math.min(sortedDays[0].epochDay, r1Start - 90);
      const peak = findBestSliding90(sortedDays, peakFloor, r1Start);
      if (peak && peak.maxPlays >= 20) {
        const peakMonths = listMonthsInclusive(epochDayToYmd(peak.startDay).slice(0, 7), epochDayToYmd(peak.endDayInclusive).slice(0, 7));
        if (peakMonths.every(m => covered.has(m))) {
          let r1 = 0, r2 = 0;
          for (const d of sortedDays) {
            if (d.epochDay >= r1Start && d.epochDay < r2Start) r1 += d.plays;
            else if (d.epochDay >= r2Start && d.epochDay < currentMonthStartDay) r2 += d.plays;
          }
          if (r1 <= 0.2 * peak.maxPlays && r2 <= 0.2 * peak.maxPlays) {
            matchedOfficial.push({ id: 'Faded', icon: '↘', displayName: 'Faded' });
          }
        }
      }
    }
  }
  return [...matchedOfficial, ...matchedProvisional];
}

export function buildLocalLongevityIndex(raw: any, asOf: string) {
  const currentMonth = asOf.slice(0, 7);
  const lastCompleted = shiftYm(currentMonth, -1);
  const covered = new Set(listMonthsInclusive('2024-12', lastCompleted));
  const trackMeta = new Map<string, { addedAt: string | null; baseline: number }>();
  for (const t of raw?.tracks || []) {
    trackMeta.set(String(t.id), {
      addedAt: t.date_added ? String(t.date_added) : null,
      baseline: Number(t.plays_to_12_2024 || 0),
    });
  }
  const byTrackId: Record<string, LongevityIconEntry[]> = {};
  let currentId = '';
  let bucket: Array<{ epochDay: number; plays: number; ym: string }> = [];
  const flush = () => {
    if (!currentId || bucket.length === 0) return;
    const meta = trackMeta.get(currentId);
    const icons = evaluateLongevityTrack(bucket, currentMonth, covered, meta?.addedAt ?? null, meta?.baseline ?? 0);
    if (icons.length > 0) byTrackId[currentId] = icons;
  };
  for (const row of raw?.days || []) {
    const id = String(row.trackId || '');
    const day = String(row.day || '');
    const plays = Number(row.plays || 0);
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(day) || plays <= 0) continue;
    if (id !== currentId) { flush(); currentId = id; bucket = []; }
    bucket.push({ epochDay: ymdToEpochDay(day), plays, ym: day.slice(0, 7) });
  }
  flush();
  return {
    version: 'longevity-v2',
    asOf,
    currentMonth,
    count: Object.keys(byTrackId).length,
    byTrackId,
  };
}

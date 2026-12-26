import type { Env } from './index';
import { BONUS_RULES, bonusSettings } from './bonusPlays';
import { SLEEP_PREFIX, sleepCreditSQL } from './sleepListening';
import { inactivityInputs } from './inactivityRanking';
import { inactivityCTEs } from '../../shared/inactivity-ranking';
import { getAllTimeRankingSettings } from './alltimeRankingSettings';
import {
  DURATION_BUCKETS,
  computeDashboardKpi,
  computeRankImpact,
  durationBucketOf,
  safePct,
  type DurationBucketKey,
} from '../../shared/bonus-dashboard-math';

const VN_OFFSET_MS = 7 * 3600 * 1000;
const todayVn = () => new Date(Date.now() + VN_OFFSET_MS).toISOString().slice(0, 10);
const shiftDay = (day: string, delta: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);
const diffDays = (a: string, b: string) =>
  Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

export async function bonusDashboard(env: Env, url: URL) {
  const today = todayVn();
  const rawFrom = url.searchParams.get('from') || shiftDay(today, -29);
  const rawTo = url.searchParams.get('to') || today;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : shiftDay(today, -29);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : today;
  const trackFilter = (url.searchParams.get('trackId') || '').trim();
  const ruleFilter = (url.searchParams.get('rule') || '').trim();
  const statusFilter = (url.searchParams.get('status') || 'effective').trim();
  const metric = url.searchParams.get('metric') === 'duration' ? 'duration' : 'plays';
  const spanDays = Math.max(1, diffDays(to, from) + 1);
  const granularity: 'day' | 'month' = spanDays <= 90 ? 'day' : 'month';

  const [settingsPayload, formula] = await Promise.all([
    bonusSettings(env),
    getAllTimeRankingSettings(env.DB),
  ]);
  const enabledMap = new Map<string, boolean>([
    ['sleep', settingsPayload.sleep],
    ['inactivity', settingsPayload.inactivity],
    ...settingsPayload.rules.map(r => [r.rule_type, r.enabled] as [string, boolean]),
  ]);

  // 1–4. Run Raw plays, Bonus events, Sleep/Read/Work deductions, and Inactivity v2 in a single D1 batch
  const rawStmt = env.DB.prepare(`
    SELECT p.track_id trackId,
      COALESCE(t.title, p.title) title,
      COALESCE(t.album_artist, t.artist, p.artist) artist,
      COALESCE(t.album, p.album, '') album,
      t.apple_pid persistentId,
      COALESCE(t.duration_s, 0) dur,
      COALESCE(t.rank_weight_override, t.rank_weight_custom, t.rank_weight, 1) weight,
      COUNT(*) plays
    FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
    WHERE p.track_id IS NOT NULL
      AND COALESCE(p.native_event_id,'') NOT LIKE 'apple-music:count:%'
      AND p.play_date BETWEEN ?1 AND ?2
      AND (?3 = '' OR p.track_id = ?3)
    GROUP BY p.track_id
  `).bind(from, to, trackFilter);

  const bonusStmt = env.DB.prepare(`
    SELECT b.event_id eventId, b.track_id trackId, b.rule_type ruleType,
      b.award_completed_at awardCompletedAt, b.award_local_date awardLocalDate,
      b.bonus_milli_plays bonusMilliPlays, b.bonus_duration_ms bonusDurationMs,
      b.evidence_json evidenceJson, b.revoked_at revokedAt, b.revoke_reason revokeReason,
      r.enabled ruleEnabled,
      t.title, COALESCE(t.album_artist, t.artist) artist, COALESCE(t.album, '') album,
      t.apple_pid persistentId, COALESCE(t.duration_s, 0) dur,
      COALESCE(t.rank_weight_override, t.rank_weight_custom, t.rank_weight, 1) weight
    FROM bonus_events b
    JOIN bonus_rule_settings r ON r.rule_type = b.rule_type
    JOIN tracks t ON t.id = b.track_id
    WHERE b.award_local_date BETWEEN ?1 AND ?2
      AND (?3 = '' OR b.track_id = ?3)
    ORDER BY b.award_completed_at DESC, b.event_id DESC
  `).bind(from, to, trackFilter);

  const sleepStmt = env.DB.prepare(`
    SELECT 'sleep-native:' || COALESCE(json_extract(s.value,'$.eventId'), CAST(p.id AS TEXT)) eventId,
      p.track_id trackId, p.play_date awardLocalDate, COALESCE(p.completed_at, p.played_at) awardCompletedAt,
      1000 - COALESCE(json_extract(s.value,'$.creditMilli'), 1000) deductionMilli,
      (1000 - COALESCE(json_extract(s.value,'$.creditMilli'), 1000)) * COALESCE(t.duration_s, 0) deductionDurationMs,
      1000 - (${sleepCreditSQL('p')}) appliedMilli,
      json_extract(s.value,'$.mode') sleepMode,
      json_extract(s.value,'$.queueCount') queueCount,
      json_extract(s.value,'$.sessionPosition') sessionPosition,
      json_extract(s.value,'$.sessionId') sessionId,
      json_extract(s.value,'$.revokedAt') revokedAt,
      json_extract(s.value,'$.revokeReason') revokeReason,
      t.title, COALESCE(t.album_artist, t.artist) artist, COALESCE(t.album, '') album,
      t.apple_pid persistentId, COALESCE(t.duration_s, 0) dur,
      COALESCE(t.rank_weight_override, t.rank_weight_custom, t.rank_weight, 1) weight
    FROM plays p
    JOIN tracks t ON t.id = p.track_id
    JOIN settings s ON s.key = '${SLEEP_PREFIX}' || p.id
    WHERE p.play_date BETWEEN ?1 AND ?2
      AND (?3 = '' OR p.track_id = ?3)
    ORDER BY awardCompletedAt DESC
  `).bind(from, to, trackFilter);

  const asOf = to < today ? to : today;
  const inactivityFilter = trackFilter ? 'AND id=?3' : '';
  const inactivitySql = `WITH RECURSIVE ${inactivityInputs('at', inactivityFilter)},${inactivityCTEs(formula)}
    SELECT 'inactivity:v1:' || l.track_id || ':' || l.day eventId,
      l.track_id trackId, l.day awardLocalDate,
      CAST(strftime('%s', l.day || ' 00:00:00', '-7 hours') AS INTEGER) awardCompletedAt,
      l.level,
      COALESCE(json_extract(s.value,'$.amountMilli'), l.assessed_milli) deductionMilli,
      l.amount_milli * CASE WHEN EXISTS(SELECT 1 FROM settings WHERE key='inactivity_enabled_v1' AND value='false') THEN 0 ELSE 1 END appliedMilli,
      l.amount_milli * t.dur deductionDurationMs,
      json_extract(s.value,'$.revokedAt') revokedAt,
      json_extract(s.value,'$.reason') revokeReason,
      tr.title, COALESCE(tr.album_artist, tr.artist) artist, COALESCE(tr.album, '') album,
      tr.apple_pid persistentId, COALESCE(tr.duration_s, 0) dur, t.weight
    FROM decay_ledger l
    JOIN decay_tracks t USING(track_id)
    JOIN tracks tr ON tr.id = l.track_id
    LEFT JOIN settings s ON s.key = 'inactivity:v1:' || l.track_id || ':' || l.day
    WHERE l.seq > 0 AND l.day BETWEEN ?4 AND ?5 AND (l.assessed_milli > 0 OR s.key IS NOT NULL)
    ORDER BY l.day DESC, l.track_id`;
  const inactStmt = trackFilter
    ? env.DB.prepare(inactivitySql).bind(asOf, env.LASTFM_FROM, trackFilter, from, to)
    : env.DB.prepare(inactivitySql.replace('?4', '?3').replace('?5', '?4')).bind(asOf, env.LASTFM_FROM, from, to);

  const [rawRes, bonusRes, sleepRes, inactRes] = await env.DB.batch([
    rawStmt,
    bonusStmt,
    sleepStmt,
    inactStmt,
  ]);
  const rawRows = (rawRes.results ?? []) as any[];
  const bonusRows = (bonusRes.results ?? []) as any[];
  const sleepRows = (sleepRes.results ?? []) as any[];
  const inactivityRows = (inactRes.results ?? []) as any[];

  // --- Aggregate KPI, By-Rule, Timeline, Track Impact, Duration Buckets, Ledger ---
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

  for (const r of rawRows) {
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
  const toBucket = (day: string) => granularity === 'day' ? day : day.slice(0, 7);
  const ensureBucket = (day: string) => {
    const b = toBucket(day);
    let row = timelineMap.get(b);
    if (!row) { row = { bucket: b, bonusMilli: 0, bonusDurationMs: 0, penaltyMilli: 0, penaltyDurationMs: 0, coeffReductionMilli: 0, coeffReductionDurationMs: 0 }; timelineMap.set(b, row); }
    return row;
  };

  const ledger: any[] = [];

  for (const b of bonusRows) {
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

  for (const s of sleepRows) {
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

  for (const inc of inactivityRows) {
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
    .map(b => ({
      ...b,
      netMilli: b.bonusMilli - b.penaltyMilli,
      netDurationMs: b.bonusDurationMs - b.penaltyDurationMs,
    }));

  // Affected tracks & Duration buckets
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
    const effectiveScore = Math.max(0, preW * t.weight - inact);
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
      effectiveScore,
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
  const mVal = (row: typeof trackRows[number], field: 'bonus' | 'penalty' | 'net') =>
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

  // Fair rank impact (only when not filtered to a single track)
  const rankImpact = trackFilter ? null : (() => {
    const songCandidates = trackRows.map(t => {
      const rawBase = metric === 'duration' ? t.rawDurationMs : t.rawMilli;
      const preW = metric === 'duration'
        ? (t.rawDurationMs + t.bonusDurationMs - t.sleepReadDurationMs)
        : (t.rawMilli + t.bonusMilli - t.sleepReadMilli);
      const inact = metric === 'duration' ? t.inactivityDurationMs : t.inactivityMilli;
      return {
        id: t.trackId, title: t.title, subtitle: t.artist,
        rawScore: rawBase * t.weight,
        effectiveScore: Math.max(0, preW * t.weight - inact),
      };
    });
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
      const rawBase = (metric === 'duration' ? t.rawDurationMs : t.rawMilli) * t.weight;
      const effBase = Math.max(0, ((metric === 'duration'
        ? (t.rawDurationMs + t.bonusDurationMs - t.sleepReadDurationMs)
        : (t.rawMilli + t.bonusMilli - t.sleepReadMilli)) * t.weight) - (metric === 'duration' ? t.inactivityDurationMs : t.inactivityMilli));
      const cur = albumAgg.get(key) || { title: t.album, artist: t.artist, raw: 0, eff: 0 };
      cur.raw += rawBase; cur.eff += effBase;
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

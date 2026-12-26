import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  buildSongLifecycleTimeline,
  SONG_LIFECYCLE_META,
} from '../../../../shared/song-lifecycle';
import {
  ARTIST_LIFECYCLE_META,
  buildArtistLifecycleTimeline,
  type ArtistTrackDayPoint,
  type GlobalDayPoint,
} from '../../../../shared/artist-lifecycle';
import { LifecycleStateIcon } from '@/components/song-lifecycle-panel';
import { LONGEVITY_LABEL_META } from '@/lib/listening-longevity';
import { useTrackLongevityIcons } from '@/lib/longevity-index-store';
import { API_BASE, API_TOKEN } from '@/config';
import {
  computeListeningMilestones,
  type DailyPlayPoint,
  type MilestoneEntityKind,
  type MilestoneItem,
  type MilestoneKind,
  type RankSnapshotPoint,
} from '@/lib/listening-milestones';
import { vn, vnToday } from '@/lib/fmt';
import { getFresh } from '@/lib/api';
import type { PersonalRecordItem, PersonalRecordsResult } from '../../../../shared/personal-records';

interface ServerMilestonesPayload {
  cutoffDate?: string;
  baselinePlays?: number;
  baselineDurationSec?: number;
  dailyPlays?: DailyPlayPoint[];
  rankSnapshots?: RankSnapshotPoint[];
  trackDays?: ArtistTrackDayPoint[];
  globalDailyPlays?: GlobalDayPoint[];
}

interface UnifiedLifecycleSegment {
  state: string;
  label: string;
  shortLabel: string;
  color: string;
  startDate: string;
  endDate: string;
  days: number;
  playsInInterval: number;
  endW30: number;
  endP30: number;
  endActiveDays: number;
  reason: string;
  anchorDate: string;
  endShareW30?: number;
  endDistinctTracks?: number;
}

interface UnifiedLifecycleData {
  firstPlayDate: string | null;
  current: {
    state: string;
    label: string;
    shortLabel: string;
    color: string;
    n: number;
    reason: string;
  } | null;
  intervals: UnifiedLifecycleSegment[];
  peakPeriodCount?: number;
}

const cache = new Map<string, ServerMilestonesPayload>();
let personalRecordsCache: PersonalRecordsResult | null = null;
let personalRecordsPromise: Promise<PersonalRecordsResult | null> | null = null;

function loadSharedPersonalRecords(): Promise<PersonalRecordsResult | null> {
  if (personalRecordsCache) return Promise.resolve(personalRecordsCache);
  if (!personalRecordsPromise) {
    personalRecordsPromise = getFresh('/insights/personal-records?v=5')
      .then((res: any) => {
        if (res && Array.isArray(res.records)) {
          personalRecordsCache = res as PersonalRecordsResult;
          return personalRecordsCache;
        }
        return null;
      })
      .catch(() => null);
  }
  return personalRecordsPromise;
}

function fmtRecordPeriod(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym || '');
  return m ? `T${m[2]}/${m[1].slice(2)}` : ym || '';
}

function formatCompactMilestoneCount(n: number): string {
  if (n >= 1000 && n % 1000 === 0) return `${n / 1000}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

function MilestoneIcon({ item }: { item: MilestoneItem }) {
  const common = { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (item.kind === 'first_play') {
    // Starting flag for first recorded play
    return <svg {...common}><path d="M5 21V4" /><path d="M5 5h12l-2.5 4L17 13H5" /></svg>;
  }
  if (item.kind === 'play_count') {
    // Line circle badge with the exact milestone number inside (10, 50, 100, 1k...)
    const label = formatCompactMilestoneCount(item.threshold);
    const fontSize = label.length >= 3 ? 7.6 : label.length === 2 ? 9.5 : 10.5;
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9.6" />
        <text x="12" y="12.5" textAnchor="middle" dominantBaseline="central" fill="currentColor" stroke="none" fontSize={fontSize} fontWeight="700" fontFamily="inherit">{label}</text>
      </svg>
    );
  }
  if (item.kind === 'duration_hours') {
    // Clock for listening hours
    return <svg {...common}><circle cx="12" cy="12" r="9.2" /><path d="M12 7v5l3.5 2" /></svg>;
  }
  if (item.kind === 'rank') {
    if (item.threshold === 1) {
      // Crown for #1
      return <svg {...common}><path d="m3 18 2-10 4.5 4L12 5l2.5 7L19 8l2 10H3Z" /></svg>;
    }
    // Trophy for Top 10 / Top 100
    return <svg {...common}><path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" /><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v5M8.5 19h7" /></svg>;
  }
  if (item.kind === 'peak_day') {
    // Lightning bolt for peak single day
    return <svg {...common}><path d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12L13 2Z" /></svg>;
  }
  // Flame for longest consecutive streak
  return <svg {...common}><path d="M12 3c.5 3.5-2.5 5-2.5 8a3.5 3.5 0 0 0 7 0c0-2-1-3.5-2-4.8 2.8 1.2 4.5 3.8 4.5 6.8a7 7 0 1 1-14 0c0-4 3-7 7-10Z" /></svg>;
}

export interface ExtraMilestoneItem {
  key: string;
  title: string;
  subtitle: string;
  dateLabel: string;
  variant?: 'era' | 'record';
  onClick: () => void;
}

function EraCompassIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.2" />
      <polygon points="15.8 8.2 13.7 13.7 8.2 15.8 10.3 10.3 15.8 8.2" />
    </svg>
  );
}

function RecordTrophyIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f2d88f" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" />
      <path d="M8 6H5v2a3 3 0 0 0 3 3M16 6h3v2a3 3 0 0 1-3 3M12 13v5M8.5 20h7" />
    </svg>
  );
}

export function ListeningMilestonesSection({
  entityKind,
  entityId,
  entityTitle,
  fallbackBaselinePlays = 0,
  fallbackTotalPlays = 0,
  fallbackDurationSec = 0,
  fallbackCurrentRank,
  fallbackMonthlyPlays = [],
  fallbackRankSnapshots = [],
  extraMilestones = [],
  footer,
  onOpenDate,
  hideObsession = false,
}: {
  entityKind: MilestoneEntityKind;
  entityId: string;
  entityTitle?: string;
  fallbackBaselinePlays?: number;
  fallbackTotalPlays?: number;
  fallbackDurationSec?: number;
  fallbackCurrentRank?: number;
  fallbackMonthlyPlays?: Array<{ period: string; plays: number; durationSec?: number }>;
  fallbackRankSnapshots?: RankSnapshotPoint[];
  extraMilestones?: ExtraMilestoneItem[];
  footer?: ReactNode;
  onOpenDate?: (ymd: string) => void;
  hideObsession?: boolean;
}) {
  const today = vnToday();
  const longevityIcons = useTrackLongevityIcons(entityKind === 'song' ? entityId : undefined);
  const cacheKey = `${entityKind}:${entityId}`;
  const [payload, setPayload] = useState<ServerMilestonesPayload | null>(() => cache.get(cacheKey) || null);
  const [recordsData, setRecordsData] = useState<PersonalRecordsResult | null>(() => personalRecordsCache);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    if (!recordsData) {
      void loadSharedPersonalRecords().then(res => {
        if (active && res) setRecordsData(res);
      });
    }
    return () => {
      active = false;
    };
  }, [recordsData]);

  const recordMilestones = useMemo<ExtraMilestoneItem[]>(() => {
    if (!recordsData?.records?.length) return [];
    const norm = (v?: string | null) => String(v || '').trim().toLocaleLowerCase();
    const targetIdNorm = norm(entityId);
    const targetTitleNorm = norm(entityTitle);
    const albumKeyNorm = targetIdNorm.replace(/::/g, '\u001f');
    const out: ExtraMilestoneItem[] = [];
    for (const rec of recordsData.records as PersonalRecordItem[]) {
      for (const h of rec.holders || []) {
        let matched = false;
        if (entityKind === 'song' && h.entityKind === 'song') {
          matched =
            norm(h.entityId) === targetIdNorm ||
            (!!targetTitleNorm && norm(h.title) === targetTitleNorm);
        } else if (entityKind === 'artist' && h.entityKind === 'artist') {
          matched = norm(h.entityId) === targetIdNorm || norm(h.title) === targetIdNorm;
        } else if (entityKind === 'album' && h.entityKind === 'album') {
          matched =
            norm(h.entityId) === albumKeyNorm ||
            (!!targetTitleNorm && norm(h.title) === targetTitleNorm);
        }
        if (!matched) continue;
        out.push({
          key: `record:${rec.key}:${h.period}`,
          title: `Kỷ lục · ${rec.title}`,
          subtitle: `${rec.valueLabel} · ${h.evidence}`,
          dateLabel: fmtRecordPeriod(h.period),
          variant: 'record',
          onClick: () => {
            if (onOpenDate && /^\d{4}-\d{2}$/.test(h.period)) {
              onOpenDate(`${h.period}-01`);
            }
          },
        });
        break;
      }
    }
    return out;
  }, [recordsData, entityKind, entityId, entityTitle, onOpenDate]);

  const combinedExtras = useMemo(
    () => [...recordMilestones, ...extraMilestones],
    [recordMilestones, extraMilestones],
  );
  const [showUndated, setShowUndated] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [selectedIntervalIdx, setSelectedIntervalIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!entityId) return;
    if (cache.has(cacheKey)) {
      setPayload(cache.get(cacheKey)!);
      return;
    }
    const controller = new AbortController();
    fetch(`${API_BASE}/milestones?kind=${encodeURIComponent(entityKind)}&id=${encodeURIComponent(entityId)}`, {
      headers: { Authorization: `Bearer ${API_TOKEN}` },
      signal: controller.signal,
    })
      .then(r => (r.ok ? r.json() : null))
      .then((data: ServerMilestonesPayload | null) => {
        if (controller.signal.aborted || !data) return;
        cache.set(cacheKey, data);
        setPayload(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [cacheKey, entityKind, entityId]);

  const result = useMemo(() => {
    let dailyPlays: DailyPlayPoint[] = payload?.dailyPlays || [];
    let baselinePlays = payload?.baselinePlays ?? fallbackBaselinePlays;
    let baselineDurationSec = payload?.baselineDurationSec ?? 0;

    // Preview/offline fallback when GET /milestones is not deployed yet
    if (!payload) {
      const monthlyPoints: DailyPlayPoint[] = [];
      let sumMonthlyPlays = 0;
      let sumMonthlyDur = 0;
      for (const m of fallbackMonthlyPlays) {
        if (!/^\d{4}-\d{2}$/.test(m.period)) continue;
        const p = Math.max(0, Math.round(Number(m.plays) || 0));
        const d = Math.max(0, Number(m.durationSec) || 0);
        if (p <= 0 && d <= 0) continue;
        sumMonthlyPlays += p;
        sumMonthlyDur += d;
        monthlyPoints.push({ date: `${m.period}-28`, plays: p, durationSec: d });
      }
      dailyPlays = monthlyPoints;
      if (fallbackTotalPlays > sumMonthlyPlays) {
        baselinePlays = Math.max(baselinePlays, Math.round(fallbackTotalPlays - sumMonthlyPlays));
      }
      if (fallbackDurationSec > sumMonthlyDur) {
        baselineDurationSec = Math.max(baselineDurationSec, fallbackDurationSec - sumMonthlyDur);
      }
    }

    const rankSnapshots: RankSnapshotPoint[] = payload?.rankSnapshots?.length
      ? payload.rankSnapshots
      : fallbackRankSnapshots.length
        ? fallbackRankSnapshots
        : (fallbackCurrentRank && fallbackCurrentRank >= 1
          ? [{ period: 'Hiện tại', rank: fallbackCurrentRank }]
          : []);

    const computed = computeListeningMilestones({
      entityKind,
      entityKey: entityId,
      cutoffDate: payload?.cutoffDate || '2024-12-02',
      baselinePlays,
      baselineDurationSec,
      dailyPlays,
      rankSnapshots,
    });

    if (!payload) {
      // Mark month-derived fallback dates clearly as "Trong lịch sử đã ghi nhận" (month-level)
      const fmtMonthFallback = (item: MilestoneItem): MilestoneItem => {
        if (item.kind === 'rank' || !item.date) return item;
        const ym = `T${Number(item.date.slice(5, 7))}/${item.date.slice(2, 4)}`;
        return {
          ...item,
          dateLabel: ym,
          evidenceBadge: 'Trong lịch sử đã ghi nhận',
        };
      };
      return {
        ...computed,
        dated: computed.dated.filter(m => m.kind !== 'peak_day' && m.kind !== 'longest_streak').map(fmtMonthFallback),
      };
    }
    return computed;
  }, [
    payload,
    entityKind,
    entityId,
    fallbackBaselinePlays,
    fallbackTotalPlays,
    fallbackDurationSec,
    fallbackCurrentRank,
    fallbackMonthlyPlays,
    fallbackRankSnapshots,
  ]);

  const lifecycle = useMemo<UnifiedLifecycleData | null>(() => {
    if (!payload) return null;
    if (entityKind === 'artist') {
      const pts: ArtistTrackDayPoint[] = payload.trackDays?.length
        ? payload.trackDays
        : (payload.dailyPlays || []).map(d => ({ date: d.date, trackKey: entityId, plays: d.plays }));
      if (!pts.length) return null;
      const tl = buildArtistLifecycleTimeline(pts, today, {
        baselinePlays: payload.baselinePlays ?? fallbackBaselinePlays,
        globalDailyPlays: payload.globalDailyPlays,
      });
      return {
        firstPlayDate: tl.firstPlayDate,
        peakPeriodCount: tl.peakPeriodCount,
        current: tl.current
          ? {
              state: tl.current.state,
              label: tl.current.label,
              shortLabel: ARTIST_LIFECYCLE_META[tl.current.state].shortLabel,
              color: ARTIST_LIFECYCLE_META[tl.current.state].color,
              n: tl.current.n,
              reason: tl.current.reason,
            }
          : null,
        intervals: tl.intervals.map(seg => ({
          state: seg.state,
          label: seg.label,
          shortLabel: ARTIST_LIFECYCLE_META[seg.state].shortLabel,
          color: ARTIST_LIFECYCLE_META[seg.state].color,
          startDate: seg.startDate,
          endDate: seg.endDate,
          days: seg.days,
          playsInInterval: seg.playsInInterval,
          endW30: seg.endW30,
          endP30: seg.endP30,
          endActiveDays: seg.endActiveDays,
          reason: seg.reason,
          anchorDate: seg.anchorDate,
          endShareW30: seg.endShareW30,
          endDistinctTracks: seg.endDistinctTracks,
        })),
      };
    }
    if (!payload.dailyPlays?.length) return null;
    const tl = buildSongLifecycleTimeline(
      payload.dailyPlays.map(d => ({ date: d.date, plays: d.plays })),
      today,
      { baselinePlays: payload.baselinePlays ?? fallbackBaselinePlays },
    );
    return {
      firstPlayDate: tl.firstPlayDate,
      current: tl.current
        ? {
            state: tl.current.state,
            label: tl.current.label,
            shortLabel: SONG_LIFECYCLE_META[tl.current.state].shortLabel,
            color: SONG_LIFECYCLE_META[tl.current.state].color,
            n: tl.current.n,
            reason: tl.current.reason,
          }
        : null,
      intervals: tl.intervals.map(seg => ({
        state: seg.state,
        label: seg.label,
        shortLabel: SONG_LIFECYCLE_META[seg.state].shortLabel,
        color: SONG_LIFECYCLE_META[seg.state].color,
        startDate: seg.startDate,
        endDate: seg.endDate,
        days: seg.days,
        playsInInterval: seg.playsInInterval,
        endW30: seg.endW30,
        endP30: seg.endP30,
        endActiveDays: seg.endActiveDays,
        reason: seg.reason,
        anchorDate: seg.anchorDate,
      })),
    };
  }, [entityKind, entityId, payload, fallbackBaselinePlays, today]);

  const selectedInterval: UnifiedLifecycleSegment | null =
    lifecycle && selectedIntervalIdx != null ? lifecycle.intervals[selectedIntervalIdx] ?? null : null;

  const resolveMilestoneYmd = (m: MilestoneItem): string | null => {
    if (typeof m.date === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(m.date)) return m.date;
      if (/^\d{4}-\d{2}$/.test(m.date)) return `${m.date}-15`;
    }
    if (typeof m.dateLabel === 'string') {
      const dm = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(m.dateLabel.trim());
      if (dm) return `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
      const tm = /^T(\d{1,2})\/(\d{2,4})$/.exec(m.dateLabel.trim());
      if (tm) {
        const y = tm[2].length === 2 ? `20${tm[2]}` : tm[2];
        return `${y}-${tm[1].padStart(2, '0')}-15`;
      }
    }
    return null;
  };

  const timelineMeta = useMemo(() => {
    if (!lifecycle || !lifecycle.firstPlayDate || !lifecycle.intervals.length) return null;
    const startMs = Date.parse(`${lifecycle.firstPlayDate}T00:00:00Z`);
    const endMs = Date.parse(`${today}T00:00:00Z`);
    const totalSpan = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
    const allTimedMilestones = [...result.dated, ...result.undated]
      .map(m => ({ item: m, ymd: resolveMilestoneYmd(m) }))
      .filter((x): x is { item: MilestoneItem; ymd: string } => Boolean(x.ymd));

    const resolveExtraRange = (ex: ExtraMilestoneItem): { start: string; end: string; exactYmd?: string } | null => {
      const toYmd = (d: string, mo: string, yr: string) => {
        const y = yr.length === 2 ? `20${yr}` : yr;
        return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
      };
      if (ex.variant === 'record') {
        const subDate = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/.exec(String(ex.subtitle || ''));
        if (subDate) {
          const ymd = toYmd(subDate[1], subDate[2], subDate[3]);
          return { start: ymd, end: ymd, exactYmd: ymd };
        }
        const tm = /^T(\d{1,2})\/(\d{2,4})$/.exec(String(ex.dateLabel || '').trim());
        if (tm) {
          const y = Number(tm[2].length === 2 ? `20${tm[2]}` : tm[2]);
          const mo = Number(tm[1]);
          const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
          const ym = `${y}-${String(mo).padStart(2, '0')}`;
          return { start: `${ym}-01`, end: `${ym}-${String(lastDay).padStart(2, '0')}`, exactYmd: `${ym}-15` };
        }
      }
      const lbl = String(ex.dateLabel || '').trim();
      const m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?[–-](\d{1,2}\/\d{1,2}\/\d{2,4}|Nay)$/i.exec(lbl);
      if (!m) return null;
      let endYmd = today;
      let fallbackYr = today.slice(0, 4);
      if (m[4].toLowerCase() !== 'nay') {
        const em = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(m[4]);
        if (!em) return null;
        endYmd = toYmd(em[1], em[2], em[3]);
        fallbackYr = endYmd.slice(0, 4);
      }
      const startYmd = toYmd(m[1], m[2], m[3] || fallbackYr);
      return { start: startYmd, end: endYmd };
    };

    type UnifiedBlock =
      | { kind: 'period'; sortDate: string; key: string; periodNum: number; seg: UnifiedLifecycleSegment; segIdx: number; rawSegIndices: number[]; milestones: MilestoneItem[]; extras: ExtraMilestoneItem[] }
      | { kind: 'milestone'; sortDate: string; key: string; item: MilestoneItem }
      | { kind: 'extra'; sortDate: string; key: string; item: ExtraMilestoneItem };

    // Collapse tiny <=3-day 0-play boundary flickers and absorb past 0-play Cooling/Decline lead-ins into Dormant
    // so the timeline stays focused on meaningful periods without altering the underlying daily rules.
    const smoothedPhases: Array<{ seg: UnifiedLifecycleSegment; segIdx: number; rawSegIndices: number[] }> = [];
    let pendingSilentCooling: { seg: UnifiedLifecycleSegment; idx: number } | null = null;
    lifecycle.intervals.forEach((seg, segIdx) => {
      if (seg.state === 'unclassified') return;
      if (seg.days <= 3 && seg.playsInInterval === 0 && seg.endDate !== today) return;
      if ((seg.state === 'cooling' || seg.state === 'decline') && seg.playsInInterval === 0 && seg.endDate !== today) {
        pendingSilentCooling = { seg, idx: segIdx };
        return;
      }
      let nextSeg = seg;
      const absorbedIndices = [segIdx];
      if (pendingSilentCooling) {
        if (seg.state === 'dormant') {
          nextSeg = {
            ...seg,
            startDate: pendingSilentCooling.seg.startDate,
            days: seg.days + pendingSilentCooling.seg.days,
          };
          absorbedIndices.unshift(pendingSilentCooling.idx);
        }
        pendingSilentCooling = null;
      }
      const prev = smoothedPhases[smoothedPhases.length - 1];
      if (prev && prev.seg.state === nextSeg.state) {
        prev.seg = {
          ...prev.seg,
          endDate: nextSeg.endDate,
          days: prev.seg.days + nextSeg.days,
          playsInInterval: prev.seg.playsInInterval + nextSeg.playsInInterval,
          endW30: nextSeg.endW30,
          endP30: nextSeg.endP30,
          endActiveDays: nextSeg.endActiveDays,
          reason: nextSeg.reason,
          anchorDate: nextSeg.anchorDate,
        };
        prev.rawSegIndices.push(...absorbedIndices);
      } else {
        smoothedPhases.push({ seg: nextSeg, segIdx, rawSegIndices: absorbedIndices });
      }
    });

    // General hysteresis smoothing:
    // 1) Absorb any short <=10d non-milestone blip (not discovery/revival/dormant) sandwiched between two identical states (A -> short B -> A => A).
    // 2) Absorb any short <=7d 0-play stable/cooling transition flicker into its preceding phase.
    const isProtectedMilestoneState = (st: string) =>
      st === 'discovery' || st === 'revival' || st === 'comeback' || st === 'dormant';
    const isTransientDriftState = (st: string) =>
      st === 'stable' || st === 'steady' || st === 'cooling' || st === 'decline';
    let mergedAny = true;
    while (mergedAny) {
      mergedAny = false;
      for (let i = 1; i < smoothedPhases.length - 1; i += 1) {
        const prev = smoothedPhases[i - 1];
        const mid = smoothedPhases[i];
        const next = smoothedPhases[i + 1];
        if (mid.seg.endDate === today || isProtectedMilestoneState(mid.seg.state)) continue;
        if (prev.seg.state === next.seg.state && mid.seg.days <= 10) {
          prev.seg = {
            ...prev.seg,
            endDate: next.seg.endDate,
            days: prev.seg.days + mid.seg.days + next.seg.days,
            playsInInterval: prev.seg.playsInInterval + mid.seg.playsInInterval + next.seg.playsInInterval,
            endW30: next.seg.endW30,
            endP30: next.seg.endP30,
            endActiveDays: next.seg.endActiveDays,
            reason: next.seg.reason,
            anchorDate: next.seg.anchorDate,
          };
          prev.rawSegIndices.push(...mid.rawSegIndices, ...next.rawSegIndices);
          smoothedPhases.splice(i, 2);
          mergedAny = true;
          break;
        }
        if (isTransientDriftState(mid.seg.state) && mid.seg.days <= 7 && mid.seg.playsInInterval === 0 && !isProtectedMilestoneState(prev.seg.state)) {
          prev.seg = {
            ...prev.seg,
            endDate: mid.seg.endDate,
            days: prev.seg.days + mid.seg.days,
            endW30: mid.seg.endW30,
            endP30: mid.seg.endP30,
            endActiveDays: mid.seg.endActiveDays,
          };
          prev.rawSegIndices.push(...mid.rawSegIndices);
          smoothedPhases.splice(i, 1);
          mergedAny = true;
          break;
        }
      }
    }

    const barSegs = smoothedPhases.length > 0 ? smoothedPhases : lifecycle.intervals.map((seg, idx) => ({ seg, segIdx: idx, rawSegIndices: [idx] }));
    const rawWidths = barSegs.map(({ seg }) => Math.max(1.8, (seg.days / totalSpan) * 100));
    const sumW = rawWidths.reduce((s, w) => s + w, 0) || 100;
    let accLeft = 0;
    const inlineBarLayout = barSegs.map(({ seg, segIdx }, idx) => {
      const width = (rawWidths[idx] / sumW) * 100;
      const left = accLeft;
      accLeft += width;
      return { seg, idx: segIdx, left, width };
    });

    const pctForYmd = (ymd: string): number => {
      const hit = inlineBarLayout.find(b => ymd >= b.seg.startDate && ymd <= b.seg.endDate);
      if (hit) {
        const sMs = Date.parse(`${hit.seg.startDate}T00:00:00Z`);
        const yMs = Date.parse(`${ymd}T00:00:00Z`);
        const dayInSeg = Math.max(0, Math.min(hit.seg.days - 1, Math.round((yMs - sMs) / 86_400_000)));
        const frac = (dayInSeg + 0.5) / Math.max(1, hit.seg.days);
        return Math.min(97, Math.max(3, hit.left + frac * hit.width));
      }
      const ms = Date.parse(`${ymd}T00:00:00Z`);
      const dayOffset = Math.round((ms - startMs) / 86_400_000);
      return Math.min(97, Math.max(3, ((dayOffset + 0.5) / totalSpan) * 100));
    };

    type TimelinePin =
      | { kind: 'milestone'; key: string; title: string; dateLabel: string; ymd: string; inlinePct: number; item: MilestoneItem }
      | { kind: 'record'; key: string; title: string; dateLabel: string; ymd: string; inlinePct: number; extra: ExtraMilestoneItem; hostPeriodKey?: string; hostSegIdx?: number };

    const pins: TimelinePin[] = allTimedMilestones.map(({ item, ymd }) => ({
      kind: 'milestone',
      key: item.key,
      title: item.title,
      dateLabel: item.dateLabel,
      ymd,
      inlinePct: pctForYmd(ymd),
      item,
    }));

    const rawSegToPeriod = new Map<number, { key: string; periodNum: number }>();
    const periodBlocks: Array<Extract<UnifiedBlock, { kind: 'period' }>> = smoothedPhases.map(({ seg, segIdx, rawSegIndices }, idx) => {
      const key = `ph:${seg.state}:${seg.startDate}`;
      const periodNum = idx + 1;
      for (const rIdx of rawSegIndices) {
        rawSegToPeriod.set(rIdx, { key, periodNum });
      }
      return {
        kind: 'period',
        sortDate: seg.endDate,
        key,
        periodNum,
        seg,
        segIdx,
        rawSegIndices,
        milestones: [],
        extras: [],
      };
    });

    const firstPeriodStart = periodBlocks[0]?.seg.startDate || lifecycle.firstPlayDate || '2024-12-02';
    const preLogMilestones: Array<{ item: MilestoneItem; ymd: string }> = [];
    const preLogExtras: Array<{ item: ExtraMilestoneItem; sortDate: string }> = [];

    const standaloneMilestones: Array<Extract<UnifiedBlock, { kind: 'milestone' }>> = [];
    for (const { item, ymd } of allTimedMilestones) {
      // Attach milestone to the period that covers its date
      const host = periodBlocks.find(b => ymd >= b.seg.startDate && ymd <= b.seg.endDate);
      if (host) {
        host.milestones.push(item);
      } else if (ymd < firstPeriodStart) {
        preLogMilestones.push({ item, ymd });
      } else {
        standaloneMilestones.push({ kind: 'milestone', sortDate: ymd, key: `ms:${item.key}`, item });
      }
    }

    const standaloneExtras: Array<Extract<UnifiedBlock, { kind: 'extra' }>> = [];
    for (const ex of combinedExtras) {
      const range = resolveExtraRange(ex);
      let host: Extract<UnifiedBlock, { kind: 'period' }> | undefined;
      if (range) {
        const overlapping = periodBlocks.filter(
          b => b.seg.startDate <= range.end && b.seg.endDate >= range.start,
        );
        host =
          overlapping.find(b => b.seg.state === 'dominance' || b.seg.state === 'golden_age' || b.seg.state === 'peak') ||
          overlapping[overlapping.length - 1];
        if (host) {
          host.extras.push(ex);
        } else if (range.end < firstPeriodStart) {
          preLogExtras.push({ item: ex, sortDate: range.end });
        } else {
          standaloneExtras.push({ kind: 'extra', sortDate: range.end, key: `ex:${ex.key}`, item: ex });
        }
      } else {
        standaloneExtras.push({ kind: 'extra', sortDate: today, key: `ex:${ex.key}`, item: ex });
      }
      if (ex.variant === 'record' && range) {
        const ymd = range.exactYmd || range.start;
        if (ymd && Number.isFinite(Date.parse(`${ymd}T00:00:00Z`))) {
          pins.push({
            kind: 'record',
            key: ex.key,
            title: ex.title,
            dateLabel: ex.dateLabel,
            ymd,
            inlinePct: pctForYmd(ymd),
            extra: ex,
            hostPeriodKey: host?.key,
            hostSegIdx: host?.segIdx,
          });
        }
      }
    }

    if (preLogMilestones.length > 0 || preLogExtras.length > 0) {
      const preDates = [
        ...preLogMilestones.map(x => x.ymd),
        ...preLogExtras.map(x => x.sortDate),
      ].sort();
      const preStart = preDates[0] || '2024-05-01';
      const preEndMs = Date.parse(`${firstPeriodStart}T00:00:00Z`) - 86_400_000;
      const preEnd = Number.isFinite(preEndMs) ? new Date(preEndMs).toISOString().slice(0, 10) : '2024-12-01';
      const preDays = Math.max(1, Math.round((Date.parse(`${preEnd}T00:00:00Z`) - Date.parse(`${preStart}T00:00:00Z`)) / 86_400_000) + 1);
      const basePlays = payload?.baselinePlays ?? fallbackBaselinePlays ?? 0;
      preLogExtras.sort((a, b) => a.sortDate.localeCompare(b.sortDate));
      periodBlocks.unshift({
        kind: 'period',
        sortDate: preEnd,
        key: 'ph:baseline:pre-log',
        periodNum: 0,
        seg: {
          state: 'baseline',
          label: 'Giai đoạn nền',
          shortLabel: 'Nền',
          color: '#94a3b8',
          startDate: preStart,
          endDate: preEnd,
          days: preDays,
          playsInInterval: basePlays,
          endW30: 0,
          endP30: 0,
          endActiveDays: 0,
          reason: `Lịch sử BXH & lượt nghe tích lũy trước khi bắt đầu ghi nhật ký từng ngày (${firstPeriodStart}).`,
          anchorDate: firstPeriodStart,
        },
        segIdx: -1,
        rawSegIndices: [],
        milestones: preLogMilestones.map(x => x.item),
        extras: preLogExtras.map(x => x.item),
      });
    }

    for (const b of periodBlocks) {
      b.milestones.sort((a, c) => (resolveMilestoneYmd(a) || '').localeCompare(resolveMilestoneYmd(c) || ''));
    }

    const entries: UnifiedBlock[] = [...periodBlocks, ...standaloneMilestones, ...standaloneExtras];
    entries.sort((a, b) => a.sortDate.localeCompare(b.sortDate) || (a.kind === 'period' ? -1 : 1));

    const pinnedKeys = new Set(allTimedMilestones.map(x => x.item.key));
    const remainingUndated = result.undated.filter(m => !pinnedKeys.has(m.key));

    return { totalSpan, pins, entries, remainingUndated, rawSegToPeriod, inlineBarLayout };
  }, [lifecycle, result.dated, result.undated, combinedExtras, today]);

  const fmtShortDate = (ymd: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
    if (!m) return ymd;
    return `${Number(m[3])}/${Number(m[2])}/${m[1].slice(2)}`;
  };

  const useUnifiedTimeline = Boolean(lifecycle && timelineMeta && lifecycle.intervals.length > 0);
  const totalDatedCount = useUnifiedTimeline
    ? combinedExtras.length + (timelineMeta?.entries.length || 0)
    : combinedExtras.length + result.dated.length;
  const effectiveUndated = useUnifiedTimeline ? (timelineMeta?.remainingUndated || []) : result.undated;
  if (totalDatedCount === 0 && effectiveUndated.length === 0 && !footer && !lifecycle?.current) return null;

  const shownExtra = expanded ? combinedExtras : combinedExtras.slice(0, 3);
  const shownDated = expanded ? result.dated : result.dated.slice(0, Math.max(0, 3 - shownExtra.length));
  const shownUnified = expanded ? (timelineMeta?.entries || []) : (timelineMeta?.entries || []).slice(0, 4);

  const renderExtraRow = (item: ExtraMilestoneItem) => {
    const isRecord = item.variant === 'record';
    return (
      <div key={item.key} className={'ms-item' + (isRecord ? ' is-record-milestone' : '')}>
        <button type="button" className="ms-row" onClick={item.onClick}>
          <span className="ms-icon" data-milestone-kind={isRecord ? 'record' : 'era'} aria-hidden="true">
            {isRecord ? <RecordTrophyIcon /> : <EraCompassIcon />}
          </span>
          <div className="ms-copy">
            <strong style={isRecord ? { color: '#f2d88f' } : undefined}>{item.title}</strong>
            <span className="t3 ms-badge">{item.subtitle}</span>
          </div>
          <span className="ms-date num t2">{item.dateLabel}</span>
        </button>
      </div>
    );
  };

  const renderRow = (item: MilestoneItem) => {
    const isOpen = activeKey === item.key;
    const inSelectedPhase = Boolean(
      selectedInterval &&
        item.date &&
        item.date >= selectedInterval.startDate &&
        item.date <= selectedInterval.endDate,
    );
    return (
      <div key={item.key} className={'ms-item' + (inSelectedPhase ? ' is-phase-match' : '')}>
        <button
          type="button"
          className="ms-row"
          aria-expanded={isOpen}
          onClick={() => setActiveKey(isOpen ? null : item.key)}
        >
          <span className="ms-icon" data-milestone-kind={item.kind} aria-hidden="true"><MilestoneIcon item={item} /></span>
          <div className="ms-copy">
            <strong>{item.title}</strong>
            <span className="t3 ms-badge">{item.evidenceBadge}</span>
          </div>
          <span className="ms-date num t2">{item.dateLabel}</span>
        </button>
        {isOpen && <div className="ms-detail t3">{item.detail}</div>}
      </div>
    );
  };

  return (
    <section className="listening-milestones-section" aria-label="Cột mốc nghe nhạc">
      <div className="sec-row ms-heading">
        <div className="ms-heading-left">
          <div className="sec">{useUnifiedTimeline ? 'Vòng đời' : 'Cột mốc nghe nhạc'}</div>
          {longevityIcons
            .filter(l => (l.id === 'Obsession' && !hideObsession && lifecycle?.current?.state !== 'evergreen') || l.id === 'Seasonal')
            .slice(0, 1)
            .map(l => (
              <span
                key={l.id}
                className="lifecycle-state-pill"
                style={{ ['--lc-color' as any]: l.id === 'Obsession' ? '#c4b5fd' : '#7dd3fc' }}
                title={LONGEVITY_LABEL_META[l.id]?.displayName || l.displayName}
              >
                <span>{l.icon}</span>
                {LONGEVITY_LABEL_META[l.id]?.displayName || l.displayName}
              </span>
            ))}
          {lifecycle?.current && (
            <span
              className="lifecycle-state-pill"
              style={{ ['--lc-color' as any]: lifecycle.current.color }}
              title={lifecycle.current.reason}
            >
              <LifecycleStateIcon state={lifecycle.current.state} size={11} />
              {lifecycle.current.shortLabel}
            </span>
          )}
        </div>
        {totalDatedCount > (useUnifiedTimeline ? 4 : 3) && (
          <button
            type="button"
            className="ms-toggle-all"
            onClick={() => setExpanded(v => !v)}
          >
            {expanded ? 'Thu gọn' : `Xem tất cả (${vn(totalDatedCount)})`}
          </button>
        )}
      </div>

      <div className="card ms-card">
        {useUnifiedTimeline && lifecycle && timelineMeta ? (
          <>
            <div className="ms-lifecycle-wrap">
              <div className="ms-lifecycle-ribbon-box" aria-label="Dải vòng đời và cột mốc">
                {timelineMeta.pins.length > 0 && (
                  <div className="ms-lifecycle-pin-track">
                    {timelineMeta.pins.map(pin => (
                      <button
                        key={`pin:${pin.key}`}
                        type="button"
                        className={
                          'ms-lifecycle-pin-badge' +
                          (pin.kind === 'record' ? ' is-record-pin' : '') +
                          (activeKey === pin.key ? ' is-active' : '')
                        }
                        style={{ left: `${pin.inlinePct}%` }}
                        title={`${pin.title} (${pin.dateLabel})`}
                        aria-label={`${pin.title} (${pin.dateLabel})`}
                        onClick={() => {
                          setExpanded(true);
                          if (pin.kind === 'record') {
                            if (pin.hostSegIdx != null) {
                              setSelectedIntervalIdx(prev => (prev === pin.hostSegIdx ? null : pin.hostSegIdx!));
                            }
                            setActiveKey(prev => (prev === pin.key ? null : pin.key));
                          } else {
                            setActiveKey(prev => (prev === pin.key ? null : pin.key));
                          }
                        }}
                      >
                        {pin.kind === 'record' ? <RecordTrophyIcon /> : <MilestoneIcon item={pin.item} />}
                      </button>
                    ))}
                  </div>
                )}

                <div className="ms-lifecycle-bar">
                  {timelineMeta.inlineBarLayout.map(({ seg, idx, width }) => {
                    const isSel = selectedIntervalIdx === idx;
                    return (
                      <button
                        key={`${seg.state}:${seg.startDate}`}
                        type="button"
                        className={'ms-lifecycle-seg' + (isSel ? ' is-selected' : '')}
                        style={{ width: `${width}%`, ['--lc-color' as any]: seg.color }}
                        title={`${seg.label}: ${fmtShortDate(seg.startDate)}–${fmtShortDate(seg.endDate)} (${seg.playsInInterval}x)`}
                        aria-pressed={isSel}
                        onClick={() => setSelectedIntervalIdx(prev => (prev === idx ? null : idx))}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="ms-lifecycle-axis t3 num">
                <span>{fmtShortDate(lifecycle.firstPlayDate || today)}</span>
                <span>
                  {lifecycle.current
                    ? `${lifecycle.current.label} · W30 ${vn(lifecycle.current.n)}x`
                    : fmtShortDate(today)}
                </span>
                <span>Nay</span>
              </div>

              {selectedInterval && (
                <div className="ms-lifecycle-detail">
                  <div className="ms-lifecycle-detail-head">
                    <span
                      className="lifecycle-state-pill"
                      style={{ ['--lc-color' as any]: selectedInterval.color }}
                    >
                      <LifecycleStateIcon state={selectedInterval.state} size={11} />
                      {selectedInterval.label}
                    </span>
                    <span className="t3 num">
                      {fmtShortDate(selectedInterval.startDate)}–{fmtShortDate(selectedInterval.endDate)} ({vn(selectedInterval.days)}d · {vn(selectedInterval.playsInInterval)}x)
                    </span>
                    {onOpenDate && (
                      <button
                        type="button"
                        className="ms-lifecycle-open-btn"
                        onClick={() => onOpenDate(selectedInterval.anchorDate)}
                      >
                        Mở phiên ›
                      </button>
                    )}
                  </div>
                  <div className="t3 ms-lifecycle-reason">
                    {selectedInterval.reason} · W30: {vn(selectedInterval.endW30)}x / P30: {vn(selectedInterval.endP30)}x
                  </div>
                </div>
              )}
            </div>

            <div className="ms-period-list">
              {shownUnified.map(entry => {
                if (entry.kind === 'extra') {
                  return renderExtraRow(entry.item);
                }
                if (entry.kind === 'milestone') {
                  const item = entry.item;
                  const isOpen = activeKey === item.key;
                  return (
                    <div key={entry.key} className="ms-standalone-milestone">
                      <button
                        type="button"
                        className="ms-period-ms-btn"
                        aria-expanded={isOpen}
                        onClick={() => setActiveKey(isOpen ? null : item.key)}
                      >
                        <span className="ms-period-ms-icon" data-milestone-kind={item.kind} aria-hidden="true">
                          <MilestoneIcon item={item} />
                        </span>
                        <div className="ms-copy">
                          <strong>{item.title}</strong>
                          <span className="t3 ms-badge">{item.evidenceBadge}</span>
                        </div>
                        <span className="ms-date num t2">{item.dateLabel}</span>
                      </button>
                      {isOpen && <div className="ms-detail t3">{item.detail}</div>}
                    </div>
                  );
                }

                const { seg, segIdx, milestones, extras } = entry;
                const isOpen = selectedIntervalIdx === segIdx;
                const isSinglePlayPastRevival =
                  (seg.state === 'revival' || seg.state === 'comeback') && seg.playsInInterval === 1 && seg.endDate !== today;
                const isPeakLike = seg.state === 'peak' || seg.state === 'golden_age' || seg.state === 'dominance';
                return (
                  <div
                    key={entry.key}
                    className={'ms-period-block' + (isOpen ? ' is-open' : '')}
                    style={{ ['--lc-color' as any]: seg.color }}
                  >
                    <button
                      type="button"
                      className="ms-period-head"
                      aria-expanded={isOpen}
                      onClick={() => setSelectedIntervalIdx(isOpen ? null : segIdx)}
                    >
                      <span className="ms-period-title-wrap">
                        <LifecycleStateIcon state={seg.state} size={13} />
                        <strong className="ms-phase-title">{seg.label}</strong>
                        <span className="t3 num ms-period-stats">
                          {seg.state === 'baseline'
                            ? (seg.playsInInterval > 0 ? `${vn(seg.playsInInterval)}x tích lũy` : 'Trước nhật ký ngày')
                            : isSinglePlayPastRevival
                              ? '1x'
                              : seg.state === 'dominance' && seg.endShareW30
                                ? `${vn(seg.days)} ngày · ${Math.round(seg.endShareW30 * 100)}% W30`
                                : isPeakLike && seg.endW30 > seg.playsInInterval
                                  ? `${vn(seg.days)} ngày · W30 ${vn(seg.endW30)}x`
                                  : `${vn(seg.days)} ngày · ${vn(seg.playsInInterval)}x`}
                        </span>
                      </span>
                      <span className="ms-date num t3">
                        {seg.state === 'baseline'
                          ? `Trước ${fmtShortDate(seg.anchorDate)}`
                          : isSinglePlayPastRevival
                            ? fmtShortDate(seg.anchorDate)
                            : `${fmtShortDate(seg.startDate)}–${seg.endDate === today ? 'Nay' : fmtShortDate(seg.endDate)}`}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="ms-period-reason t3">
                        <span>{seg.reason}</span>
                        {onOpenDate && (
                          <button
                            type="button"
                            className="ms-lifecycle-open-btn"
                            onClick={() => onOpenDate(seg.anchorDate)}
                          >
                            Mở phiên ›
                          </button>
                        )}
                      </div>
                    )}

                    {(extras.length > 0 || milestones.length > 0) && (
                      <div className="ms-period-milestones">
                        {extras.map(ex => {
                          const isRecord = ex.variant === 'record';
                          return (
                            <div key={ex.key} className={'ms-period-ms-item' + (isRecord ? ' is-record-milestone' : '')}>
                              <button type="button" className="ms-period-ms-btn" onClick={ex.onClick}>
                                <span className="ms-period-ms-icon" data-milestone-kind={isRecord ? 'record' : 'era'} aria-hidden="true">
                                  {isRecord ? <RecordTrophyIcon /> : <EraCompassIcon />}
                                </span>
                                <div className="ms-copy">
                                  <strong style={isRecord ? { color: '#f2d88f' } : undefined}>{ex.title}</strong>
                                  <span className="t3 ms-badge">{ex.subtitle}</span>
                                </div>
                                <span className="ms-date num t2">{ex.dateLabel}</span>
                              </button>
                            </div>
                          );
                        })}
                        {milestones.map(item => {
                          const msOpen = activeKey === item.key;
                          return (
                            <div key={item.key} className="ms-period-ms-item">
                              <button
                                type="button"
                                className="ms-period-ms-btn"
                                aria-expanded={msOpen}
                                onClick={() => setActiveKey(msOpen ? null : item.key)}
                              >
                                <span className="ms-period-ms-icon" data-milestone-kind={item.kind} aria-hidden="true">
                                  <MilestoneIcon item={item} />
                                </span>
                                <div className="ms-copy">
                                  <strong>{item.title}</strong>
                                  <span className="t3 ms-badge">{item.evidenceBadge}</span>
                                </div>
                                <span className="ms-date num t2">{item.dateLabel}</span>
                              </button>
                              {msOpen && <div className="ms-detail t3">{item.detail}</div>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          shownExtra.length > 0 || shownDated.length > 0 ? (
            <div className="ms-timeline">
              {shownExtra.map(renderExtraRow)}
              {shownDated.map(renderRow)}
            </div>
          ) : (
            <div className="pad t3">Chưa có cột mốc xác định theo ngày.</div>
          )
        )}

        {effectiveUndated.length > 0 && (
          <div className="ms-undated-wrap">
            <button
              type="button"
              className="ms-undated-head"
              aria-expanded={showUndated}
              onClick={() => setShowUndated(v => !v)}
            >
              <span>Đã đạt, chưa rõ ngày <small className="num">({vn(effectiveUndated.length)})</small></span>
              <span aria-hidden="true">{showUndated ? '⌃' : '⌄'}</span>
            </button>
            {showUndated && (
              <div className="ms-timeline is-undated">{effectiveUndated.map(renderRow)}</div>
            )}
          </div>
        )}
        {footer && <div className="ms-longevity-footer">{footer}</div>}
      </div>

    </section>
  );
}

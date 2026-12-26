import {
  computeEraTransitionAnalysis,
} from './era-analytics';
import type { EraSegment, MusicalErasResult } from './musical-eras';

function normArtist(name: string): string {
  return String(name || '').normalize('NFC').trim();
}

function daysBetweenInclusive(startDate?: string, endDate?: string): number {
  if (!startDate || !endDate) return 0;
  const s = Date.parse(`${startDate}T00:00:00Z`);
  const e = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 0;
  return Math.round((e - s) / 86400000) + 1;
}

function eraPeriodOf(seg: EraSegment): string {
  return seg.defaultLabel.includes(' · ')
    ? seg.defaultLabel.split(' · ').slice(1).join(' · ')
    : `${seg.startDate || seg.startMonth}–${seg.endDate || seg.endMonth}`;
}

function eraDisplayNumber(seg: EraSegment): number {
  return (seg.eraNumber || 0) + 6;
}

function isCoHeadlinerOf(seg: EraSegment, artistKey: string): boolean {
  const lead = seg.topArtists[0];
  const second = seg.topArtists[1];
  if (!lead || !second) return false;
  if (normArtist(second.artist).toLowerCase() !== artistKey) return false;
  if (!(lead.durationSeconds > 0) || !(second.durationSeconds > 0)) return false;
  return Math.abs(lead.durationSeconds - second.durationSeconds) <= 3 * 3600;
}

// ---------------------------------------------------------------------------
// F36 · Era Loyalty — Nghệ sĩ đồng hành
// ---------------------------------------------------------------------------

export type LoyaltyBadge =
  | 'Ever-present'
  | 'Frequent Companion'
  | 'Recurring Headliner'
  | 'One-Era Wonder';

export interface LoyaltyEraRef {
  eraId: string;
  eraNumber: number;
  period: string;
  role: 'headliner' | 'co-headliner' | 'top10';
}

export interface ArtistEraLoyalty {
  artist: string;
  top10Count: number;
  totalFinalizedEras: number;
  presencePct: number;
  headlinerCount: number;
  coHeadlinerCount: number;
  ledCount: number;
  longestStreak: number;
  badges: LoyaltyBadge[];
  eras: LoyaltyEraRef[];
  inOngoingEra: boolean;
  ongoingEraId?: string;
  ongoingEraNumber?: number;
}

export interface EraLoyaltySummary {
  totalFinalizedEras: number;
  missingDataEras: number;
  artists: ArtistEraLoyalty[];
  byArtistKey: Map<string, ArtistEraLoyalty>;
}

export function computeEraLoyalty(result: MusicalErasResult): EraLoyaltySummary {
  const allAutoEras = result.segments.filter(s => s.kind === 'era');
  const ongoingEra = allAutoEras.find(s => s.ongoing);
  const finalized = allAutoEras.filter(s => !s.ongoing);

  const eligible: EraSegment[] = [];
  let missingDataEras = 0;
  for (const seg of finalized) {
    if (seg.topArtists && seg.topArtists.length > 0) {
      eligible.push(seg);
    } else {
      missingDataEras += 1;
    }
  }

  const totalFinalizedEras = eligible.length;
  const artistDisplayName = new Map<string, string>();
  const artistPresences = new Map<string, Array<{ idx: number; seg: EraSegment; role: LoyaltyEraRef['role'] }>>();

  eligible.forEach((seg, idx) => {
    const seenInEra = new Set<string>();
    const top10 = seg.topArtists.slice(0, 10);
    const leadKey = normArtist(top10[0]?.artist || '').toLowerCase();

    for (const a of top10) {
      const display = normArtist(a.artist);
      const key = display.toLowerCase();
      if (!key || seenInEra.has(key)) continue;
      seenInEra.add(key);
      if (!artistDisplayName.has(key)) artistDisplayName.set(key, display);

      const role: LoyaltyEraRef['role'] =
        key === leadKey
          ? 'headliner'
          : isCoHeadlinerOf(seg, key)
            ? 'co-headliner'
            : 'top10';

      let arr = artistPresences.get(key);
      if (!arr) { arr = []; artistPresences.set(key, arr); }
      arr.push({ idx, seg, role });
    }
  });

  const ongoingTop10Keys = new Set<string>(
    (ongoingEra?.topArtists.slice(0, 10) || []).map(a => normArtist(a.artist).toLowerCase()),
  );

  const artists: ArtistEraLoyalty[] = [];
  const byArtistKey = new Map<string, ArtistEraLoyalty>();

  for (const [key, entries] of artistPresences) {
    const artist = artistDisplayName.get(key) || key;
    const top10Count = entries.length;
    const presencePct = totalFinalizedEras > 0
      ? Math.round((top10Count / totalFinalizedEras) * 1000) / 10
      : 0;
    const headlinerCount = entries.filter(e => e.role === 'headliner').length;
    const coHeadlinerCount = entries.filter(e => e.role === 'co-headliner').length;
    const ledCount = headlinerCount + coHeadlinerCount;

    // Longest verified consecutive streak (broken by missing era index OR chainIndex jump)
    let longestStreak = 0;
    let curRun = 0;
    let prevEntry: { idx: number; seg: EraSegment } | null = null;
    for (const e of entries) {
      const continuous =
        prevEntry !== null &&
        e.idx === prevEntry.idx + 1 &&
        (e.seg.chainIndex === undefined ||
          prevEntry.seg.chainIndex === undefined ||
          e.seg.chainIndex === prevEntry.seg.chainIndex);
      curRun = continuous ? curRun + 1 : 1;
      if (curRun > longestStreak) longestStreak = curRun;
      prevEntry = e;
    }

    const badges: LoyaltyBadge[] = [];
    if (totalFinalizedEras >= 5 && presencePct >= 80) {
      badges.push('Ever-present');
    } else if (totalFinalizedEras >= 5 && presencePct >= 50) {
      badges.push('Frequent Companion');
    }
    if (ledCount >= 2) {
      badges.push('Recurring Headliner');
    }

    // One-Era Wonder: led exactly 1 finalized Era, absent from Top 10 for >= 3 consecutive
    // immediately following finalized Eras in the same chain, and never returned in finalized Eras.
    if (ledCount === 1) {
      const ledEntry = entries.find(e => e.role === 'headliner' || e.role === 'co-headliner')!;
      const laterPresence = entries.some(e => e.idx > ledEntry.idx);
      const followingEras = eligible.slice(ledEntry.idx + 1);
      if (!laterPresence && followingEras.length >= 3) {
        const sameChainNext3 = followingEras.slice(0, 3).every(
          fe =>
            fe.chainIndex === undefined ||
            ledEntry.seg.chainIndex === undefined ||
            fe.chainIndex === ledEntry.seg.chainIndex,
        );
        if (sameChainNext3) {
          badges.push('One-Era Wonder');
        }
      }
    }

    const item: ArtistEraLoyalty = {
      artist,
      top10Count,
      totalFinalizedEras,
      presencePct,
      headlinerCount,
      coHeadlinerCount,
      ledCount,
      longestStreak,
      badges,
      eras: entries.map(e => ({
        eraId: e.seg.id,
        eraNumber: eraDisplayNumber(e.seg),
        period: eraPeriodOf(e.seg),
        role: e.role,
      })),
      inOngoingEra: ongoingTop10Keys.has(key),
      ongoingEraId: ongoingTop10Keys.has(key) ? ongoingEra?.id : undefined,
      ongoingEraNumber: ongoingTop10Keys.has(key) && ongoingEra ? eraDisplayNumber(ongoingEra) : undefined,
    };

    artists.push(item);
    byArtistKey.set(key, item);
  }

  artists.sort(
    (a, b) =>
      b.top10Count - a.top10Count ||
      b.ledCount - a.ledCount ||
      b.longestStreak - a.longestStreak ||
      a.artist.localeCompare(b.artist),
  );

  return {
    totalFinalizedEras,
    missingDataEras,
    artists,
    byArtistKey,
  };
}

// ---------------------------------------------------------------------------
// F41 · Era Records — 10 Kỷ lục
// ---------------------------------------------------------------------------

export interface EraRecordWinner {
  eraId: string;
  eraNumber: number;
  artist: string;
  period: string;
  extraLabel?: string;
}

export interface EraRecordItem {
  key:
    | 'longest_era'
    | 'most_intensive'
    | 'most_dominant'
    | 'most_diverse'
    | 'most_loyal'
    | 'longest_streak'
    | 'biggest_comeback'
    | 'closest_rivalry'
    | 'biggest_shift'
    | 'most_repeated_headliner';
  title: string;
  valueLabel: string;
  rawValue: number;
  candidateCount: number;
  note?: string;
  winners: EraRecordWinner[];
}

export interface EraRecordsResult {
  totalFinalizedEras: number;
  records: EraRecordItem[];
  legacyHighlights: Array<{
    eraId: string;
    eraNumber: number;
    artist: string;
    period: string;
    metricLabel: string;
  }>;
}

function fmtDailyDuration(sec: number): string {
  const mins = Math.max(1, Math.round(sec / 60));
  if (mins < 60) return `${mins} phút/ngày`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m/ngày` : `${h}h/ngày`;
}

function pickBest<T extends { rawValue: number }>(
  items: T[],
  mode: 'max' | 'min',
): { rawValue: number; winners: T[] } | null {
  if (!items.length) return null;
  let best = items[0].rawValue;
  for (const it of items) {
    if (mode === 'max' ? it.rawValue > best : it.rawValue < best) best = it.rawValue;
  }
  const winners = items.filter(it => Math.abs(it.rawValue - best) < 1e-9);
  return { rawValue: best, winners };
}

export function computeEraRecords(
  result: MusicalErasResult,
  loyalty?: EraLoyaltySummary,
): EraRecordsResult {
  const finalized = result.segments.filter(s => s.kind === 'era' && !s.ongoing);
  const loyaltyData = loyalty || computeEraLoyalty(result);
  const records: EraRecordItem[] = [];

  const toWinner = (seg: EraSegment, extraLabel?: string): EraRecordWinner => ({
    eraId: seg.id,
    eraNumber: eraDisplayNumber(seg),
    artist: seg.topArtists[0]?.artist || seg.defaultLabel,
    period: eraPeriodOf(seg),
    extraLabel,
  });

  // 1) Longest Era (inclusive calendar days)
  const longestCands = finalized
    .map(seg => ({ seg, rawValue: daysBetweenInclusive(seg.startDate, seg.endDate) }))
    .filter(c => c.rawValue > 0);
  const longestBest = pickBest(longestCands, 'max');
  if (longestBest) {
    records.push({
      key: 'longest_era',
      title: 'Kỷ nguyên dài nhất',
      valueLabel: `${longestBest.rawValue} ngày`,
      rawValue: longestBest.rawValue,
      candidateCount: longestCands.length,
      note: longestCands.length === 1 ? '1 Era đủ dữ liệu' : undefined,
      winners: longestBest.winners.map(w => toWinner(w.seg)),
    });
  }

  // 2) Most Intensive (totalDurationSeconds / activeDays)
  const intensiveCands = finalized
    .filter(seg => seg.totalDurationSeconds > 0 && seg.activeDays > 0)
    .map(seg => ({ seg, rawValue: seg.totalDurationSeconds / seg.activeDays }));
  const intensiveBest = pickBest(intensiveCands, 'max');
  if (intensiveBest) {
    records.push({
      key: 'most_intensive',
      title: 'Nghe dày nhất',
      valueLabel: fmtDailyDuration(intensiveBest.rawValue),
      rawValue: intensiveBest.rawValue,
      candidateCount: intensiveCands.length,
      note: intensiveCands.length === 1 ? '1 Era đủ dữ liệu' : undefined,
      winners: intensiveBest.winners.map(w => toWinner(w.seg)),
    });
  }

  // 3) Most Dominant (Top 1 duration share across whole Era — never adding Top 2)
  const domCands = finalized
    .map(seg => {
      const top1 = seg.topArtists[0];
      if (!top1) return null;
      // Prefer exact full-week duration share if rawWeeks available
      if (seg.rawWeeks && seg.rawWeeks.length > 0) {
        let totalDur = 0;
        let top1Dur = 0;
        const leadKey = normArtist(top1.artist).toLowerCase();
        for (const w of seg.rawWeeks) {
          for (const a of w.artists) {
            const d = a.durationSeconds || 0;
            totalDur += d;
            if (normArtist(a.artist).toLowerCase() === leadKey) top1Dur += d;
          }
        }
        if (totalDur > 0) return { seg, rawValue: (top1Dur / totalDur) * 100 };
      }
      return top1.sharePct > 0 ? { seg, rawValue: top1.sharePct } : null;
    })
    .filter((c): c is { seg: EraSegment; rawValue: number } => c !== null);
  const domBest = pickBest(domCands, 'max');
  if (domBest) {
    records.push({
      key: 'most_dominant',
      title: 'Thống trị nhất',
      valueLabel: `${(Math.round(domBest.rawValue * 10) / 10).toFixed(1)}%`,
      rawValue: domBest.rawValue,
      candidateCount: domCands.length,
      note: domCands.length === 1 ? '1 Era đủ dữ liệu' : undefined,
      winners: domBest.winners.map(w => toWinner(w.seg)),
    });
  }

  // 4) Most Diverse: 100 * (1 - sum(p_i^2)) using full artist duration distribution
  const divCands = finalized
    .map(seg => {
      if (!seg.rawWeeks || !seg.rawWeeks.length) return null;
      const byArt = new Map<string, number>();
      let totalDur = 0;
      for (const w of seg.rawWeeks) {
        for (const a of w.artists) {
          const k = normArtist(a.artist).toLowerCase();
          const d = a.durationSeconds || 0;
          if (!k || !(d > 0)) continue;
          byArt.set(k, (byArt.get(k) || 0) + d);
          totalDur += d;
        }
      }
      if (!(totalDur > 0) || byArt.size < 2) return null;
      let sumSq = 0;
      for (const v of byArt.values()) {
        const p = v / totalDur;
        sumSq += p * p;
      }
      return { seg, rawValue: 100 * (1 - sumSq) };
    })
    .filter((c): c is { seg: EraSegment; rawValue: number } => c !== null);
  const divBest = pickBest(divCands, 'max');
  if (divBest) {
    records.push({
      key: 'most_diverse',
      title: 'Đa dạng nhất',
      valueLabel: `${Math.round(divBest.rawValue * 10) / 10} điểm`,
      rawValue: divBest.rawValue,
      candidateCount: divCands.length,
      note: divCands.length === 1 ? '1 Era đủ dữ liệu' : undefined,
      winners: divBest.winners.map(w => toWinner(w.seg)),
    });
  }

  // 5) Most Loyal: activeDays / calendarDays
  const loyalCands = finalized
    .map(seg => {
      const cal = daysBetweenInclusive(seg.startDate, seg.endDate);
      if (!(cal > 0) || !(seg.activeDays > 0)) return null;
      return { seg, rawValue: Math.min(100, (seg.activeDays / cal) * 100) };
    })
    .filter((c): c is { seg: EraSegment; rawValue: number } => c !== null);
  const loyalBest = pickBest(loyalCands, 'max');
  if (loyalBest) {
    records.push({
      key: 'most_loyal',
      title: 'Đều đặn nhất',
      valueLabel: `${Math.round(loyalBest.rawValue)}% ngày nghe`,
      rawValue: loyalBest.rawValue,
      candidateCount: loyalCands.length,
      note: loyalCands.length === 1 ? '1 Era đủ dữ liệu' : undefined,
      winners: loyalBest.winners.map(w => toWinner(w.seg)),
    });
  }

  // 6) Longest Streak
  const streakCands = finalized
    .filter(seg => (seg.dna?.longestStreakDays || 0) >= 2)
    .map(seg => ({ seg, rawValue: seg.dna!.longestStreakDays }));
  const streakBest = pickBest(streakCands, 'max');
  if (streakBest) {
    records.push({
      key: 'longest_streak',
      title: 'Chuỗi ngày dài nhất',
      valueLabel: `${streakBest.rawValue} ngày liên tiếp`,
      rawValue: streakBest.rawValue,
      candidateCount: streakCands.length,
      note: streakCands.length === 1 ? '1 Era đủ dữ liệu' : undefined,
      winners: streakBest.winners.map(w => toWinner(w.seg)),
    });
  }

  // 7) Biggest Comeback (max intervening finalized Eras between two Eras led/co-led by same artist)
  const comebackCands: Array<{ seg: EraSegment; artist: string; rawValue: number; fromNum: number }> = [];
  const lastLedIdxByArtist = new Map<string, { idx: number; seg: EraSegment; display: string }>();
  finalized.forEach((seg, idx) => {
    const leaders: string[] = [];
    if (seg.topArtists[0]?.artist) leaders.push(normArtist(seg.topArtists[0].artist));
    if (seg.topArtists[1]?.artist && isCoHeadlinerOf(seg, normArtist(seg.topArtists[1].artist).toLowerCase())) {
      leaders.push(normArtist(seg.topArtists[1].artist));
    }
    for (const display of leaders) {
      const key = display.toLowerCase();
      const prev = lastLedIdxByArtist.get(key);
      if (prev) {
        const gapEras = idx - prev.idx - 1;
        const continuous = finalized
          .slice(prev.idx, idx + 1)
          .every(s => s.chainIndex === undefined || prev.seg.chainIndex === undefined || s.chainIndex === prev.seg.chainIndex);
        if (gapEras >= 1 && continuous) {
          comebackCands.push({
            seg,
            artist: display,
            rawValue: gapEras,
            fromNum: eraDisplayNumber(prev.seg),
          });
        }
      }
      lastLedIdxByArtist.set(key, { idx, seg, display });
    }
  });
  const comebackBest = pickBest(comebackCands, 'max');
  if (comebackBest) {
    records.push({
      key: 'biggest_comeback',
      title: 'Tái xuất xa nhất',
      valueLabel: `Cách ${comebackBest.rawValue} Era`,
      rawValue: comebackBest.rawValue,
      candidateCount: comebackCands.length,
      note: comebackCands.length === 1 ? '1 ứng viên đủ điều kiện' : undefined,
      winners: comebackBest.winners.map(w => ({
        eraId: w.seg.id,
        eraNumber: eraDisplayNumber(w.seg),
        artist: w.artist,
        period: `#${w.fromNum} → #${eraDisplayNumber(w.seg)}`,
      })),
    });
  }

  // 8) Closest Rivalry (smallest Top1 - Top2 share gap where Top2 >= 20%)
  const rivalryCands = finalized
    .map(seg => {
      if (seg.topArtists.length < 2) return null;
      const t1 = seg.topArtists[0];
      const t2 = seg.topArtists[1];
      if (t2.sharePct < 20) return null;
      return {
        seg,
        rawValue: Math.max(0, t1.sharePct - t2.sharePct),
        pairLabel: `${t1.artist} (${t1.sharePct}%) vs ${t2.artist} (${t2.sharePct}%)`,
      };
    })
    .filter((c): c is { seg: EraSegment; rawValue: number; pairLabel: string } => c !== null);
  const rivalryBest = pickBest(rivalryCands, 'min');
  if (rivalryBest) {
    records.push({
      key: 'closest_rivalry',
      title: 'Cạnh tranh sát nhất',
      valueLabel: `Chênh ${(Math.round(rivalryBest.rawValue * 10) / 10).toFixed(1)}đ%`,
      rawValue: rivalryBest.rawValue,
      candidateCount: rivalryCands.length,
      note: rivalryCands.length === 1 ? '1 Era đủ điều kiện' : undefined,
      winners: rivalryBest.winners.map(w => toWinner(w.seg, w.pairLabel)),
    });
  }

  // 9) Biggest Shift (largest F37 descriptive TVD across same-chain finalized pairs with 3w each side & duration metric)
  const shiftCands: Array<{ prev: EraSegment; next: EraSegment; rawValue: number }> = [];
  for (let i = 1; i < finalized.length; i++) {
    const prev = finalized[i - 1];
    const next = finalized[i];
    const tr = computeEraTransitionAnalysis(prev, next, result.segments);
    if (tr.available && tr.windowWeeks === 3 && tr.metric === 'duration') {
      shiftCands.push({ prev, next, rawValue: tr.tvd });
    }
  }
  const shiftBest = pickBest(shiftCands, 'max');
  if (shiftBest) {
    records.push({
      key: 'biggest_shift',
      title: 'Chuyển giao mạnh nhất',
      valueLabel: `TVD ${shiftBest.rawValue.toFixed(2)}`,
      rawValue: shiftBest.rawValue,
      candidateCount: shiftCands.length,
      note: shiftCands.length === 1 ? '1 cặp đủ 3 tuần mỗi phía' : undefined,
      winners: shiftBest.winners.map(w => ({
        eraId: w.next.id,
        eraNumber: eraDisplayNumber(w.next),
        artist: `${w.prev.topArtists[0]?.artist || ''} → ${w.next.topArtists[0]?.artist || ''}`,
        period: `#${eraDisplayNumber(w.prev)} → #${eraDisplayNumber(w.next)}`,
      })),
    });
  }

  // 10) Most Repeated Headliner (distinct finalized Eras led/co-led >= 2)
  const repCands = loyaltyData.artists
    .filter(a => a.ledCount >= 2)
    .map(a => ({ item: a, rawValue: a.ledCount }));
  const repBest = pickBest(repCands, 'max');
  if (repBest) {
    records.push({
      key: 'most_repeated_headliner',
      title: 'Dẫn dắt nhiều lần nhất',
      valueLabel: `${repBest.rawValue} kỷ nguyên`,
      rawValue: repBest.rawValue,
      candidateCount: repCands.length,
      note: repCands.length === 1 ? '1 nghệ sĩ đạt ≥ 2 Era' : undefined,
      winners: repBest.winners.map(w => {
        const ledEras = w.item.eras.filter(e => e.role === 'headliner' || e.role === 'co-headliner');
        const latest = ledEras[ledEras.length - 1];
        return {
          eraId: latest?.eraId || '',
          eraNumber: latest?.eraNumber || 0,
          artist: w.item.artist,
          period: ledEras.map(e => `#${e.eraNumber}`).join(', '),
        };
      }),
    });
  }

  // Separate verified Legacy highlights (never mixed into automatic records)
  const legacyHighlights = [
    {
      eraId: 'era-legacy-postrock-2022-2024',
      eraNumber: 5,
      artist: 'No Clear Mind & I Am No Hero',
      period: '2020–03/24',
      metricLabel: '2.110x · ~7d 23h (tái dựng trước 04/24)',
    },
    {
      eraId: 'era-legacy-mono-2021-2024',
      eraNumber: 4,
      artist: 'MONO',
      period: '2020–03/24',
      metricLabel: '1.358x · ~7d 23h (tái dựng trước 04/24)',
    },
    {
      eraId: 'era-tyr-2024',
      eraNumber: 6,
      artist: 'Týr',
      period: '03/24–13/5/24',
      metricLabel: '631x · ~2d 14h (tái dựng T3 + log T4–T5/24)',
    },
  ];

  return {
    totalFinalizedEras: finalized.length,
    records,
    legacyHighlights,
  };
}

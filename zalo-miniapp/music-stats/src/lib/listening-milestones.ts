export type MilestoneEntityKind = 'song' | 'artist' | 'album';
export type MilestoneKind = 'first_play' | 'play_count' | 'duration_hours' | 'rank' | 'peak_day' | 'longest_streak';

export interface DailyPlayPoint {
  date: string; // YYYY-MM-DD (VN date)
  plays: number; // canonical plays (unweighted, includes Sleep/Read)
  durationSec?: number; // verified track duration_s * plays
}

export interface RankSnapshotPoint {
  period: string; // e.g. "T12/24" or "YYYY-MM-DD"
  date?: string; // optional YYYY-MM-DD
  rank: number;
  boardSize?: number;
}

export interface MilestoneInput {
  entityKind: MilestoneEntityKind;
  entityKey: string;
  cutoffDate?: string; // e.g. "2024-12-02" (start of dated history)
  baselinePlays?: number;
  baselineDurationSec?: number;
  dailyPlays: DailyPlayPoint[];
  rankSnapshots?: RankSnapshotPoint[];
}

export interface MilestoneItem {
  key: string;
  kind: MilestoneKind;
  threshold: number;
  title: string;
  date: string | null; // YYYY-MM-DD or YYYY-MM sort key
  dateLabel: string;
  evidenceBadge: 'Đã xác minh' | 'Trong lịch sử đã ghi nhận' | 'Chưa rõ ngày';
  detail: string;
}

export interface MilestonesResult {
  algorithmVersion: 'milestones-v1';
  dated: MilestoneItem[];
  undated: MilestoneItem[];
}

const BASE_PLAY_THRESHOLDS = [10, 50, 100, 500, 1000];
const HOUR_THRESHOLDS = [10, 50, 100, 500, 1000];
const RANK_THRESHOLDS = [100, 10, 1];

function playThresholdsUpTo(maxPlays: number): number[] {
  const out = [...BASE_PLAY_THRESHOLDS];
  for (let t = 2000; t <= maxPlays; t += 1000) out.push(t);
  return out.filter(t => t <= maxPlays);
}

export function formatVnDate(ymd: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;
  }
  return ymd;
}

function formatCompactStreakRange(startYmd: string, endYmd: string): string {
  const sD = Number(startYmd.slice(8, 10));
  const sM = Number(startYmd.slice(5, 7));
  const sY = startYmd.slice(2, 4);
  const eD = Number(endYmd.slice(8, 10));
  const eM = Number(endYmd.slice(5, 7));
  const eY = endYmd.slice(2, 4);
  return sY === eY ? `${sD}/${sM}–${eD}/${eM}/${eY}` : `${sD}/${sM}/${sY}–${eD}/${eM}/${eY}`;
}

function periodToSortDate(period: string, explicitDate?: string): string {
  if (explicitDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDate)) return explicitDate;
  const m = /^T(\d{1,2})\/(\d{2})$/.exec(period.trim());
  if (m) {
    const mm = m[1].padStart(2, '0');
    const yy = `20${m[2]}`;
    return `${yy}-${mm}-28`;
  }
  if (/^\d{4}-\d{2}$/.test(period)) return `${period}-28`;
  return period;
}

/**
 * Pure deterministic evaluator for F27 Listening Milestones.
 * - Never assigns baseline cutoff date to milestones already exceeded by baselinePlays.
 * - Walks daily canonical plays ascending so crossing dates are exact and automatically
 *   shift or disappear if source history is adjusted.
 * - Respects boardSize so Top 100 is never inferred on smaller boards.
 */
export function computeListeningMilestones(input: MilestoneInput): MilestonesResult {
  const cutoffDate = input.cutoffDate || '2024-12-02';
  const baselinePlays = Math.max(0, Math.round(Number(input.baselinePlays) || 0));
  const baselineDurationSec = Math.max(0, Number(input.baselineDurationSec) || 0);

  // Merge duplicate dates defensively & sort ascending
  const byDate = new Map<string, { date: string; plays: number; durationSec: number }>();
  for (const row of input.dailyPlays || []) {
    if (!row?.date || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    const p = Math.max(0, Math.round(Number(row.plays) || 0));
    const d = Math.max(0, Number(row.durationSec) || 0);
    if (p <= 0 && d <= 0) continue;
    const cur = byDate.get(row.date) || { date: row.date, plays: 0, durationSec: 0 };
    cur.plays += p;
    cur.durationSec += d;
    byDate.set(row.date, cur);
  }
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));

  const dated: MilestoneItem[] = [];
  const undated: MilestoneItem[] = [];
  const prefix = `${input.entityKind}:${input.entityKey}`;

  // 1. Lượt đầu (First recorded play)
  if (days.length > 0) {
    const first = days[0];
    dated.push({
      key: `${prefix}:first_play:1`,
      kind: 'first_play',
      threshold: 1,
      title: 'Lần đầu ghi nhận',
      date: first.date,
      dateLabel: formatVnDate(first.date),
      evidenceBadge: baselinePlays > 0 ? 'Trong lịch sử đã ghi nhận' : 'Đã xác minh',
      detail: baselinePlays > 0
        ? `Ngày sớm nhất có dữ liệu theo ngày (${formatVnDate(first.date)}). Trước ${formatVnDate(cutoffDate)} đã có ${baselinePlays} lượt tổng hợp.`
        : `Lượt nghe canonical đầu tiên được ghi nhận vào ${formatVnDate(first.date)}.`,
    });
  }

  // 2. Tổng lượt (Play count thresholds)
  const totalDatedPlays = days.reduce((s, d) => s + d.plays, 0);
  const totalPlays = baselinePlays + totalDatedPlays;
  const playThresholds = playThresholdsUpTo(totalPlays);

  for (const T of playThresholds) {
    if (baselinePlays >= T) {
      undated.push({
        key: `${prefix}:play_count:${T}`,
        kind: 'play_count',
        threshold: T,
        title: `Lượt nghe thứ ${T.toLocaleString('vi-VN')}`,
        date: null,
        dateLabel: `Đã đạt trước ${formatVnDate(cutoffDate)}`,
        evidenceBadge: 'Chưa rõ ngày',
        detail: `Số dư baseline trước ${formatVnDate(cutoffDate)} là ${baselinePlays.toLocaleString('vi-VN')} lượt (≥ ${T.toLocaleString('vi-VN')}), không có ngày chi tiết từng lượt.`,
      });
    }
  }

  let runningPlays = baselinePlays;
  const pendingPlayThresholds = playThresholds.filter(t => t > baselinePlays);
  let pIdx = 0;
  for (const day of days) {
    const prev = runningPlays;
    runningPlays += day.plays;
    while (pIdx < pendingPlayThresholds.length && prev < pendingPlayThresholds[pIdx] && runningPlays >= pendingPlayThresholds[pIdx]) {
      const T = pendingPlayThresholds[pIdx];
      dated.push({
        key: `${prefix}:play_count:${T}`,
        kind: 'play_count',
        threshold: T,
        title: `Lượt nghe thứ ${T.toLocaleString('vi-VN')}`,
        date: day.date,
        dateLabel: formatVnDate(day.date),
        evidenceBadge: 'Đã xác minh',
        detail: `Tổng canonical tăng từ ${prev.toLocaleString('vi-VN')} lên ${runningPlays.toLocaleString('vi-VN')} lượt vào ${formatVnDate(day.date)}${baselinePlays > 0 ? ` (gồm baseline ${baselinePlays.toLocaleString('vi-VN')})` : ''}.`,
      });
      pIdx++;
    }
  }

  // 3. Thời lượng (Duration hours thresholds — only when durationSec > 0)
  const totalDatedDur = days.reduce((s, d) => s + d.durationSec, 0);
  const totalDurSec = baselineDurationSec + totalDatedDur;
  if (totalDurSec > 0) {
    const totalHours = totalDurSec / 3600;
    const hitHours = HOUR_THRESHOLDS.filter(h => h <= totalHours);
    for (const H of hitHours) {
      if (baselineDurationSec >= H * 3600) {
        undated.push({
          key: `${prefix}:duration_hours:${H}`,
          kind: 'duration_hours',
          threshold: H,
          title: `Đạt ${H.toLocaleString('vi-VN')} giờ nghe`,
          date: null,
          dateLabel: `Đã đạt trước ${formatVnDate(cutoffDate)}`,
          evidenceBadge: 'Chưa rõ ngày',
          detail: `Thời lượng quy đổi từ baseline (độ dài track × lượt canonical) đã đạt ≥ ${H}h trước ${formatVnDate(cutoffDate)}.`,
        });
      }
    }
    let runningDur = baselineDurationSec;
    const pendingHours = hitHours.filter(h => baselineDurationSec < h * 3600);
    let hIdx = 0;
    for (const day of days) {
      const prev = runningDur;
      runningDur += day.durationSec;
      while (hIdx < pendingHours.length && prev < pendingHours[hIdx] * 3600 && runningDur >= pendingHours[hIdx] * 3600) {
        const H = pendingHours[hIdx];
        dated.push({
          key: `${prefix}:duration_hours:${H}`,
          kind: 'duration_hours',
          threshold: H,
          title: `Đạt ${H.toLocaleString('vi-VN')} giờ nghe`,
          date: day.date,
          dateLabel: formatVnDate(day.date),
          evidenceBadge: 'Đã xác minh',
          detail: `Thời lượng tích lũy (độ dài track × lượt canonical) vượt mốc ${H} giờ vào ${formatVnDate(day.date)}.`,
        });
        hIdx++;
      }
    }
  }

  // 4. Thứ hạng (Rank snapshots)
  const snaps = [...(input.rankSnapshots || [])]
    .filter(s => Number.isFinite(s.rank) && s.rank >= 1)
    .map(s => ({ ...s, sortDate: periodToSortDate(s.period, s.date) }))
    .sort((a, b) => a.sortDate.localeCompare(b.sortDate));

  for (const T of RANK_THRESHOLDS) {
    const eligible = snaps.filter(s => s.boardSize === undefined || s.boardSize >= T);
    const firstHit = eligible.find(s => s.rank <= T);
    if (!firstHit) continue;
    const label = T === 1 ? 'Lần đầu ghi nhận ở #1' : `Lần đầu ghi nhận trong Top ${T}`;
    dated.push({
      key: `${prefix}:rank:${T}`,
      kind: 'rank',
      threshold: T,
      title: label,
      date: firstHit.sortDate,
      dateLabel: firstHit.date ? formatVnDate(firstHit.date) : firstHit.period,
      evidenceBadge: 'Trong lịch sử đã ghi nhận',
      detail: `Snapshot ${firstHit.period} ghi nhận hạng #${firstHit.rank} All Time (mốc ${T === 1 ? '#1' : `Top ${T}`}).`,
    });
  }

  // 5. Ngày nghe nhiều nhất (Peak single VN day — ties keep earliest date + tie count)
  if (days.length > 0) {
    let peak = days[0];
    let tieCount = 1;
    for (let i = 1; i < days.length; i++) {
      if (days[i].plays > peak.plays) {
        peak = days[i];
        tieCount = 1;
      } else if (days[i].plays === peak.plays) {
        tieCount++;
      }
    }
    if (peak.plays >= 2) {
      dated.push({
        key: `${prefix}:peak_day:${peak.plays}`,
        kind: 'peak_day',
        threshold: peak.plays,
        title: `Ngày nghe nhiều nhất (${peak.plays}x)`,
        date: peak.date,
        dateLabel: formatVnDate(peak.date),
        evidenceBadge: 'Đã xác minh',
        detail: tieCount > 1
          ? `Đạt ${peak.plays} lượt canonical trong ngày ${formatVnDate(peak.date)} (đồng hạng với ${tieCount - 1} ngày khác; hiển thị ngày sớm nhất).`
          : `Đạt ${peak.plays} lượt canonical trong ngày ${formatVnDate(peak.date)}.`,
      });
    }
  }

  // 6. Chuỗi ngày liên tiếp dài nhất (Longest consecutive VN-day streak >= 2 days)
  const playDays = days.filter(d => d.plays > 0);
  if (playDays.length >= 2) {
    let curStart = playDays[0].date;
    let curEnd = playDays[0].date;
    let curLen = 1;
    let curPlays = playDays[0].plays;
    let curPrevMs = Date.parse(`${playDays[0].date}T00:00:00Z`);

    let bestStart = curStart;
    let bestEnd = curEnd;
    let bestLen = curLen;
    let bestPlays = curPlays;
    let tieCount = 1;

    const commit = () => {
      if (curLen > bestLen) {
        bestStart = curStart;
        bestEnd = curEnd;
        bestLen = curLen;
        bestPlays = curPlays;
        tieCount = 1;
      } else if (curLen === bestLen && curStart !== bestStart) {
        tieCount++;
      }
    };

    for (let i = 1; i < playDays.length; i++) {
      const ms = Date.parse(`${playDays[i].date}T00:00:00Z`);
      if (ms - curPrevMs === 86400000) {
        curEnd = playDays[i].date;
        curLen++;
        curPlays += playDays[i].plays;
      } else {
        commit();
        curStart = playDays[i].date;
        curEnd = playDays[i].date;
        curLen = 1;
        curPlays = playDays[i].plays;
      }
      curPrevMs = ms;
    }
    commit();

    if (bestLen >= 2) {
      dated.push({
        key: `${prefix}:longest_streak:${bestLen}`,
        kind: 'longest_streak',
        threshold: bestLen,
        title: `Chuỗi dài nhất (${bestLen} ngày)`,
        date: bestEnd,
        dateLabel: formatCompactStreakRange(bestStart, bestEnd),
        evidenceBadge: 'Đã xác minh',
        detail: tieCount > 1
          ? `Nghe liên tiếp ${bestLen} ngày từ ${formatVnDate(bestStart)} đến ${formatVnDate(bestEnd)} (${bestPlays.toLocaleString('vi-VN')} lượt canonical; đồng hạng với ${tieCount - 1} chuỗi khác, hiển thị chuỗi sớm nhất).`
          : `Nghe liên tiếp ${bestLen} ngày từ ${formatVnDate(bestStart)} đến ${formatVnDate(bestEnd)} (${bestPlays.toLocaleString('vi-VN')} lượt canonical).`,
      });
    }
  }

  dated.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.threshold - a.threshold);
  undated.sort((a, b) => b.threshold - a.threshold);

  return {
    algorithmVersion: 'milestones-v1',
    dated,
    undated,
  };
}

import type { Env } from "./index";

export type LongevityLabelId = "Rediscovered" | "Evergreen" | "Obsession" | "Seasonal" | "Faded";

export interface LongevityIconEntry {
  id: LongevityLabelId;
  icon: string;
  displayName: string;
  provisional?: boolean;
}

const MS_PER_DAY = 86_400_000;

function ymdToEpochDay(ymd: string): number {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  const d = Number(ymd.slice(8, 10));
  return Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

function epochDayToYmd(epochDay: number): string {
  const d = new Date(epochDay * MS_PER_DAY);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function shiftYm(ym: string, deltaMonths: number): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  const d = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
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

function findBestSliding90(
  sortedDays: ReadonlyArray<{ epochDay: number; plays: number }>,
  rangeStart: number,
  rangeEndExcl: number,
): { maxPlays: number; startDay: number; endDayInclusive: number } | null {
  if (rangeEndExcl - rangeStart < 90) return null;
  const inRange = sortedDays.filter(d => d.epochDay >= rangeStart && d.epochDay < rangeEndExcl && d.plays > 0);
  if (inRange.length === 0) return { maxPlays: 0, startDay: rangeEndExcl - 90, endDayInclusive: rangeEndExcl - 1 };

  let left = 0;
  let sum = 0;
  let best = 0;
  let bestStart = inRange[0].epochDay;
  let bestEnd = inRange[0].epochDay;
  for (let right = 0; right < inRange.length; right++) {
    sum += inRange[right].plays;
    while (inRange[right].epochDay - inRange[left].epochDay >= 90) {
      sum -= inRange[left].plays;
      left++;
    }
    if (sum > best || (sum === best && inRange[right].epochDay >= bestEnd)) {
      best = sum;
      bestStart = inRange[left].epochDay;
      bestEnd = inRange[right].epochDay;
    }
  }
  return { maxPlays: best, startDay: bestStart, endDayInclusive: bestEnd };
}

function evaluateTrackLabels(
  sortedDays: ReadonlyArray<{ epochDay: number; plays: number; ym: string }>,
  currentMonth: string,
  covered: Set<string>,
  addedAt: string | null,
  baselinePlays: number,
): LongevityIconEntry[] {
  const lastCompleted = shiftYm(currentMonth, -1);
  const currentMonthStartDay = ymdToEpochDay(`${currentMonth}-01`);

  const playsByMonth = new Map<string, number>();
  for (const d of sortedDays) {
    playsByMonth.set(d.ym, (playsByMonth.get(d.ym) || 0) + d.plays);
  }

  const activeMonthsList = [...playsByMonth.entries()]
    .filter(([, p]) => p > 0)
    .map(([m]) => m)
    .sort();
  const firstDatedMonth = activeMonthsList[0];
  if (!firstDatedMonth || firstDatedMonth > lastCompleted) return [];

  const lookback24 = shiftYm(lastCompleted, -23);
  const eval24StartYm = lookback24 > firstDatedMonth ? lookback24 : firstDatedMonth;
  const eval24Months = listMonthsInclusive(eval24StartYm, lastCompleted);
  const fullMonths = listMonthsInclusive(firstDatedMonth, lastCompleted);

  let e24Active = 0;
  let e24Zero = 0;
  for (const m of eval24Months) {
    if ((playsByMonth.get(m) || 0) > 0) e24Active++;
    else if (covered.has(m)) e24Zero++;
  }
  const e24Known = e24Active + e24Zero;
  const e24Cov = eval24Months.length > 0 ? e24Known / eval24Months.length : 0;

  const matchedOfficial: LongevityIconEntry[] = [];
  const matchedProvisional: LongevityIconEntry[] = [];

  // 1) Rediscovered (↺)
  {
    const recent2 = fullMonths.slice(-2);
    const recentStart = Math.max(0, fullMonths.length - 2);
    const firstActiveOffset = recent2.findIndex(m => (playsByMonth.get(m) || 0) > 0);
    if (firstActiveOffset >= 0) {
      const comebackIdx = recentStart + firstActiveOffset;
      let ptr = comebackIdx - 1;
      let zeroGap = 0;
      while (ptr >= 0 && (playsByMonth.get(fullMonths[ptr]) || 0) === 0 && covered.has(fullMonths[ptr])) {
        zeroGap++;
        ptr--;
      }
      const hadPlayBefore = ptr >= 0 && fullMonths.slice(0, ptr + 1).some(m => (playsByMonth.get(m) || 0) > 0);
      if (zeroGap >= 6 && hadPlayBefore) {
        matchedOfficial.push({ id: "Rediscovered", icon: "↺", displayName: "Rediscovered" });
      }
    }
  }

  // 2) Evergreen (∞)
  if (
    e24Known >= 12 &&
    e24Cov >= 0.8 &&
    e24Active / e24Known >= 0.75 &&
    eval24Months.slice(-3).some(m => (playsByMonth.get(m) || 0) > 0)
  ) {
    matchedOfficial.push({ id: "Evergreen", icon: "∞", displayName: "Evergreen" });
  }

  // 3) Obsession (✦ / ✧)
  {
    const obsStartDay = ymdToEpochDay(`${eval24StartYm}-01`);
    let totalInRange = 0;
    for (const d of sortedDays) {
      if (d.epochDay >= obsStartDay && d.epochDay < currentMonthStartDay) totalInRange += d.plays;
    }
    if (totalInRange >= 20) {
      const best90 = findBestSliding90(sortedDays, obsStartDay, currentMonthStartDay);
      if (best90 && best90.maxPlays / totalInRange >= 0.7) {
        if (e24Known >= 12 && e24Cov >= 0.8) {
          matchedOfficial.push({ id: "Obsession", icon: "✦", displayName: "Obsession" });
        } else if (addedAt && /^\d{4}-\d{2}-\d{2}/.test(addedAt) && baselinePlays <= 0) {
          const addedYmd = addedAt.slice(0, 10);
          const addedDay = ymdToEpochDay(addedYmd);
          const monthsSinceAdded = listMonthsInclusive(addedYmd.slice(0, 7), lastCompleted).length;
          const daysObserved = currentMonthStartDay - addedDay;
          const hasPlayBeforeAdded = sortedDays.some(d => d.epochDay < addedDay);
          if (!hasPlayBeforeAdded && monthsSinceAdded < 12 && daysObserved >= 90 && e24Cov >= 0.8) {
            matchedProvisional.push({ id: "Obsession", icon: "✧", displayName: "Obsession · Tạm thời", provisional: true });
          }
        }
      }
    }
  }

  // 4) Seasonal (❖)
  if (covered.size >= 24) {
    const lastY = Number(lastCompleted.slice(0, 4));
    const lastM = Number(lastCompleted.slice(5, 7));
    let seasonalHit = false;
    for (let startMonth = 1; startMonth <= 12; startMonth++) {
      const endMonth = ((startMonth + 1) % 12) + 1;
      const endYear2 = endMonth <= lastM ? lastY : lastY - 1;
      const endYm2 = `${endYear2}-${String(endMonth).padStart(2, "0")}`;
      const endYm1 = shiftYm(endYm2, -12);
      const y2 = listMonthsInclusive(shiftYm(endYm2, -11), endYm2);
      const y1 = listMonthsInclusive(shiftYm(endYm1, -11), endYm1);
      if (y2.length !== 12 || y1.length !== 12 || !y2.every(m => covered.has(m)) || !y1.every(m => covered.has(m))) {
        continue;
      }
      const y1Plays = y1.reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      const y2Plays = y2.reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      if (y1Plays < 10 || y2Plays < 10) continue;
      const s1Plays = y1.slice(-3).reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      const s2Plays = y2.slice(-3).reduce((s, m) => s + (playsByMonth.get(m) || 0), 0);
      if (s1Plays / y1Plays >= 0.6 && s2Plays / y2Plays >= 0.6) {
        seasonalHit = true;
        break;
      }
    }
    if (seasonalHit) {
      matchedOfficial.push({ id: "Seasonal", icon: "❖", displayName: "Seasonal" });
    }
  }

  // 5) Faded (↘)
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
          let r1 = 0;
          let r2 = 0;
          for (const d of sortedDays) {
            if (d.epochDay >= r1Start && d.epochDay < r2Start) r1 += d.plays;
            else if (d.epochDay >= r2Start && d.epochDay < currentMonthStartDay) r2 += d.plays;
          }
          if (r1 <= 0.2 * peak.maxPlays && r2 <= 0.2 * peak.maxPlays) {
            matchedOfficial.push({ id: "Faded", icon: "↘", displayName: "Faded" });
          }
        }
      }
    }
  }

  return [...matchedOfficial, ...matchedProvisional];
}

/**
 * Computes a compact per-track F19 v2 longevity icon index in one D1 batch.
 * Only tracks with >= 1 matched label are included in `byTrackId`.
 */
export async function listeningLongevityIndex(env: Env, asOf: string) {
  const currentMonth = asOf.slice(0, 7);
  const lastCompleted = shiftYm(currentMonth, -1);
  const covered = new Set(listMonthsInclusive("2024-12", lastCompleted));

  const [dayRes, trackRes] = await env.DB.batch<any>([
    env.DB.prepare(`
      SELECT track_id AS trackId, play_date AS day, COUNT(*) AS plays
      FROM plays
      WHERE track_id IS NOT NULL AND play_date IS NOT NULL AND play_date <> '' AND play_date <= ?1
      GROUP BY track_id, play_date
      ORDER BY track_id ASC, play_date ASC
    `).bind(asOf),
    env.DB.prepare(`SELECT id, date_added, plays_to_12_2024 FROM tracks`),
  ]);

  const trackMeta = new Map<string, { addedAt: string | null; baseline: number }>();
  for (const t of trackRes.results || []) {
    trackMeta.set(String(t.id), {
      addedAt: t.date_added ? String(t.date_added) : null,
      baseline: Number(t.plays_to_12_2024 || 0),
    });
  }

  const byTrackId: Record<string, LongevityIconEntry[]> = {};
  let currentId = "";
  let bucket: Array<{ epochDay: number; plays: number; ym: string }> = [];

  const flush = () => {
    if (!currentId || bucket.length === 0) return;
    const meta = trackMeta.get(currentId);
    const icons = evaluateTrackLabels(bucket, currentMonth, covered, meta?.addedAt ?? null, meta?.baseline ?? 0);
    if (icons.length > 0) byTrackId[currentId] = icons;
  };

  for (const row of dayRes.results || []) {
    const id = String(row.trackId || "");
    const day = String(row.day || "");
    const plays = Number(row.plays || 0);
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(day) || plays <= 0) continue;
    if (id !== currentId) {
      flush();
      currentId = id;
      bucket = [];
    }
    bucket.push({ epochDay: ymdToEpochDay(day), plays, ym: day.slice(0, 7) });
  }
  flush();

  return {
    version: "longevity-v2",
    asOf,
    currentMonth,
    count: Object.keys(byTrackId).length,
    byTrackId,
  };
}

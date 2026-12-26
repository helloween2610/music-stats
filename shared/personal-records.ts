export const PERSONAL_RECORDS_FORMULA_VERSION = 'f71-personal-records-v3';

export type PersonalRecordKey =
  | 'longestTop10Track'
  | 'oldestNo1Track'
  | 'longestWaitToNo1'
  | 'mostMonthsAtNo1'
  | 'longestTop10Streak'
  | 'highestDebutRank'
  | 'fastestToTop100'
  | 'mostTop100ByArtistInPeriod'
  | 'highestAlbumTop100Rate'
  | 'mostArtistPlaysInDay'
  | 'mostArtistPlaysInMonth'
  | 'longestArtistDayStreak'
  | 'mostArtistTop10Songs'
  | 'mostArtistNo1Months'
  | 'mostAlbumTop100InPeriod'
  | 'mostAlbumPlaysInDay'
  | 'longestComebackMonths'
  | 'mostReEntries'
  | 'biggestMonthlyJump'
  | 'biggestMonthlyDrop'
  | 'longestRankClimbStreak'
  | 'mostVolatileChartPeriod'
  | 'mostMonthsInTop100'
  | 'busiestDay'
  | 'busiestMonth'
  | 'longestListeningStreak'
  | 'mostSingleDaySongPlays'
  | 'longestSongDayStreak'
  | 'longestSession';

export interface PersonalRecordPlayRow {
  playDate: string; // 'YYYY-MM-DD'
  playedAt: number | null; // unix seconds
  trackId: string | null;
  title: string;
  artist: string;
  album?: string | null;
  durationSeconds: number;
}

export interface PersonalRecordSnapshotRow {
  period: string; // 'YYYY-MM' (closed official month)
  rank: number; // >= 1
  trackId: string | null;
  label: string;
  artist: string;
  album: string | null;
  durationSeconds: number;
  releaseYear: number | null;
  dateAdded: string | null; // 'YYYY-MM-DD'
}

export interface PersonalRecordHolder {
  entityKind: 'song' | 'artist' | 'album' | 'day' | 'month';
  entityId: string;
  title: string;
  subtitle?: string;
  period: string; // 'YYYY-MM' or 'YYYY-MM-DD'
  evidence: string;
}

export interface PersonalRecordItem {
  key: PersonalRecordKey;
  title: string;
  value: number | null;
  valueLabel: string;
  holders: PersonalRecordHolder[];
  basisNote?: string;
}

export interface PersonalRecordsResult {
  formulaVersion: string;
  closedPeriodsCount: number;
  firstPeriod: string | null;
  lastPeriod: string | null;
  records: PersonalRecordItem[];
  byKey: Record<PersonalRecordKey, PersonalRecordItem>;
}

function nextYm(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthEndYmd(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return `${ym}-28`;
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function fmtYmVi(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  return m ? `T${m[2]}/${m[1].slice(2)}` : ym;
}

function fmtDurationMinSec(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function fmtHoursMin(seconds: number): string {
  const mins = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

function fmtYmdViShort(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${Number(m[3])}/${Number(m[2])}/${m[1].slice(2)}` : ymd;
}

function nextYmd(ymd: string): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return ymd;
  return new Date(ms + 86400000).toISOString().slice(0, 10);
}

function songEntityKey(r: PersonalRecordSnapshotRow): string {
  return r.trackId ? `tid:${r.trackId}` : `lbl:${r.artist.toLocaleLowerCase()}\u001f${r.label.toLocaleLowerCase()}`;
}

export function computePersonalRecords(input: {
  snapshots: PersonalRecordSnapshotRow[];
  /** Complete closed periods ('YYYY-MM') that have official Top 100 snapshots */
  presentPeriods: string[];
  /** Map of `lower(artist)\u001flower(album)` -> total track count in album */
  albumTrackCounts?: Record<string, number>;
  /** Optional canonical plays for listening rhythm & streak records */
  listeningPlays?: PersonalRecordPlayRow[];
}): PersonalRecordsResult {
  const presentSet = new Set(input.presentPeriods.filter(p => /^\d{4}-\d{2}$/.test(p)));
  const sortedPeriods = [...presentSet].sort();
  const albumCounts = input.albumTrackCounts || {};

  // Index rows by period and by song
  const byPeriod = new Map<string, PersonalRecordSnapshotRow[]>();
  const songMeta = new Map<string, PersonalRecordSnapshotRow>();
  const songRankByPeriod = new Map<string, Map<string, number>>(); // songKey -> (period -> best rank)

  for (const r of input.snapshots) {
    if (!presentSet.has(r.period) || !(r.rank >= 1)) continue;
    let list = byPeriod.get(r.period);
    if (!list) {
      list = [];
      byPeriod.set(r.period, list);
    }
    list.push(r);

    const sk = songEntityKey(r);
    if (!songMeta.has(sk)) {
      songMeta.set(sk, r);
    } else {
      const prev = songMeta.get(sk)!;
      if ((!prev.durationSeconds && r.durationSeconds) || (!prev.releaseYear && r.releaseYear) || (!prev.dateAdded && r.dateAdded)) {
        songMeta.set(sk, {
          ...prev,
          durationSeconds: prev.durationSeconds || r.durationSeconds,
          releaseYear: prev.releaseYear || r.releaseYear,
          dateAdded: prev.dateAdded || r.dateAdded,
        });
      }
    }

    let pMap = songRankByPeriod.get(sk);
    if (!pMap) {
      pMap = new Map();
      songRankByPeriod.set(sk, pMap);
    }
    const existingRank = pMap.get(r.period);
    if (existingRank === undefined || r.rank < existingRank) {
      pMap.set(r.period, r.rank);
    }
  }

  // 1. Longest track ever in Top 10
  let maxTop10Dur = 0;
  const top10Tracks = new Map<string, { row: PersonalRecordSnapshotRow; firstPeriod: string; bestRank: number }>();
  for (const period of sortedPeriods) {
    for (const r of byPeriod.get(period) || []) {
      if (r.rank <= 10 && r.durationSeconds > 0) {
        const sk = songEntityKey(r);
        const prev = top10Tracks.get(sk);
        if (!prev) {
          top10Tracks.set(sk, { row: r, firstPeriod: period, bestRank: r.rank });
        } else if (r.rank < prev.bestRank) {
          prev.bestRank = r.rank;
        }
        if (r.durationSeconds > maxTop10Dur) maxTop10Dur = r.durationSeconds;
      }
    }
  }
  const longestTop10Holders: PersonalRecordHolder[] = [];
  if (maxTop10Dur > 0) {
    for (const { row, firstPeriod, bestRank } of top10Tracks.values()) {
      if (row.durationSeconds === maxTop10Dur) {
        longestTop10Holders.push({
          entityKind: 'song',
          entityId: row.trackId || row.label,
          title: row.label,
          subtitle: row.artist,
          period: firstPeriod,
          evidence: `Đỉnh #${bestRank} · lần đầu Top 10 vào ${fmtYmVi(firstPeriod)}`,
        });
      }
    }
  }

  // 2. Oldest release year ever at #1
  let minNo1Year = Infinity;
  const no1Tracks = new Map<string, { row: PersonalRecordSnapshotRow; firstNo1Period: string }>();
  for (const period of sortedPeriods) {
    for (const r of byPeriod.get(period) || []) {
      if (r.rank === 1) {
        const sk = songEntityKey(r);
        if (!no1Tracks.has(sk)) {
          no1Tracks.set(sk, { row: r, firstNo1Period: period });
        }
        if (r.releaseYear && r.releaseYear >= 1900 && r.releaseYear <= 2100 && r.releaseYear < minNo1Year) {
          minNo1Year = r.releaseYear;
        }
      }
    }
  }
  const oldestNo1Holders: PersonalRecordHolder[] = [];
  if (Number.isFinite(minNo1Year)) {
    for (const { row, firstNo1Period } of no1Tracks.values()) {
      if (row.releaseYear === minNo1Year) {
        oldestNo1Holders.push({
          entityKind: 'song',
          entityId: row.trackId || row.label,
          title: row.label,
          subtitle: row.artist,
          period: firstNo1Period,
          evidence: `Phát hành ${row.releaseYear} · đạt #1 vào ${fmtYmVi(firstNo1Period)}`,
        });
      }
    }
  }

  // 3. Longest wait from date_added to first #1 (month-end resolution)
  let maxWaitDays = -1;
  const waitCandidates: Array<{ row: PersonalRecordSnapshotRow; firstNo1Period: string; days: number }> = [];
  for (const { row, firstNo1Period } of no1Tracks.values()) {
    if (!row.dateAdded || !/^\d{4}-\d{2}-\d{2}$/.test(row.dateAdded)) continue;
    const endYmd = monthEndYmd(firstNo1Period);
    if (row.dateAdded > endYmd) continue;
    const days = diffDaysYmd(row.dateAdded, endYmd);
    if (days >= 0) {
      waitCandidates.push({ row, firstNo1Period, days });
      if (days > maxWaitDays) maxWaitDays = days;
    }
  }
  const longestWaitHolders: PersonalRecordHolder[] = [];
  if (maxWaitDays >= 0) {
    for (const c of waitCandidates) {
      if (c.days === maxWaitDays) {
        longestWaitHolders.push({
          entityKind: 'song',
          entityId: c.row.trackId || c.row.label,
          title: c.row.label,
          subtitle: c.row.artist,
          period: c.firstNo1Period,
          evidence: `Thêm ${c.row.dateAdded} → #1 ${fmtYmVi(c.firstNo1Period)} (${c.days} ngày)`,
        });
      }
    }
  }

  // 4. Artist with most distinct tracks in Top 100 in a single closed period
  let maxArtistTop100 = 0;
  const artistPeriodCounts: Array<{ artist: string; period: string; count: number }> = [];
  for (const period of sortedPeriods) {
    const byArtist = new Map<string, Set<string>>();
    for (const r of byPeriod.get(period) || []) {
      if (r.rank > 100 || !r.artist) continue;
      let set = byArtist.get(r.artist);
      if (!set) {
        set = new Set();
        byArtist.set(r.artist, set);
      }
      set.add(songEntityKey(r));
    }
    for (const [artist, set] of byArtist.entries()) {
      if (set.size > 0) {
        artistPeriodCounts.push({ artist, period, count: set.size });
        if (set.size > maxArtistTop100) maxArtistTop100 = set.size;
      }
    }
  }
  const artistTop100Holders: PersonalRecordHolder[] = [];
  const seenArtistRecord = new Set<string>();
  if (maxArtistTop100 > 0) {
    for (const item of artistPeriodCounts) {
      if (item.count === maxArtistTop100 && !seenArtistRecord.has(item.artist)) {
        seenArtistRecord.add(item.artist);
        artistTop100Holders.push({
          entityKind: 'artist',
          entityId: item.artist,
          title: item.artist,
          period: item.period,
          evidence: `${item.count} bài cùng nằm trong Top 100 vào ${fmtYmVi(item.period)}`,
        });
      }
    }
  }

  // 5. Album with highest Top 100 hit rate in one period (>= 4 total tracks)
  let maxAlbumRate = 0;
  const albumRateCandidates: Array<{
    key: string;
    artist: string;
    album: string;
    period: string;
    hits: number;
    total: number;
    rate: number;
  }> = [];
  for (const period of sortedPeriods) {
    const byAlbum = new Map<string, { artist: string; album: string; tracks: Set<string> }>();
    for (const r of byPeriod.get(period) || []) {
      if (r.rank > 100 || !r.artist || !r.album) continue;
      const ak = `${r.artist.trim().toLocaleLowerCase()}\u001f${r.album.trim().toLocaleLowerCase()}`;
      let entry = byAlbum.get(ak);
      if (!entry) {
        entry = { artist: r.artist, album: r.album, tracks: new Set() };
        byAlbum.set(ak, entry);
      }
      entry.tracks.add(songEntityKey(r));
    }
    for (const [ak, entry] of byAlbum.entries()) {
      const total = Number(albumCounts[ak] || 0);
      if (total < 4) continue;
      const hits = Math.min(total, entry.tracks.size);
      const rate = Math.round((hits / total) * 1000) / 10;
      albumRateCandidates.push({
        key: ak,
        artist: entry.artist,
        album: entry.album,
        period,
        hits,
        total,
        rate,
      });
      if (rate > maxAlbumRate) maxAlbumRate = rate;
    }
  }
  const albumRateHolders: PersonalRecordHolder[] = [];
  const seenAlbumRecord = new Set<string>();
  if (maxAlbumRate > 0) {
    for (const item of albumRateCandidates) {
      if (item.rate === maxAlbumRate && !seenAlbumRecord.has(item.key)) {
        seenAlbumRecord.add(item.key);
        albumRateHolders.push({
          entityKind: 'album',
          entityId: `${item.artist}\u001f${item.album}`,
          title: item.album,
          subtitle: item.artist,
          period: item.period,
          evidence: `${item.hits}/${item.total} bài vào Top 100 vào ${fmtYmVi(item.period)}`,
        });
      }
    }
  }

  // 6 & 7. Longest comeback gap (complete consecutive off-chart months) & Most re-entries
  // Missing calendar months BREAK any streak!
  let maxComebackMonths = 0;
  const comebackCandidates: Array<{ sk: string; months: number; returnPeriod: string; prevPeriod: string }> = [];
  let maxReEntries = 0;
  const reEntryCandidates: Array<{ sk: string; count: number; firstPeriod: string }> = [];

  // 8. Biggest monthly jump (max prevRank - curRank across consecutive calendar months where BOTH ranks are known)
  let maxJump = 0;
  const jumpCandidates: Array<{ sk: string; jump: number; fromPeriod: string; toPeriod: string; fromRank: number; toRank: number }> = [];

  for (const [sk, pMap] of songRankByPeriod.entries()) {
    const top100Months = [...pMap.entries()]
      .filter(([, rank]) => rank <= 100)
      .map(([p]) => p)
      .sort();

    if (top100Months.length >= 2) {
      let reEntries = 0;
      let bestGap = 0;
      let bestReturnPeriod = '';
      let bestPrevPeriod = '';

      for (let i = 1; i < top100Months.length; i++) {
        const prevP = top100Months[i - 1];
        const curP = top100Months[i];
        // Walk every calendar month strictly between prevP and curP
        let cursor = nextYm(prevP);
        let offMonths = 0;
        let broken = false;
        while (cursor < curP) {
          if (!presentSet.has(cursor)) {
            broken = true;
            break;
          }
          offMonths += 1;
          cursor = nextYm(cursor);
        }
        if (!broken && offMonths >= 1) {
          reEntries += 1;
          if (offMonths > bestGap) {
            bestGap = offMonths;
            bestReturnPeriod = curP;
            bestPrevPeriod = prevP;
          }
        }
      }

      if (bestGap > 0) {
        comebackCandidates.push({
          sk,
          months: bestGap,
          returnPeriod: bestReturnPeriod,
          prevPeriod: bestPrevPeriod,
        });
        if (bestGap > maxComebackMonths) maxComebackMonths = bestGap;
      }
      if (reEntries > 0) {
        reEntryCandidates.push({ sk, count: reEntries, firstPeriod: top100Months[0] });
        if (reEntries > maxReEntries) maxReEntries = reEntries;
      }
    }

    // Biggest monthly jump (all known ranks in consecutive calendar months)
    const knownMonths = [...pMap.keys()].sort();
    for (let i = 1; i < knownMonths.length; i++) {
      const prevP = knownMonths[i - 1];
      const curP = knownMonths[i];
      if (nextYm(prevP) !== curP) continue;
      const prevR = pMap.get(prevP)!;
      const curR = pMap.get(curP)!;
      const jump = prevR - curR;
      if (jump > 0) {
        jumpCandidates.push({ sk, jump, fromPeriod: prevP, toPeriod: curP, fromRank: prevR, toRank: curR });
        if (jump > maxJump) maxJump = jump;
      }
    }
  }

  const comebackHolders: PersonalRecordHolder[] = [];
  if (maxComebackMonths > 0) {
    for (const c of comebackCandidates) {
      if (c.months === maxComebackMonths) {
        const meta = songMeta.get(c.sk)!;
        comebackHolders.push({
          entityKind: 'song',
          entityId: meta.trackId || meta.label,
          title: meta.label,
          subtitle: meta.artist,
          period: c.returnPeriod,
          evidence: `Rời Top sau ${fmtYmVi(c.prevPeriod)} → trở lại ${fmtYmVi(c.returnPeriod)} (${c.months} tháng)`,
        });
      }
    }
  }

  const reEntryHolders: PersonalRecordHolder[] = [];
  if (maxReEntries > 0) {
    for (const c of reEntryCandidates) {
      if (c.count === maxReEntries) {
        const meta = songMeta.get(c.sk)!;
        reEntryHolders.push({
          entityKind: 'song',
          entityId: meta.trackId || meta.label,
          title: meta.label,
          subtitle: meta.artist,
          period: c.firstPeriod,
          evidence: `${c.count} lần quay lại Top 100 (lần đầu vào ${fmtYmVi(c.firstPeriod)})`,
        });
      }
    }
  }

  const jumpHolders: PersonalRecordHolder[] = [];
  if (maxJump > 0) {
    for (const c of jumpCandidates) {
      if (c.jump === maxJump) {
        const meta = songMeta.get(c.sk)!;
        jumpHolders.push({
          entityKind: 'song',
          entityId: meta.trackId || meta.label,
          title: meta.label,
          subtitle: meta.artist,
          period: c.toPeriod,
          evidence: `#${c.fromRank} (${fmtYmVi(c.fromPeriod)}) → #${c.toRank} (${fmtYmVi(c.toPeriod)})`,
        });
      }
    }
  }

  // ── 9. Most months at #1 (Giữ ngôi #1 lâu nhất) ───────────────────────
  let maxNo1Months = 0;
  const no1MonthsHolders: PersonalRecordHolder[] = [];
  for (const [sk, pMap] of songRankByPeriod.entries()) {
    const no1Periods = [...pMap.entries()]
      .filter(([, rk]) => rk === 1)
      .map(([p]) => p)
      .sort();
    if (!no1Periods.length) continue;
    const cnt = no1Periods.length;
    const meta = songMeta.get(sk)!;
    const h: PersonalRecordHolder = {
      entityKind: 'song',
      entityId: meta.trackId || sk,
      title: meta.label,
      subtitle: meta.artist,
      period: no1Periods[no1Periods.length - 1],
      evidence: `${cnt} kỳ ở #1 (${fmtYmVi(no1Periods[0])}${cnt > 1 ? ` – ${fmtYmVi(no1Periods[cnt - 1])}` : ''})`,
    };
    if (cnt > maxNo1Months) {
      maxNo1Months = cnt;
      no1MonthsHolders.length = 0;
      no1MonthsHolders.push(h);
    } else if (cnt === maxNo1Months) {
      no1MonthsHolders.push(h);
    }
  }

  // ── 10. Longest consecutive Top 10 streak (Bám trụ Top 10 lâu nhất) ───
  let maxTop10Streak = 0;
  const top10StreakHolders: PersonalRecordHolder[] = [];
  for (const [sk, pMap] of songRankByPeriod.entries()) {
    let bestRun = 0;
    let bestStart = '';
    let bestEnd = '';
    let curRun = 0;
    let curStart = '';
    let prevP: string | null = null;
    for (const p of sortedPeriods) {
      const rk = pMap.get(p);
      const inTop10 = rk !== undefined && rk <= 10;
      const contiguous = prevP !== null && nextYm(prevP) === p;
      if (inTop10) {
        if (curRun > 0 && contiguous) {
          curRun += 1;
        } else {
          curRun = 1;
          curStart = p;
        }
        if (curRun > bestRun) {
          bestRun = curRun;
          bestStart = curStart;
          bestEnd = p;
        }
      } else {
        curRun = 0;
      }
      prevP = p;
    }
    if (bestRun <= 0) continue;
    const meta = songMeta.get(sk)!;
    const h: PersonalRecordHolder = {
      entityKind: 'song',
      entityId: meta.trackId || sk,
      title: meta.label,
      subtitle: meta.artist,
      period: bestEnd,
      evidence: `${bestRun} tháng liên tiếp Top 10 (${fmtYmVi(bestStart)} – ${fmtYmVi(bestEnd)})`,
    };
    if (bestRun > maxTop10Streak) {
      maxTop10Streak = bestRun;
      top10StreakHolders.length = 0;
      top10StreakHolders.push(h);
    } else if (bestRun === maxTop10Streak) {
      top10StreakHolders.push(h);
    }
  }

  // ── 11. Highest debut rank in Top 100 (Chào sân Top 100 cao nhất) ─────
  const firstBaselinePeriod = sortedPeriods[0] || null;
  let bestDebutRank = Infinity;
  const debutHolders: PersonalRecordHolder[] = [];
  for (const [sk, pMap] of songRankByPeriod.entries()) {
    const top100Periods = [...pMap.entries()]
      .filter(([, rk]) => rk <= 100)
      .sort((a, b) => a[0].localeCompare(b[0]));
    if (!top100Periods.length) continue;
    const [firstP, firstRank] = top100Periods[0];
    if (firstBaselinePeriod && firstP === firstBaselinePeriod) continue; // exclude baseline chart
    const meta = songMeta.get(sk)!;
    const h: PersonalRecordHolder = {
      entityKind: 'song',
      entityId: meta.trackId || sk,
      title: meta.label,
      subtitle: meta.artist,
      period: firstP,
      evidence: `Chào sân ở #${firstRank} vào ${fmtYmVi(firstP)}`,
    };
    if (firstRank < bestDebutRank) {
      bestDebutRank = firstRank;
      debutHolders.length = 0;
      debutHolders.push(h);
    } else if (firstRank === bestDebutRank) {
      debutHolders.push(h);
    }
  }

  // ── 12. Fastest to Top 100 from dateAdded (Vào Top 100 nhanh nhất) ────
  let minDaysToTop100 = Infinity;
  const fastestTop100Holders: PersonalRecordHolder[] = [];
  for (const [sk, pMap] of songRankByPeriod.entries()) {
    const meta = songMeta.get(sk)!;
    if (!meta.dateAdded || !/^\d{4}-\d{2}-\d{2}$/.test(meta.dateAdded)) continue;
    const top100Periods = [...pMap.entries()]
      .filter(([, rk]) => rk <= 100)
      .sort((a, b) => a[0].localeCompare(b[0]));
    if (!top100Periods.length) continue;
    const [firstP, firstRank] = top100Periods[0];
    if (firstBaselinePeriod && firstP === firstBaselinePeriod) continue;
    const endYmd = monthEndYmd(firstP);
    const days = diffDaysYmd(meta.dateAdded, endYmd);
    if (days < 0) continue;
    const h: PersonalRecordHolder = {
      entityKind: 'song',
      entityId: meta.trackId || sk,
      title: meta.label,
      subtitle: meta.artist,
      period: firstP,
      evidence: `Thêm ${fmtYmdViShort(meta.dateAdded)} → #${firstRank} ${fmtYmVi(firstP)} (${days} ngày)`,
    };
    if (days < minDaysToTop100) {
      minDaysToTop100 = days;
      fastestTop100Holders.length = 0;
      fastestTop100Holders.push(h);
    } else if (days === minDaysToTop100) {
      fastestTop100Holders.push(h);
    }
  }

  // ── 12b. Additional Artist/Album & BXH Mover records (from snapshots) ──
  // A. Artist with most distinct Top 10 songs across all closed periods
  const artistTop10Songs = new Map<string, { name: string; songs: Set<string>; latestP: string }>();
  // B. Artist with most #1 song-months
  const artistNo1Months = new Map<string, { name: string; periods: Set<string> }>();
  for (const p of sortedPeriods) {
    const rows = byPeriod.get(p) || [];
    for (const r of rows) {
      if (!r.artist) continue;
      const ak = r.artist.toLocaleLowerCase();
      if (r.rank <= 10) {
        let entry = artistTop10Songs.get(ak);
        if (!entry) {
          entry = { name: r.artist, songs: new Set(), latestP: p };
          artistTop10Songs.set(ak, entry);
        }
        entry.songs.add(songEntityKey(r));
        if (p > entry.latestP) entry.latestP = p;
      }
      if (r.rank === 1) {
        let entry = artistNo1Months.get(ak);
        if (!entry) {
          entry = { name: r.artist, periods: new Set() };
          artistNo1Months.set(ak, entry);
        }
        entry.periods.add(p);
      }
    }
  }

  let maxArtistTop10 = 0;
  const artistTop10Holders: PersonalRecordHolder[] = [];
  for (const st of artistTop10Songs.values()) {
    const cnt = st.songs.size;
    const h: PersonalRecordHolder = {
      entityKind: 'artist',
      entityId: st.name,
      title: st.name,
      period: st.latestP,
      evidence: `${cnt} bài từng lọt Top 10`,
    };
    if (cnt > maxArtistTop10) {
      maxArtistTop10 = cnt;
      artistTop10Holders.length = 0;
      artistTop10Holders.push(h);
    } else if (cnt === maxArtistTop10) {
      artistTop10Holders.push(h);
    }
  }

  let maxArtistNo1 = 0;
  const artistNo1Holders: PersonalRecordHolder[] = [];
  for (const st of artistNo1Months.values()) {
    const periods = [...st.periods].sort();
    const cnt = periods.length;
    const h: PersonalRecordHolder = {
      entityKind: 'artist',
      entityId: st.name,
      title: st.name,
      period: periods[periods.length - 1],
      evidence: `${cnt} tháng có bài đứng #1 (${fmtYmVi(periods[0])}${cnt > 1 ? ` – ${fmtYmVi(periods[cnt - 1])}` : ''})`,
    };
    if (cnt > maxArtistNo1) {
      maxArtistNo1 = cnt;
      artistNo1Holders.length = 0;
      artistNo1Holders.push(h);
    } else if (cnt === maxArtistNo1) {
      artistNo1Holders.push(h);
    }
  }

  // C. Album with most songs in Top 100 in a single closed period
  let maxAlbumTop100 = 0;
  const albumTop100Holders: PersonalRecordHolder[] = [];
  const albumTop100Seen = new Set<string>();
  for (const p of sortedPeriods) {
    const rows = (byPeriod.get(p) || []).filter(r => r.rank <= 100 && r.album && r.artist);
    const byAlb = new Map<string, { artist: string; album: string; songs: Set<string> }>();
    for (const r of rows) {
      const akey = `${r.artist.toLocaleLowerCase()}\u001f${r.album!.toLocaleLowerCase()}`;
      let st = byAlb.get(akey);
      if (!st) {
        st = { artist: r.artist, album: r.album!, songs: new Set() };
        byAlb.set(akey, st);
      }
      st.songs.add(songEntityKey(r));
    }
    for (const [akey, st] of byAlb.entries()) {
      const cnt = st.songs.size;
      if (cnt <= 0) continue;
      if (cnt > maxAlbumTop100) {
        maxAlbumTop100 = cnt;
        albumTop100Holders.length = 0;
        albumTop100Seen.clear();
      }
      if (cnt === maxAlbumTop100 && !albumTop100Seen.has(akey)) {
        albumTop100Seen.add(akey);
        albumTop100Holders.push({
          entityKind: 'album',
          entityId: `${st.artist}\u001f${st.album}`,
          title: st.album,
          subtitle: st.artist,
          period: p,
          evidence: `${cnt} bài cùng nằm trong Top 100 vào ${fmtYmVi(p)}`,
        });
      }
    }
  }

  // D. Biggest 1-month rank drop (strictly adjacent known official months)
  let maxDrop = 0;
  const dropHolders: PersonalRecordHolder[] = [];
  for (const [sk, pMap] of songRankByPeriod.entries()) {
    const meta = songMeta.get(sk)!;
    for (const p of sortedPeriods) {
      const prev = pMap.get(p);
      if (prev === undefined) continue;
      const np = nextYm(p);
      if (!presentSet.has(np)) continue;
      const next = pMap.get(np);
      if (next === undefined) continue;
      const drop = next - prev;
      if (drop <= 0) continue;
      const h: PersonalRecordHolder = {
        entityKind: 'song',
        entityId: meta.trackId || sk,
        title: meta.label,
        subtitle: meta.artist,
        period: np,
        evidence: `#${prev} (${fmtYmVi(p)}) → #${next} (${fmtYmVi(np)})`,
      };
      if (drop > maxDrop) {
        maxDrop = drop;
        dropHolders.length = 0;
        dropHolders.push(h);
      } else if (drop === maxDrop) {
        dropHolders.push(h);
      }
    }
  }

  // E. Longest consecutive monthly rank-climb streak
  let maxClimbStreak = 0;
  const climbStreakHolders: PersonalRecordHolder[] = [];
  for (const [sk, pMap] of songRankByPeriod.entries()) {
    const meta = songMeta.get(sk)!;
    let bestRun = 0;
    let bestStart = '';
    let bestEnd = '';
    let bestStartRk = 0;
    let bestEndRk = 0;
    let curRun = 0;
    let curStart = '';
    let curStartRk = 0;
    let prevP: string | null = null;
    let prevRk: number | undefined;
    for (const p of sortedPeriods) {
      const rk = pMap.get(p);
      const contiguous = prevP !== null && nextYm(prevP) === p;
      if (rk !== undefined && prevRk !== undefined && contiguous && rk < prevRk) {
        if (curRun === 0) {
          curStart = prevP!;
          curStartRk = prevRk;
        }
        curRun += 1;
        if (curRun > bestRun) {
          bestRun = curRun;
          bestStart = curStart;
          bestEnd = p;
          bestStartRk = curStartRk;
          bestEndRk = rk;
        }
      } else {
        curRun = 0;
      }
      prevP = p;
      prevRk = rk;
    }
    if (bestRun <= 0) continue;
    const h: PersonalRecordHolder = {
      entityKind: 'song',
      entityId: meta.trackId || sk,
      title: meta.label,
      subtitle: meta.artist,
      period: bestEnd,
      evidence: `${bestRun} tháng tăng liên tiếp (#${bestStartRk} ${fmtYmVi(bestStart)} → #${bestEndRk} ${fmtYmVi(bestEnd)})`,
    };
    if (bestRun > maxClimbStreak) {
      maxClimbStreak = bestRun;
      climbStreakHolders.length = 0;
      climbStreakHolders.push(h);
    } else if (bestRun === maxClimbStreak) {
      climbStreakHolders.push(h);
    }
  }

  // F. Most volatile chart period (most new/re-entry songs into Top 100 vs adjacent prev period)
  let maxVolatile = 0;
  const volatileHolders: PersonalRecordHolder[] = [];
  for (let i = 1; i < sortedPeriods.length; i++) {
    const prevP = sortedPeriods[i - 1];
    const p = sortedPeriods[i];
    if (nextYm(prevP) !== p) continue;
    const prevTop100 = new Set((byPeriod.get(prevP) || []).filter(r => r.rank <= 100).map(songEntityKey));
    const curTop100 = new Set((byPeriod.get(p) || []).filter(r => r.rank <= 100).map(songEntityKey));
    let entries = 0;
    for (const sk of curTop100) {
      if (!prevTop100.has(sk)) entries += 1;
    }
    if (entries <= 0) continue;
    const h: PersonalRecordHolder = {
      entityKind: 'month',
      entityId: p,
      title: `Tháng ${Number(p.slice(5, 7))}/${p.slice(0, 4)}`,
      period: p,
      evidence: `${entries} bài mới vào / tái xuất Top 100 so với ${fmtYmVi(prevP)}`,
    };
    if (entries > maxVolatile) {
      maxVolatile = entries;
      volatileHolders.length = 0;
      volatileHolders.push(h);
    } else if (entries === maxVolatile) {
      volatileHolders.push(h);
    }
  }

  // G. Most total closed months in Top 100
  let maxTop100Months = 0;
  const top100MonthsHolders: PersonalRecordHolder[] = [];
  for (const [sk, pMap] of songRankByPeriod.entries()) {
    const ps = [...pMap.entries()]
      .filter(([, rk]) => rk <= 100)
      .map(([p]) => p)
      .sort();
    if (!ps.length) continue;
    const cnt = ps.length;
    const meta = songMeta.get(sk)!;
    const h: PersonalRecordHolder = {
      entityKind: 'song',
      entityId: meta.trackId || sk,
      title: meta.label,
      subtitle: meta.artist,
      period: ps[ps.length - 1],
      evidence: `${cnt}/${sortedPeriods.length} kỳ trong Top 100`,
    };
    if (cnt > maxTop100Months) {
      maxTop100Months = cnt;
      top100MonthsHolders.length = 0;
      top100MonthsHolders.push(h);
    } else if (cnt === maxTop100Months) {
      top100MonthsHolders.push(h);
    }
  }

  // ── 13–18. Listening Rhythm & Streaks (from canonical plays) ──────────
  const lPlays = input.listeningPlays || [];
  let maxDayPlays = 0;
  const busiestDayHolders: PersonalRecordHolder[] = [];
  let maxMonthPlays = 0;
  const busiestMonthHolders: PersonalRecordHolder[] = [];
  let maxLibStreak = 0;
  const libStreakHolders: PersonalRecordHolder[] = [];
  let maxSingleDaySong = 0;
  const singleDaySongHolders: PersonalRecordHolder[] = [];
  let maxSongStreak = 0;
  const songStreakHolders: PersonalRecordHolder[] = [];
  let maxSessionSec = 0;
  const longestSessionHolders: PersonalRecordHolder[] = [];
  let maxArtistDay = 0;
  const artistDayHolders: PersonalRecordHolder[] = [];
  let maxArtistMonth = 0;
  const artistMonthHolders: PersonalRecordHolder[] = [];
  let maxArtistStreak = 0;
  const artistStreakHolders: PersonalRecordHolder[] = [];
  let maxAlbumDay = 0;
  const albumDayHolders: PersonalRecordHolder[] = [];

  if (lPlays.length > 0) {
    const dayStats = new Map<string, { plays: number; sec: number; tracks: Set<string> }>();
    const monthStats = new Map<string, { plays: number; sec: number; days: Set<string> }>();
    const daySongCounts = new Map<string, { plays: number; playDate: string; trackId: string; title: string; artist: string }>();
    const songDays = new Map<string, { trackId: string; title: string; artist: string; days: Set<string> }>();
    const artistDayStats = new Map<string, { artist: string; playDate: string; plays: number; sec: number }>();
    const artistMonthStats = new Map<string, { artist: string; ym: string; plays: number; sec: number }>();
    const artistDays = new Map<string, { artist: string; days: Set<string> }>();
    const albumDayStats = new Map<string, { artist: string; album: string; playDate: string; plays: number; sec: number }>();

    const timedPlays: PersonalRecordPlayRow[] = [];

    for (const p of lPlays) {
      const ymd = p.playDate;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) continue;
      const ym = ymd.slice(0, 7);
      const sec = Math.max(0, Number(p.durationSeconds || 0));
      const tk = p.trackId || `${p.artist.toLocaleLowerCase()}\u001f${p.title.toLocaleLowerCase()}`;

      let ds = dayStats.get(ymd);
      if (!ds) {
        ds = { plays: 0, sec: 0, tracks: new Set() };
        dayStats.set(ymd, ds);
      }
      ds.plays += 1;
      ds.sec += sec;
      ds.tracks.add(tk);

      let ms = monthStats.get(ym);
      if (!ms) {
        ms = { plays: 0, sec: 0, days: new Set() };
        monthStats.set(ym, ms);
      }
      ms.plays += 1;
      ms.sec += sec;
      ms.days.add(ymd);

      const dsk = `${ymd}\u001f${tk}`;
      let dsc = daySongCounts.get(dsk);
      if (!dsc) {
        dsc = { plays: 0, playDate: ymd, trackId: p.trackId || tk, title: p.title, artist: p.artist };
        daySongCounts.set(dsk, dsc);
      }
      dsc.plays += 1;

      let sd = songDays.get(tk);
      if (!sd) {
        sd = { trackId: p.trackId || tk, title: p.title, artist: p.artist, days: new Set() };
        songDays.set(tk, sd);
      }
      sd.days.add(ymd);

      if (p.artist) {
        const ak = p.artist.toLocaleLowerCase();
        const adk = `${ymd}\u001f${ak}`;
        let ads = artistDayStats.get(adk);
        if (!ads) {
          ads = { artist: p.artist, playDate: ymd, plays: 0, sec: 0 };
          artistDayStats.set(adk, ads);
        }
        ads.plays += 1;
        ads.sec += sec;

        const amk = `${ym}\u001f${ak}`;
        let ams = artistMonthStats.get(amk);
        if (!ams) {
          ams = { artist: p.artist, ym, plays: 0, sec: 0 };
          artistMonthStats.set(amk, ams);
        }
        ams.plays += 1;
        ams.sec += sec;

        let adSet = artistDays.get(ak);
        if (!adSet) {
          adSet = { artist: p.artist, days: new Set() };
          artistDays.set(ak, adSet);
        }
        adSet.days.add(ymd);

        if (p.album) {
          const albk = `${ymd}\u001f${ak}\u001f${p.album.toLocaleLowerCase()}`;
          let albs = albumDayStats.get(albk);
          if (!albs) {
            albs = { artist: p.artist, album: p.album, playDate: ymd, plays: 0, sec: 0 };
            albumDayStats.set(albk, albs);
          }
          albs.plays += 1;
          albs.sec += sec;
        }
      }

      if (p.playedAt && p.playedAt > 0) timedPlays.push(p);
    }

    // 13. Busiest day
    for (const [ymd, st] of [...dayStats.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const h: PersonalRecordHolder = {
        entityKind: 'day',
        entityId: ymd,
        title: fmtYmdViShort(ymd),
        period: ymd.slice(0, 7),
        evidence: `${st.plays} lượt · ${fmtHoursMin(st.sec)} · ${st.tracks.size} bài`,
      };
      if (st.plays > maxDayPlays) {
        maxDayPlays = st.plays;
        busiestDayHolders.length = 0;
        busiestDayHolders.push(h);
      } else if (st.plays === maxDayPlays) {
        busiestDayHolders.push(h);
      }
    }

    // 14. Busiest month
    for (const [ym, st] of [...monthStats.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const h: PersonalRecordHolder = {
        entityKind: 'month',
        entityId: ym,
        title: `Tháng ${Number(ym.slice(5, 7))}/${ym.slice(0, 4)}`,
        period: ym,
        evidence: `${st.plays} lượt · ${fmtHoursMin(st.sec)} · ${st.days.size} ngày nghe`,
      };
      if (st.plays > maxMonthPlays) {
        maxMonthPlays = st.plays;
        busiestMonthHolders.length = 0;
        busiestMonthHolders.push(h);
      } else if (st.plays === maxMonthPlays) {
        busiestMonthHolders.push(h);
      }
    }

    // 15. Longest library listening streak
    const sortedDays = [...dayStats.keys()].sort();
    let curRun = 0;
    let curStart = '';
    let curPlays = 0;
    let prevDay = '';
    for (const d of sortedDays) {
      const dPlays = dayStats.get(d)!.plays;
      if (curRun > 0 && nextYmd(prevDay) === d) {
        curRun += 1;
        curPlays += dPlays;
      } else {
        curRun = 1;
        curStart = d;
        curPlays = dPlays;
      }
      prevDay = d;
      if (curRun > maxLibStreak) {
        maxLibStreak = curRun;
        libStreakHolders.length = 0;
        libStreakHolders.push({
          entityKind: 'day',
          entityId: d,
          title: `${fmtYmdViShort(curStart)} – ${fmtYmdViShort(d)}`,
          period: d.slice(0, 7),
          evidence: `${curRun} ngày liên tiếp · ${curPlays} lượt nghe`,
        });
      } else if (curRun === maxLibStreak) {
        libStreakHolders.push({
          entityKind: 'day',
          entityId: d,
          title: `${fmtYmdViShort(curStart)} – ${fmtYmdViShort(d)}`,
          period: d.slice(0, 7),
          evidence: `${curRun} ngày liên tiếp · ${curPlays} lượt nghe`,
        });
      }
    }

    // 16. Most plays of a single song in 1 day
    for (const st of daySongCounts.values()) {
      const h: PersonalRecordHolder = {
        entityKind: 'song',
        entityId: st.trackId,
        title: st.title,
        subtitle: st.artist,
        period: st.playDate.slice(0, 7),
        evidence: `${st.plays} lượt trong ngày ${fmtYmdViShort(st.playDate)}`,
      };
      if (st.plays > maxSingleDaySong) {
        maxSingleDaySong = st.plays;
        singleDaySongHolders.length = 0;
        singleDaySongHolders.push(h);
      } else if (st.plays === maxSingleDaySong) {
        singleDaySongHolders.push(h);
      }
    }

    // 17. Longest consecutive day streak for a single song
    for (const sd of songDays.values()) {
      const days = [...sd.days].sort();
      let bestR = 0;
      let bestS = '';
      let bestE = '';
      let cR = 0;
      let cS = '';
      let prevD = '';
      for (const d of days) {
        if (cR > 0 && nextYmd(prevD) === d) {
          cR += 1;
        } else {
          cR = 1;
          cS = d;
        }
        prevD = d;
        if (cR > bestR) {
          bestR = cR;
          bestS = cS;
          bestE = d;
        }
      }
      if (bestR <= 1) continue;
      const h: PersonalRecordHolder = {
        entityKind: 'song',
        entityId: sd.trackId,
        title: sd.title,
        subtitle: sd.artist,
        period: bestE.slice(0, 7),
        evidence: `${bestR} ngày liền (${fmtYmdViShort(bestS)} – ${fmtYmdViShort(bestE)})`,
      };
      if (bestR > maxSongStreak) {
        maxSongStreak = bestR;
        songStreakHolders.length = 0;
        songStreakHolders.push(h);
      } else if (bestR === maxSongStreak) {
        songStreakHolders.push(h);
      }
    }

    // 18. Longest listening session (30-min gap rule matching F73)
    timedPlays.sort((a, b) => (a.playedAt || 0) - (b.playedAt || 0));
    let sStartTs = 0;
    let sEndTs = 0;
    let sDate = '';
    let sPlays = 0;
    let sNomSec = 0;
    const flushSession = () => {
      if (sPlays <= 0) return;
      const spanSec = Math.max(sNomSec, sEndTs - sStartTs);
      const h: PersonalRecordHolder = {
        entityKind: 'day',
        entityId: sDate,
        title: fmtYmdViShort(sDate),
        period: sDate.slice(0, 7),
        evidence: `${fmtHoursMin(spanSec)} · ${sPlays} lượt phát liên tục`,
      };
      if (spanSec > maxSessionSec) {
        maxSessionSec = spanSec;
        longestSessionHolders.length = 0;
        longestSessionHolders.push(h);
      } else if (spanSec === maxSessionSec) {
        longestSessionHolders.push(h);
      }
    };
    for (const p of timedPlays) {
      const ts = p.playedAt || 0;
      const dur = Math.max(0, Number(p.durationSeconds || 0));
      if (sPlays === 0 || ts - sEndTs > 1800) {
        flushSession();
        sStartTs = ts;
        sEndTs = ts + dur;
        sDate = p.playDate;
        sPlays = 1;
        sNomSec = dur;
      } else {
        sEndTs = Math.max(sEndTs, ts + dur);
        sPlays += 1;
        sNomSec += dur;
      }
    }
    flushSession();

    // 19. Most plays of an artist in 1 day
    for (const st of artistDayStats.values()) {
      const h: PersonalRecordHolder = {
        entityKind: 'artist',
        entityId: st.artist,
        title: st.artist,
        period: st.playDate.slice(0, 7),
        evidence: `${st.plays} lượt · ${fmtHoursMin(st.sec)} vào ${fmtYmdViShort(st.playDate)}`,
      };
      if (st.plays > maxArtistDay) {
        maxArtistDay = st.plays;
        artistDayHolders.length = 0;
        artistDayHolders.push(h);
      } else if (st.plays === maxArtistDay) {
        artistDayHolders.push(h);
      }
    }

    // 20. Most plays of an artist in 1 month
    for (const st of artistMonthStats.values()) {
      const mTotal = monthStats.get(st.ym)?.plays || 0;
      const pct = mTotal > 0 ? Math.round((st.plays / mTotal) * 1000) / 10 : 0;
      const h: PersonalRecordHolder = {
        entityKind: 'artist',
        entityId: st.artist,
        title: st.artist,
        period: st.ym,
        evidence: `${st.plays} lượt (${pct}% tháng) · ${fmtHoursMin(st.sec)}`,
      };
      if (st.plays > maxArtistMonth) {
        maxArtistMonth = st.plays;
        artistMonthHolders.length = 0;
        artistMonthHolders.push(h);
      } else if (st.plays === maxArtistMonth) {
        artistMonthHolders.push(h);
      }
    }

    // 21. Longest consecutive day streak for an artist
    for (const ad of artistDays.values()) {
      const days = [...ad.days].sort();
      let bestR = 0;
      let bestS = '';
      let bestE = '';
      let cR = 0;
      let cS = '';
      let prevD = '';
      for (const d of days) {
        if (cR > 0 && nextYmd(prevD) === d) {
          cR += 1;
        } else {
          cR = 1;
          cS = d;
        }
        prevD = d;
        if (cR > bestR) {
          bestR = cR;
          bestS = cS;
          bestE = d;
        }
      }
      if (bestR <= 1) continue;
      const h: PersonalRecordHolder = {
        entityKind: 'artist',
        entityId: ad.artist,
        title: ad.artist,
        period: bestE.slice(0, 7),
        evidence: `${bestR} ngày liền (${fmtYmdViShort(bestS)} – ${fmtYmdViShort(bestE)})`,
      };
      if (bestR > maxArtistStreak) {
        maxArtistStreak = bestR;
        artistStreakHolders.length = 0;
        artistStreakHolders.push(h);
      } else if (bestR === maxArtistStreak) {
        artistStreakHolders.push(h);
      }
    }

    // 22. Most plays of an album in 1 day
    for (const st of albumDayStats.values()) {
      const h: PersonalRecordHolder = {
        entityKind: 'album',
        entityId: `${st.artist}\u001f${st.album}`,
        title: st.album,
        subtitle: st.artist,
        period: st.playDate.slice(0, 7),
        evidence: `${st.plays} lượt · ${fmtHoursMin(st.sec)} vào ${fmtYmdViShort(st.playDate)}`,
      };
      if (st.plays > maxAlbumDay) {
        maxAlbumDay = st.plays;
        albumDayHolders.length = 0;
        albumDayHolders.push(h);
      } else if (st.plays === maxAlbumDay) {
        albumDayHolders.push(h);
      }
    }
  }

  const records: PersonalRecordItem[] = [
    {
      key: 'busiestDay',
      title: 'Ngày nghe nhiều nhất',
      value: maxDayPlays > 0 ? maxDayPlays : null,
      valueLabel: maxDayPlays > 0 ? `${maxDayPlays} lượt` : '—',
      holders: busiestDayHolders,
    },
    {
      key: 'busiestMonth',
      title: 'Tháng sôi động nhất',
      value: maxMonthPlays > 0 ? maxMonthPlays : null,
      valueLabel: maxMonthPlays > 0 ? `${maxMonthPlays} lượt` : '—',
      holders: busiestMonthHolders,
    },
    {
      key: 'longestListeningStreak',
      title: 'Chuỗi ngày nghe liên tiếp dài nhất',
      value: maxLibStreak > 0 ? maxLibStreak : null,
      valueLabel: maxLibStreak > 0 ? `${maxLibStreak} ngày` : '—',
      holders: libStreakHolders,
    },
    {
      key: 'longestSession',
      title: 'Phiên nghe dài nhất',
      value: maxSessionSec > 0 ? maxSessionSec : null,
      valueLabel: maxSessionSec > 0 ? fmtHoursMin(maxSessionSec) : '—',
      holders: longestSessionHolders,
      basisNote: 'Gom phiên theo quy tắc khoảng nghỉ ≤ 30 phút giống Phiên nghe',
    },
    {
      key: 'mostSingleDaySongPlays',
      title: 'Bài nghe lặp nhiều nhất trong 1 ngày',
      value: maxSingleDaySong > 0 ? maxSingleDaySong : null,
      valueLabel: maxSingleDaySong > 0 ? `${maxSingleDaySong}x` : '—',
      holders: singleDaySongHolders,
    },
    {
      key: 'longestSongDayStreak',
      title: 'Chuỗi ngày liên tiếp của 1 bài hát',
      value: maxSongStreak > 0 ? maxSongStreak : null,
      valueLabel: maxSongStreak > 0 ? `${maxSongStreak} ngày` : '—',
      holders: songStreakHolders,
    },
    {
      key: 'mostMonthsAtNo1',
      title: 'Giữ ngôi #1 lâu nhất',
      value: maxNo1Months > 0 ? maxNo1Months : null,
      valueLabel: maxNo1Months > 0 ? `${maxNo1Months} tháng` : '—',
      holders: no1MonthsHolders,
    },
    {
      key: 'longestTop10Streak',
      title: 'Bám trụ Top 10 lâu nhất',
      value: maxTop10Streak > 0 ? maxTop10Streak : null,
      valueLabel: maxTop10Streak > 0 ? `${maxTop10Streak} tháng` : '—',
      holders: top10StreakHolders,
    },
    {
      key: 'highestDebutRank',
      title: 'Chào sân Top 100 cao nhất',
      value: Number.isFinite(bestDebutRank) ? bestDebutRank : null,
      valueLabel: Number.isFinite(bestDebutRank) ? `#${bestDebutRank}` : '—',
      holders: debutHolders,
      basisNote: 'Không tính kỳ đầu tiên mở sổ (kỳ gốc)',
    },
    {
      key: 'fastestToTop100',
      title: 'Vào Top 100 nhanh nhất',
      value: Number.isFinite(minDaysToTop100) ? minDaysToTop100 : null,
      valueLabel: Number.isFinite(minDaysToTop100) ? `${minDaysToTop100} ngày` : '—',
      holders: fastestTop100Holders,
      basisNote: 'Từ ngày thêm thư viện đến cuối tháng đầu tiên vào Top 100 (bỏ kỳ gốc)',
    },
    {
      key: 'longestTop10Track',
      title: 'Bài dài nhất từng vào Top 10',
      value: maxTop10Dur > 0 ? maxTop10Dur : null,
      valueLabel: maxTop10Dur > 0 ? fmtDurationMinSec(maxTop10Dur) : '—',
      holders: longestTop10Holders,
    },
    {
      key: 'oldestNo1Track',
      title: 'Bài phát hành lâu đời nhất từng #1',
      value: Number.isFinite(minNo1Year) ? minNo1Year : null,
      valueLabel: Number.isFinite(minNo1Year) ? String(minNo1Year) : '—',
      holders: oldestNo1Holders,
    },
    {
      key: 'longestWaitToNo1',
      title: 'Chờ lâu nhất đến #1',
      value: maxWaitDays >= 0 ? maxWaitDays : null,
      valueLabel: maxWaitDays >= 0 ? `${maxWaitDays} ngày` : '—',
      holders: longestWaitHolders,
      basisNote: 'Độ phân giải theo tháng (cuối tháng đầu đạt #1 trừ ngày thêm thư viện)',
    },
    {
      key: 'mostTop100ByArtistInPeriod',
      title: 'Nghệ sĩ chiếm nhiều vị trí Top 100 nhất',
      value: maxArtistTop100 > 0 ? maxArtistTop100 : null,
      valueLabel: maxArtistTop100 > 0 ? `${maxArtistTop100} bài` : '—',
      holders: artistTop100Holders,
    },
    {
      key: 'highestAlbumTop100Rate',
      title: 'Album có tỷ lệ vào Top 100 cao nhất',
      value: maxAlbumRate > 0 ? maxAlbumRate : null,
      valueLabel: maxAlbumRate > 0 ? `${maxAlbumRate}%` : '—',
      holders: albumRateHolders,
      basisNote: 'Album ≥4 bài · mẫu số theo tổng số bài hiện tại trong thư viện',
    },
    {
      key: 'mostArtistPlaysInDay',
      title: 'Nghệ sĩ nghe nhiều nhất trong 1 ngày',
      value: maxArtistDay > 0 ? maxArtistDay : null,
      valueLabel: maxArtistDay > 0 ? `${maxArtistDay} lượt` : '—',
      holders: artistDayHolders,
    },
    {
      key: 'mostArtistPlaysInMonth',
      title: 'Nghệ sĩ nghe nhiều nhất trong 1 tháng',
      value: maxArtistMonth > 0 ? maxArtistMonth : null,
      valueLabel: maxArtistMonth > 0 ? `${maxArtistMonth} lượt` : '—',
      holders: artistMonthHolders,
    },
    {
      key: 'longestArtistDayStreak',
      title: 'Chuỗi ngày liên tiếp của 1 nghệ sĩ',
      value: maxArtistStreak > 0 ? maxArtistStreak : null,
      valueLabel: maxArtistStreak > 0 ? `${maxArtistStreak} ngày` : '—',
      holders: artistStreakHolders,
    },
    {
      key: 'mostArtistTop10Songs',
      title: 'Nghệ sĩ có nhiều bài vào Top 10 nhất',
      value: maxArtistTop10 > 0 ? maxArtistTop10 : null,
      valueLabel: maxArtistTop10 > 0 ? `${maxArtistTop10} bài` : '—',
      holders: artistTop10Holders,
    },
    {
      key: 'mostArtistNo1Months',
      title: 'Nghệ sĩ có bài giữ #1 nhiều tháng nhất',
      value: maxArtistNo1 > 0 ? maxArtistNo1 : null,
      valueLabel: maxArtistNo1 > 0 ? `${maxArtistNo1} tháng` : '—',
      holders: artistNo1Holders,
    },
    {
      key: 'mostAlbumTop100InPeriod',
      title: 'Album có nhiều bài trong Top 100 nhất',
      value: maxAlbumTop100 > 0 ? maxAlbumTop100 : null,
      valueLabel: maxAlbumTop100 > 0 ? `${maxAlbumTop100} bài` : '—',
      holders: albumTop100Holders,
    },
    {
      key: 'mostAlbumPlaysInDay',
      title: 'Album nghe nhiều nhất trong 1 ngày',
      value: maxAlbumDay > 0 ? maxAlbumDay : null,
      valueLabel: maxAlbumDay > 0 ? `${maxAlbumDay} lượt` : '—',
      holders: albumDayHolders,
    },
    {
      key: 'longestComebackMonths',
      title: 'Trở lại sau nhiều tháng nhất',
      value: maxComebackMonths > 0 ? maxComebackMonths : null,
      valueLabel: maxComebackMonths > 0 ? `${maxComebackMonths} tháng` : '—',
      holders: comebackHolders,
      basisNote: 'Chỉ đếm các kỳ đầy đủ liên tục ngoài Top (>100); kỳ thiếu dữ liệu ngắt chuỗi',
    },
    {
      key: 'mostReEntries',
      title: 'Nhiều lần tái xuất nhất',
      value: maxReEntries > 0 ? maxReEntries : null,
      valueLabel: maxReEntries > 0 ? `${maxReEntries} lần` : '—',
      holders: reEntryHolders,
    },
    {
      key: 'biggestMonthlyJump',
      title: 'Tăng hạng lớn nhất (1 tháng)',
      value: maxJump > 0 ? maxJump : null,
      valueLabel: maxJump > 0 ? `+${maxJump} bậc` : '—',
      holders: jumpHolders,
      basisNote: 'Chỉ xét hai tháng liền kề đều biết hạng chính thức',
    },
    {
      key: 'biggestMonthlyDrop',
      title: 'Giảm hạng mạnh nhất (1 tháng)',
      value: maxDrop > 0 ? maxDrop : null,
      valueLabel: maxDrop > 0 ? `−${maxDrop} bậc` : '—',
      holders: dropHolders,
      basisNote: 'Chỉ xét hai tháng liền kề đều biết hạng chính thức',
    },
    {
      key: 'longestRankClimbStreak',
      title: 'Chuỗi tăng hạng liên tiếp dài nhất',
      value: maxClimbStreak > 0 ? maxClimbStreak : null,
      valueLabel: maxClimbStreak > 0 ? `${maxClimbStreak} tháng` : '—',
      holders: climbStreakHolders,
    },
    {
      key: 'mostVolatileChartPeriod',
      title: 'Kỳ BXH biến động mạnh nhất',
      value: maxVolatile > 0 ? maxVolatile : null,
      valueLabel: maxVolatile > 0 ? `${maxVolatile} bài mới` : '—',
      holders: volatileHolders,
      basisNote: 'Số bài mới vào hoặc tái xuất Top 100 so với tháng liền trước',
    },
    {
      key: 'mostMonthsInTop100',
      title: 'Bám trụ Top 100 nhiều kỳ nhất',
      value: maxTop100Months > 0 ? maxTop100Months : null,
      valueLabel: maxTop100Months > 0 ? `${maxTop100Months} kỳ` : '—',
      holders: top100MonthsHolders,
    },
  ];

  const byKey = Object.fromEntries(records.map(r => [r.key, r])) as Record<
    PersonalRecordKey,
    PersonalRecordItem
  >;

  return {
    formulaVersion: PERSONAL_RECORDS_FORMULA_VERSION,
    closedPeriodsCount: sortedPeriods.length,
    firstPeriod: sortedPeriods[0] || null,
    lastPeriod: sortedPeriods[sortedPeriods.length - 1] || null,
    records,
    byKey,
  };
}

export const MUSIC_STORY_TEMPLATE_VERSION = 'f84-music-story-v1';

export type StoryPeriodKind = 'month' | 'quarter' | 'year';

export interface StoryFact {
  id: string;
  metric: string;
  label: string;
  value: number;
  unit: string;
  from: string;
  to: string;
  entityIds: string[];
  denominator?: number;
  coverage?: number;
  revision: string;
  sourceRoute: { page: string; id?: string };
}

export interface StoryParagraph {
  text: string;
  factIds: string[];
}

export interface StoryHighlight {
  id: string;
  category: 'record' | 'topArtist' | 'shareShift' | 'comeback' | 'peakDay';
  title: string;
  detail: string;
  factId: string;
}

export interface StoryTrackItem {
  trackId: string;
  title: string;
  artist: string;
  plays: number;
}

export interface MusicStoryInput {
  periodKind: StoryPeriodKind;
  periodKey: string; // e.g. '2026-12', '2026-Q4', '2026'
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
  naturalEnd: string; // YYYY-MM-DD
  compareFrom: string | null;
  compareTo: string | null;
  revision: string;
  totalPlays: number;
  totalDurationSeconds: number;
  activeDays: number;
  distinctTracks: number;
  distinctArtists: number;
  compareTotalPlays: number;
  artists: Array<{ artist: string; plays: number }>;
  compareArtists: Array<{ artist: string; plays: number }>;
  topTracks: StoryTrackItem[];
  peakDay?: { date: string; plays: number } | null;
  topComeback?: { trackId: string; title: string; artist: string; gapDays: number; playDate: string } | null;
}

export interface MusicStoryResult {
  templateVersion: string;
  inputRevision: string;
  periodKind: StoryPeriodKind;
  periodKey: string;
  periodLabel: string;
  from: string;
  to: string;
  isProvisional: boolean;
  compareFrom: string | null;
  compareTo: string | null;
  title: string;
  paragraphs: StoryParagraph[];
  highlights: StoryHighlight[];
  facts: StoryFact[];
  representativeTracks: StoryTrackItem[];
}

export interface SavedMusicStory extends MusicStoryResult {
  id: string;
  savedAt: string;
  note?: string;
  deletedAt: string | null;
}

export interface SavedStoriesState {
  version: number;
  byId: Record<string, SavedMusicStory>;
}

function fmtShortDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : ymd;
}

function fmtHours(seconds: number): string {
  const h = Math.round((seconds / 3600) * 10) / 10;
  return h >= 1 ? `${h} giờ` : `${Math.round(seconds / 60)} phút`;
}

function periodSubject(kind: StoryPeriodKind, key: string): { noun: string; compareNoun: string; label: string } {
  if (kind === 'month') {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    const label = m ? `Tháng ${Number(m[2])}/${m[1]}` : key;
    return { noun: 'Tháng này', compareNoun: 'tháng trước', label };
  }
  if (kind === 'quarter') {
    const m = /^(\d{4})-Q([1-4])$/.exec(key);
    const label = m ? `Quý ${m[2]}/${m[1]}` : key;
    return { noun: 'Quý này', compareNoun: 'quý trước', label };
  }
  return { noun: `Năm ${key}`, compareNoun: 'năm trước', label: `Năm ${key}` };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function fmtPctPoints(pp: number): string {
  const abs = Math.abs(round1(pp));
  return Number.isInteger(abs) ? String(abs) : String(abs);
}

export function buildMusicStory(input: MusicStoryInput): MusicStoryResult {
  const { noun, compareNoun, label } = periodSubject(input.periodKind, input.periodKey);
  const isProvisional = input.to < input.naturalEnd;
  const hasCompare = Boolean(input.compareFrom && input.compareTo && input.compareTotalPlays > 0);
  const rev = input.revision || 'v0';

  const facts: StoryFact[] = [];
  const paragraphs: StoryParagraph[] = [];
  const highlights: StoryHighlight[] = [];

  const pushFact = (f: StoryFact) => {
    facts.push(f);
    return f.id;
  };

  if (input.totalPlays <= 0) {
    const emptyFactId = pushFact({
      id: `f:${input.periodKey}:total_plays`,
      metric: 'total_plays',
      label: 'Tổng lượt nghe',
      value: 0,
      unit: 'lượt',
      from: input.from,
      to: input.to,
      entityIds: [],
      revision: rev,
      sourceRoute: { page: 'dayReplay', id: 'calendar' },
    });
    paragraphs.push({
      text: `${label} chưa có lượt nghe nào được ghi nhận trong khoảng ${fmtShortDate(input.from)} – ${fmtShortDate(input.to)}.`,
      factIds: [emptyFactId],
    });
    return {
      templateVersion: MUSIC_STORY_TEMPLATE_VERSION,
      inputRevision: rev,
      periodKind: input.periodKind,
      periodKey: input.periodKey,
      periodLabel: label,
      from: input.from,
      to: input.to,
      isProvisional,
      compareFrom: input.compareFrom,
      compareTo: input.compareTo,
      title: isProvisional ? `${label} · Tạm tính đến ${fmtShortDate(input.to)}` : `Tổng kết ${label}`,
      paragraphs,
      highlights,
      facts,
      representativeTracks: [],
    };
  }

  // Fact 1: Total plays
  const totalFactId = pushFact({
    id: `f:${input.periodKey}:total_plays`,
    metric: 'total_plays',
    label: `Tổng lượt nghe (${input.totalPlays}x)`,
    value: input.totalPlays,
    unit: 'lượt',
    from: input.from,
    to: input.to,
    entityIds: [],
    revision: rev,
    sourceRoute: { page: 'dayReplay', id: 'calendar' },
  });

  // Sort artists deterministically
  const sortedArtists = [...input.artists].sort(
    (a, b) => b.plays - a.plays || a.artist.localeCompare(b.artist),
  );
  const compareArtistMap = new Map<string, number>();
  for (const a of input.compareArtists) {
    compareArtistMap.set(a.artist.trim().toLocaleLowerCase(), a.plays);
  }

  const topArtist = sortedArtists[0] || null;
  let leadSentence = `${noun} bạn nghe ${input.totalPlays} lượt.`;
  const para1Facts = [totalFactId];

  if (topArtist) {
    const pct = round1((topArtist.plays / input.totalPlays) * 100);
    const pctStr = Number.isInteger(pct) ? String(pct) : String(pct);
    const topArtistFactId = pushFact({
      id: `f:${input.periodKey}:top_artist`,
      metric: 'top_artist_share',
      label: `${topArtist.artist} (${topArtist.plays}x · ${pctStr}%)`,
      value: topArtist.plays,
      unit: 'lượt',
      from: input.from,
      to: input.to,
      entityIds: [topArtist.artist],
      denominator: input.totalPlays,
      revision: rev,
      sourceRoute: { page: 'artist', id: topArtist.artist },
    });
    para1Facts.push(topArtistFactId);

    let compClause = '';
    if (hasCompare) {
      const prevPlays = compareArtistMap.get(topArtist.artist.trim().toLocaleLowerCase()) || 0;
      if (prevPlays === 0) {
        compClause = `, mới xuất hiện so với ${compareNoun}`;
      } else {
        const prevPct = round1((prevPlays / input.compareTotalPlays) * 100);
        const ppDiff = round1(pct - prevPct);
        if (ppDiff > 0) {
          compClause = `, tăng ${fmtPctPoints(ppDiff)} điểm phần trăm so với ${compareNoun}`;
        } else if (ppDiff < 0) {
          compClause = `, giảm ${fmtPctPoints(ppDiff)} điểm phần trăm so với ${compareNoun}`;
        } else {
          compClause = `, giữ nguyên tỷ trọng so với ${compareNoun}`;
        }
      }
    }

    leadSentence = `${noun} bạn nghe ${input.totalPlays} lượt. ${topArtist.artist} chiếm ${topArtist.plays} lượt (${pctStr}%)${compClause}.`;

    highlights.push({
      id: `hl:topArtist:${topArtist.artist}`,
      category: 'topArtist',
      title: `Nghệ sĩ dẫn đầu: ${topArtist.artist}`,
      detail: `${topArtist.plays}/${input.totalPlays} lượt (${pctStr}%)${compClause}`,
      factId: topArtistFactId,
    });
  }

  paragraphs.push({ text: leadSentence, factIds: para1Facts });

  // Paragraph 2: Activity breadth & duration
  const breadthFactId = pushFact({
    id: `f:${input.periodKey}:breadth`,
    metric: 'listening_breadth',
    label: `${input.activeDays} ngày · ${input.distinctTracks} bài · ${input.distinctArtists} nghệ sĩ`,
    value: input.distinctTracks,
    unit: 'bài',
    from: input.from,
    to: input.to,
    entityIds: [],
    revision: rev,
    sourceRoute: { page: 'dayReplay', id: 'calendar' },
  });

  let breadthText = `Tổng thời lượng đạt ${fmtHours(input.totalDurationSeconds)} trải trên ${input.activeDays} ngày nghe, gồm ${input.distinctTracks} bài riêng biệt từ ${input.distinctArtists} nghệ sĩ.`;
  if (hasCompare) {
    const playDiff = input.totalPlays - input.compareTotalPlays;
    if (playDiff > 0) {
      breadthText += ` Tổng lượt tăng ${playDiff} lượt so với ${compareNoun} (${input.compareTotalPlays} lượt).`;
    } else if (playDiff < 0) {
      breadthText += ` Tổng lượt giảm ${Math.abs(playDiff)} lượt so với ${compareNoun} (${input.compareTotalPlays} lượt).`;
    }
  }
  paragraphs.push({ text: breadthText, factIds: [breadthFactId, totalFactId] });

  // Highlight: Largest share shift among non-lead artists (when comparison available)
  if (hasCompare && sortedArtists.length > 1) {
    let bestShift: { artist: string; pp: number; plays: number; pct: number } | null = null;
    for (const a of sortedArtists.slice(1, 15)) {
      const curPct = round1((a.plays / input.totalPlays) * 100);
      const prevPlays = compareArtistMap.get(a.artist.trim().toLocaleLowerCase()) || 0;
      const prevPct = round1((prevPlays / input.compareTotalPlays) * 100);
      const pp = round1(curPct - prevPct);
      if (Math.abs(pp) >= 2 && (!bestShift || Math.abs(pp) > Math.abs(bestShift.pp))) {
        bestShift = { artist: a.artist, pp, plays: a.plays, pct: curPct };
      }
    }
    if (bestShift) {
      const shiftFactId = pushFact({
        id: `f:${input.periodKey}:share_shift`,
        metric: 'artist_share_shift',
        label: `${bestShift.artist} (${bestShift.pp > 0 ? '+' : ''}${bestShift.pp} điểm %)`,
        value: bestShift.pp,
        unit: 'điểm phần trăm',
        from: input.from,
        to: input.to,
        entityIds: [bestShift.artist],
        denominator: input.totalPlays,
        revision: rev,
        sourceRoute: { page: 'artist', id: bestShift.artist },
      });
      highlights.push({
        id: `hl:shareShift:${bestShift.artist}`,
        category: 'shareShift',
        title: `Biến động tỷ trọng lớn nhất: ${bestShift.artist}`,
        detail: `${bestShift.pp > 0 ? 'Tăng' : 'Giảm'} ${fmtPctPoints(bestShift.pp)} điểm phần trăm (${bestShift.plays} lượt · ${bestShift.pct}%)`,
        factId: shiftFactId,
      });
    }
  }

  // Highlight & Paragraph 3: Comeback track (>=180 days gap) & Peak Day
  const para3Parts: string[] = [];
  const para3Facts: string[] = [];

  if (input.topComeback && input.topComeback.gapDays >= 180) {
    const cb = input.topComeback;
    const cbFactId = pushFact({
      id: `f:${input.periodKey}:comeback`,
      metric: 'comeback_gap_days',
      label: `${cb.title} (sau ${cb.gapDays} ngày)`,
      value: cb.gapDays,
      unit: 'ngày',
      from: input.from,
      to: input.to,
      entityIds: [cb.trackId],
      revision: rev,
      sourceRoute: { page: 'song', id: cb.trackId },
    });
    para3Facts.push(cbFactId);
    para3Parts.push(`Bài “${cb.title}” (${cb.artist}) quay lại vào ${fmtShortDate(cb.playDate)} sau ${cb.gapDays} ngày không phát.`);
    highlights.push({
      id: `hl:comeback:${cb.trackId}`,
      category: 'comeback',
      title: `Hồi sinh đáng chú ý: ${cb.title}`,
      detail: `${cb.artist} · trở lại sau ${cb.gapDays} ngày nghỉ (${fmtShortDate(cb.playDate)})`,
      factId: cbFactId,
    });
  }

  if (input.peakDay && input.peakDay.plays > 0) {
    const pd = input.peakDay;
    const peakFactId = pushFact({
      id: `f:${input.periodKey}:peak_day`,
      metric: 'peak_day_plays',
      label: `Ngày nghe nhiều nhất: ${fmtShortDate(pd.date)} (${pd.plays}x)`,
      value: pd.plays,
      unit: 'lượt',
      from: pd.date,
      to: pd.date,
      entityIds: [],
      revision: rev,
      sourceRoute: { page: 'dayReplay', id: pd.date },
    });
    para3Facts.push(peakFactId);
    para3Parts.push(`Ngày sôi động nhất là ${fmtShortDate(pd.date)} với ${pd.plays} lượt nghe.`);
    highlights.push({
      id: `hl:peakDay:${pd.date}`,
      category: 'peakDay',
      title: `Ngày sôi động nhất: ${fmtShortDate(pd.date)}`,
      detail: `${pd.plays} lượt phát trong ngày`,
      factId: peakFactId,
    });
  }

  if (para3Parts.length > 0) {
    paragraphs.push({ text: para3Parts.join(' '), factIds: para3Facts });
  }

  return {
    templateVersion: MUSIC_STORY_TEMPLATE_VERSION,
    inputRevision: rev,
    periodKind: input.periodKind,
    periodKey: input.periodKey,
    periodLabel: label,
    from: input.from,
    to: input.to,
    isProvisional,
    compareFrom: hasCompare ? input.compareFrom : null,
    compareTo: hasCompare ? input.compareTo : null,
    title: isProvisional ? `${label} · Tạm tính đến ${fmtShortDate(input.to)}` : `Câu chuyện ${label}`,
    paragraphs,
    highlights: highlights.slice(0, 5),
    facts,
    representativeTracks: input.topTracks.slice(0, 5),
  };
}

export function mergeSavedStoriesState(
  local: SavedStoriesState,
  remote: SavedStoriesState,
): SavedStoriesState {
  const merged: Record<string, SavedMusicStory> = {};
  const ids = new Set([
    ...Object.keys(local?.byId || {}),
    ...Object.keys(remote?.byId || {}),
  ]);
  for (const id of ids) {
    const l = local?.byId?.[id];
    const r = remote?.byId?.[id];
    if (l && !r) {
      merged[id] = l;
    } else if (!l && r) {
      merged[id] = r;
    } else if (l && r) {
      // Saved stories are immutable snapshots; prefer deleted tombstone or latest savedAt
      if (l.deletedAt && !r.deletedAt) merged[id] = l;
      else if (!l.deletedAt && r.deletedAt) merged[id] = r;
      else merged[id] = l.savedAt >= r.savedAt ? l : r;
    }
  }
  return { version: 1, byId: merged };
}

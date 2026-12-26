export interface PlaylistHealthTrackInput {
  id?: string;
  persistentId?: string;
  sourceIndex: number;
  title: string;
  artist: string;
  album?: string;
  image?: string;
  durationSeconds?: number;
  plays: number;
  lastPlayedSec?: number | null;
  dateAddedSec?: number | null;
  autoStars?: number | null;
  rankWeight?: number | null;
  disliked?: boolean;
  noRating?: boolean;
}

export interface PlaylistHealthItem extends PlaylistHealthTrackInput {
  sharePct?: number;
  dormantDays?: number | null;
  reasons: string[];
}

export interface PlaylistHealthReport {
  totalTracks: number;
  totalPlays: number;
  /** % of total playlist plays contributed by the top 20% (min 1, max 5) tracks. */
  topConcentrationPct: number;
  topCarrierCount: number;
  carriers: PlaylistHealthItem[];
  dormant: PlaylistHealthItem[];
  lowQuality: PlaylistHealthItem[];
}

const DORMANT_DAYS = 180;
const NEW_GRACE_DAYS = 30;

function formatWeightTag(w: number): string {
  if (Math.abs(w - 0.25) < 0.02) return 'Nghe kèm ¼';
  if (Math.abs(w - 0.5) < 0.02) return 'Nghe kèm ½';
  if (Math.abs(w - 0.75) < 0.02) return 'Nghe kèm ¾';
  return `Nghe kèm ${w}x`;
}

/**
 * Pure diagnostic analyzer for Playlist Health (Drift & Dead Weight).
 * - Carriers: top tracks by play count + share of total playlist plays.
 * - Dormant: tracks not played in > 180 days (or 0 plays and added > 30 days ago).
 * - Low Quality: disliked, rank_weight < 1 (Nghe kèm), or auto_stars <= 2 (skipping recently added < 30 days).
 */
export function analyzePlaylistHealth(
  tracks: readonly PlaylistHealthTrackInput[],
  nowSec = Math.floor(Date.now() / 1000),
): PlaylistHealthReport {
  const totalTracks = tracks.length;
  const totalPlays = tracks.reduce((s, t) => s + Math.max(0, Number(t.plays) || 0), 0);

  // 1. Carriers (sorted by plays desc)
  const sortedByPlays = [...tracks]
    .filter(t => (Number(t.plays) || 0) > 0)
    .sort((a, b) => (b.plays || 0) - (a.plays || 0) || a.sourceIndex - b.sourceIndex);

  const topCarrierCount = totalTracks > 0 ? Math.min(5, Math.max(1, Math.ceil(totalTracks * 0.2))) : 0;
  const topCarrierPlays = sortedByPlays.slice(0, topCarrierCount).reduce((s, t) => s + (t.plays || 0), 0);
  const topConcentrationPct = totalPlays > 0 ? Math.round((topCarrierPlays / totalPlays) * 100) : 0;

  const carriers: PlaylistHealthItem[] = sortedByPlays.slice(0, 10).map(t => ({
    ...t,
    sharePct: totalPlays > 0 ? Math.round(((t.plays || 0) / totalPlays) * 100) : 0,
    reasons: totalPlays > 0 ? [`${Math.round(((t.plays || 0) / totalPlays) * 100)}% lượt`] : [],
  }));

  // 2. Dormant (> 180 days since lastPlayed, or never played & added > 30 days ago)
  const dormant: PlaylistHealthItem[] = [];
  for (const t of tracks) {
    const addedDays = t.dateAddedSec && t.dateAddedSec > 0 ? (nowSec - t.dateAddedSec) / 86400 : null;
    const isRecentlyAdded = addedDays !== null && addedDays < NEW_GRACE_DAYS;
    if (t.lastPlayedSec && t.lastPlayedSec > 0) {
      const days = Math.floor((nowSec - t.lastPlayedSec) / 86400);
      if (days >= DORMANT_DAYS) {
        dormant.push({
          ...t,
          dormantDays: days,
          reasons: [`${days >= 365 ? `${Math.floor(days / 365)} năm` : `${Math.floor(days / 30)} tháng`} chưa nghe`],
        });
      }
    } else if ((t.plays || 0) === 0 && !isRecentlyAdded) {
      dormant.push({
        ...t,
        dormantDays: null,
        reasons: ['Chưa có lượt nghe'],
      });
    }
  }
  dormant.sort((a, b) => {
    if (a.dormantDays == null && b.dormantDays != null) return -1;
    if (a.dormantDays != null && b.dormantDays == null) return 1;
    return (b.dormantDays || 0) - (a.dormantDays || 0) || a.sourceIndex - b.sourceIndex;
  });

  // 3. Flagged / Attention (Disliked or Nghe kèm rank_weight < 1; never flag 1★/2★)
  const lowQuality: PlaylistHealthItem[] = [];
  for (const t of tracks) {
    const reasons: string[] = [];
    if (t.disliked) reasons.push('Disliked');
    if (typeof t.rankWeight === 'number' && Number.isFinite(t.rankWeight) && t.rankWeight > 0 && t.rankWeight < 1) {
      reasons.push(formatWeightTag(t.rankWeight));
    }
    if (reasons.length) {
      lowQuality.push({ ...t, reasons });
    }
  }

  return {
    totalTracks,
    totalPlays,
    topConcentrationPct,
    topCarrierCount,
    carriers,
    dormant,
    lowQuality,
  };
}

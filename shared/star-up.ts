export type StarUpPlaylistSnapshot = {
  exportedAt?: string | null;
  playlists: Array<{ name: string; items: string[] }>;
  tracks: Record<string, { persistentId?: string | null }>;
};

export type StarUpRow = {
  track_id: string;
  title: string;
  artist: string;
  album: string | null;
  duration_s: number;
  date_added: string | null;
  current_stars: number;
  lastfm_plays: number;
  lastfm_hours: number;
  baseline_plays: number;
  total_plays: number;
  total_hours: number;
  target_stars: number;
};

export type StarUpCandidateInput = Omit<StarUpRow, "target_stars" | "baseline_plays" | "total_plays" | "total_hours"> & {
  baseline_plays?: number;
  comments?: string | null;
  album_artist?: string | null;
  track_artist?: string | null;
  apple_pid?: string | null;
  library_metadata?: string | null;
  stop_rating?: boolean;
  archived_playlist?: boolean;
  best_songs?: boolean;
  downgrade_lv1?: boolean;
  downgrade_lv2?: boolean;
  suggest_less?: boolean;
};

type Tier = { stars: number; hours: [number, number]; plays: [number, number] };
const tier = (stars: number, h: number, end: number, plays = h * 10, playsEnd = end * 10): Tier =>
  ({ stars, hours: [h, end], plays: [plays, playsEnd] });
const BEST = [tier(5, 12, 15), tier(4, 11, 12), tier(4, 9, 11), tier(3, 8, 9), tier(3, 6, 8), tier(2, 4, 5)];
const MATURE = [tier(5, 10, 15), tier(4, 7, 8, 78, 80), tier(3, 5, 6), tier(2, 3, 4)];
const YOUNG = [tier(5, 8, Infinity), tier(4, 6, 7), tier(3, 4, 5), tier(2, 2, 3)];
const NEW = [tier(4, 5, Infinity), tier(3, 3, 5), tier(2, 2, 3)];

function monthsBefore(asOf: string, months: number) {
  const date = new Date(asOf.slice(0, 10) + "T00:00:00Z");
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, end));
  return date.toISOString().slice(0, 10);
}

/** Match rule playlists by persistent ID, never by an ambiguous song title. */
export function applyStarUpPlaylists(
  rows: StarUpCandidateInput[],
  snapshot: StarUpPlaylistSnapshot | null,
): StarUpCandidateInput[] {
  if (!snapshot) return rows;
  const sets = new Map<string, Set<string>>();
  for (const playlist of snapshot.playlists) {
    const name = playlist.name.trim().toLowerCase();
    const set = sets.get(name) || new Set<string>();
    for (const id of playlist.items) {
      const pid = snapshot.tracks[id]?.persistentId;
      if (pid) set.add(pid);
    }
    sets.set(name, set);
  }
  return rows.map(row => {
    const has = (name: string) => !!row.apple_pid && !!sets.get(name)?.has(row.apple_pid);
    return {
      ...row,
      stop_rating: has("rating: stop rating"),
      archived_playlist: has("archive"),
      best_songs: has("rating: best songs"),
      downgrade_lv1: has("rating: downgrade lv1"),
      downgrade_lv2: has("rating: downgrade lv2"),
    };
  });
}

/** Pure Star Up rule engine shared by Worker and local-first clients. */
export function findStarUpCandidates(rows: StarUpCandidateInput[], asOf: string): StarUpRow[] {
  return rows.flatMap(row => {
    if (!row.track_id || !row.title || !row.artist
      || /archive/i.test(`${row.title} ${row.album || ""} ${row.comments || ""}`)
      || /\bstop rating\b/i.test(row.comments || "") || row.stop_rating || row.archived_playlist) return [];
    const lastfmPlays = Math.max(0, Number(row.lastfm_plays) || 0);
    const lastfmHours = Math.max(0, Number(row.lastfm_hours) || 0);
    const baseline = Math.max(0, Number(row.baseline_plays) || 0);
    const plays = baseline + lastfmPlays;
    const hours = baseline * (Number(row.duration_s) || 0) / 3600 + lastfmHours;
    const short = Number(row.duration_s) > 0 && Number(row.duration_s) < 360;
    const current = Math.max(0, Math.min(5, Math.round(Number(row.current_stars) || 0)));
    const artist = row.album_artist || row.artist;
    const specialArtist = /wintersun|mono|no clear mind/i.test(artist);
    const bestArtist = specialArtist && (short ? plays >= 50 : hours >= 5);
    let suggestLess = row.suggest_less;
    if (suggestLess === undefined && row.library_metadata) {
      try {
        const metadata = JSON.parse(row.library_metadata);
        if (typeof metadata.disliked === "boolean") suggestLess = metadata.disliked;
      } catch {}
    }
    let tiers: Tier[] = [];
    if (row.best_songs || row.downgrade_lv2 || bestArtist || suggestLess === true) tiers = BEST;
    else {
      if ((specialArtist || /nights of wonder/i.test(row.album || "")) && (short ? plays >= 50 : hours >= 5)) return [];
      const added = row.date_added?.slice(0, 10);
      const old = /old/i.test(row.comments || "");
      const upgrade = /upgrade/i.test(row.comments || "");
      const age = added ? Math.floor((Date.parse(asOf.slice(0, 10)) - Date.parse(added)) / 86400000) : Infinity;
      if (added && added > monthsBefore(asOf, 1) && !old) tiers.push(...NEW);
      if (((added && added > monthsBefore(asOf, 3) && age > 28) || upgrade) && !old) tiers.push(...YOUNG);
      if ((!added || added < monthsBefore(asOf, 3) || old || row.downgrade_lv1)
        && !/no clear/i.test(row.track_artist || row.artist)
        && !/nights of wonder/i.test(row.album || "")) tiers.push(...MATURE);
    }
    const target = tiers.reduce((best, candidate) => {
      const [from, to] = short ? candidate.plays : candidate.hours;
      const value = short ? plays : hours;
      return value >= from && value < to && candidate.stars > current
        ? Math.max(best, candidate.stars) : best;
    }, 0);
    if (!target) return [];
    return [{
      ...row,
      duration_s: Number(row.duration_s) || 0,
      current_stars: current,
      lastfm_plays: lastfmPlays,
      lastfm_hours: lastfmHours,
      baseline_plays: baseline,
      total_plays: plays,
      total_hours: hours,
      target_stars: target,
    }];
  }).sort((a, b) => b.target_stars - a.target_stars
    || b.total_hours - a.total_hours
    || b.total_plays - a.total_plays
    || a.title.localeCompare(b.title, "vi"));
}

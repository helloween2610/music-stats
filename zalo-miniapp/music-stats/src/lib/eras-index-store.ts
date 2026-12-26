import { useEffect, useState } from 'react';
import { getFresh, getSavedData } from './api';
import { canonicalAlbum } from './album-groups';
import { vnToday } from './fmt';
import {
  buildEraMonthsFromCumulativeArtistHistory,
  computeCachedMusicalEras,
  computeCachedWeeklyMusicalEras,
  ERA_ALGORITHM_VERSION,
  ERA_WEEKLY_ALGORITHM_VERSION,
  type EraMonthInput,
  type EraWeekInput,
  type MusicalErasResult,
} from './musical-eras';

export interface LoadedErasData {
  weeks: EraWeekInput[];
  months: EraMonthInput[];
  result: MusicalErasResult;
  usedFallback: boolean;
}

export interface ArtistEraBadge {
  id: string;
  eraNumber: number;
  period: string;
  isCoHeadliner: boolean;
  ongoing: boolean;
}

export interface AlbumEraBadge {
  id: string;
  eraNumber: number;
  artist: string;
  album: string;
  period: string;
  ongoing: boolean;
}

const STORAGE_KEY = 'stats-eras-index-v4';
const TTL_MS = 10 * 60_000;

let memCache: { at: number; data: LoadedErasData } | null = null;
let inFlight: Promise<LoadedErasData> | null = null;

function buildLoadedData(weeks: EraWeekInput[], months: EraMonthInput[], usedFallback: boolean): LoadedErasData {
  const useWeekly = weeks.length > 0;
  const cacheKey = useWeekly
    ? `${ERA_WEEKLY_ALGORITHM_VERSION}:${weeks[0]?.startDate || weeks[0]?.week || ''}:${weeks[weeks.length - 1]?.endDate || weeks[weeks.length - 1]?.week || ''}:${weeks.length}:${weeks.reduce((s, w) => s + Math.round(w.totalPlays || 0), 0)}`
    : `${ERA_ALGORITHM_VERSION}:${months[0]?.month || ''}:${months[months.length - 1]?.month || ''}:${months.length}:${months.reduce((s, m) => s + Math.round(m.totalPlays || 0), 0)}`;
  const result = useWeekly
    ? computeCachedWeeklyMusicalEras(cacheKey, weeks)
    : computeCachedMusicalEras(cacheKey, months);
  return { weeks, months, result, usedFallback };
}

function readLocalCache(): LoadedErasData | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (!Array.isArray(parsed.weeks) && !Array.isArray(parsed.months))) return null;
    return buildLoadedData(
      Array.isArray(parsed.weeks) ? parsed.weeks : [],
      Array.isArray(parsed.months) ? parsed.months : [],
      !!parsed.usedFallback,
    );
  } catch {
    return null;
  }
}

export async function loadSharedMusicalEras(force = false): Promise<LoadedErasData> {
  const now = Date.now();
  if (!force && memCache && now - memCache.at < TTL_MS) return memCache.data;
  if (!force && inFlight) return inFlight;

  const task = (async () => {
    try {
      const res = await getFresh('/history/eras-input?v=4');
      if (Array.isArray(res?.weeks) || Array.isArray(res?.months)) {
        const weeks = Array.isArray(res?.weeks) ? res.weeks : [];
        const months = Array.isArray(res?.months) ? res.months : [];
        const built = buildLoadedData(weeks, months, false);
        memCache = { at: Date.now(), data: built };
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ weeks, months, usedFallback: false })); } catch {}
        return built;
      }
    } catch {
      // Fallback to localStorage or cumulative artist history
    }

    const cached = readLocalCache();
    if (cached) {
      memCache = { at: Date.now(), data: cached };
      return cached;
    }

    const currentMonth = vnToday().slice(0, 7);
    const [ahist, daily] = await Promise.all([
      getSavedData('/history/artists?top=300&months=60').catch(() => null),
      getSavedData('/daily').catch(() => null),
    ]);
    const months = buildEraMonthsFromCumulativeArtistHistory(ahist, daily, currentMonth);
    const built = buildLoadedData([], months, true);
    memCache = { at: Date.now(), data: built };
    return built;
  })();

  inFlight = task;
  try {
    return await task;
  } finally {
    if (inFlight === task) inFlight = null;
  }
}

export function useSharedMusicalEras() {
  const [data, setData] = useState<LoadedErasData | null>(() => memCache?.data || readLocalCache());
  const [loading, setLoading] = useState(!data);

  useEffect(() => {
    let cancelled = false;
    void loadSharedMusicalEras().then(loaded => {
      if (cancelled) return;
      setData(loaded);
      setLoading(false);
    }).catch(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  return { data, loading };
}

function periodOfLabel(defaultLabel: string): string {
  return defaultLabel.includes(' · ') ? defaultLabel.split(' · ').slice(1).join(' · ') : defaultLabel;
}

export function findArtistEraBadges(data: LoadedErasData | null, artistName?: string): ArtistEraBadge[] {
  const key = artistName?.trim().toLowerCase() || '';
  if (!data || !key) return [];
  const out: ArtistEraBadge[] = [];

  const legacyRootsArtists = [
    'stratovarius',
    'helloween',
    'rhapsody',
    'kamelot',
    'skid row',
    "guns n' roses",
    'savatage',
    'sentenced',
    'tcs',
  ];
  if (legacyRootsArtists.includes(key)) {
    out.push({
      id: 'era-legacy-roots-2005-2010',
      eraNumber: 1,
      period: '2000–2010',
      isCoHeadliner: true,
      ongoing: false,
    });
  }

  const legacyGenesisArtists = [
    'led zeppelin',
    'pink floyd',
    'queen',
    'buc tuong',
    'ozzy osbourne',
    'estatic fear',
    'haggard',
    'ensiferum',
    'wintersun',
  ];
  if (legacyGenesisArtists.includes(key)) {
    out.push({
      id: 'era-legacy-genesis-2010-2020',
      eraNumber: 2,
      period: '2010–2020',
      isCoHeadliner: true,
      ongoing: false,
    });
  }

  const legacyOriginArtists = [
    'sopor aeternus',
    'metallica',
    'helloween',
    'buckethead',
    'scorpions',
    'a.a.williams',
  ];
  if (legacyOriginArtists.includes(key)) {
    out.push({
      id: 'era-legacy-origin-2020',
      eraNumber: 3,
      period: '2020–2023',
      isCoHeadliner: true,
      ongoing: false,
    });
  }

  if (key === 'mono') {
    const earliest = data.weeks[0]?.startDate || data.months[0]?.month || '2024-12';
    out.push({
      id: 'era-legacy-mono-2021-2024',
      eraNumber: 4,
      period: earliest < '2024-06' ? '2020–03/24' : '2020–T12/24',
      isCoHeadliner: false,
      ongoing: false,
    });
  }

  if (key === 'no clear mind' || key === 'i am no hero') {
    const earliest = data.weeks[0]?.startDate || data.months[0]?.month || '2024-12';
    out.push({
      id: 'era-legacy-postrock-2022-2024',
      eraNumber: 5,
      period: earliest < '2024-06' ? '2020–03/24' : '2020–T12/24',
      isCoHeadliner: true,
      ongoing: false,
    });
  }

  if (key === 'týr') {
    out.push({
      id: 'era-tyr-2024',
      eraNumber: 6,
      period: '03/24–13/5/24',
      isCoHeadliner: false,
      ongoing: false,
    });
  }

  for (const seg of data.result.segments) {
    if (seg.kind !== 'era') continue;
    const lead = seg.topArtists[0];
    const second = seg.topArtists[1];
    const eraNumber = (seg.eraNumber || 0) + 6;
    if (lead?.artist?.trim().toLowerCase() === key) {
      out.push({
        id: seg.id,
        eraNumber,
        period: periodOfLabel(seg.defaultLabel),
        isCoHeadliner: false,
        ongoing: !!seg.ongoing,
      });
      continue;
    }
    if (
      second?.artist?.trim().toLowerCase() === key &&
      (lead?.durationSeconds || 0) > 0 &&
      (second.durationSeconds || 0) > 0 &&
      Math.abs((lead.durationSeconds || 0) - (second.durationSeconds || 0)) <= 3 * 3600
    ) {
      out.push({
        id: seg.id,
        eraNumber,
        period: periodOfLabel(seg.defaultLabel),
        isCoHeadliner: true,
        ongoing: !!seg.ongoing,
      });
    }
  }
  return out;
}

export function findAlbumEraBadges(
  data: LoadedErasData | null,
  artistName?: string,
  albumName?: string,
): AlbumEraBadge[] {
  const artistKey = artistName?.trim().toLowerCase() || '';
  const albumCanon = albumName ? canonicalAlbum(artistName || '', albumName).trim().toLowerCase() : '';
  const albumRaw = albumName?.trim().toLowerCase() || '';
  if (!data || !artistKey || !albumRaw) return [];

  const out: AlbumEraBadge[] = [];
  for (const seg of data.result.segments) {
    if (seg.kind !== 'era') continue;
    const lead = seg.topArtists[0]?.artist?.trim().toLowerCase() || '';
    const second = seg.topArtists[1];
    const isCo =
      second?.artist?.trim().toLowerCase() === artistKey &&
      (seg.topArtists[0]?.durationSeconds || 0) > 0 &&
      (second.durationSeconds || 0) > 0 &&
      Math.abs((seg.topArtists[0].durationSeconds || 0) - (second.durationSeconds || 0)) <= 3 * 3600;
    if (lead !== artistKey && !isCo) continue;

    const topAl = seg.topAlbums
      .filter(a => a.artist?.trim().toLowerCase() === artistKey && a.album?.trim())
      .sort((a, b) => (b.plays - a.plays) || (b.durationSeconds - a.durationSeconds))[0];
    if (!topAl) continue;
    const topRaw = topAl.album.trim().toLowerCase();
    const topCanon = canonicalAlbum(topAl.artist, topAl.album).trim().toLowerCase();
    if (topRaw === albumRaw || topCanon === albumCanon) {
      out.push({
        id: seg.id,
        eraNumber: (seg.eraNumber || 0) + 6,
        artist: topAl.artist,
        album: topAl.album,
        period: periodOfLabel(seg.defaultLabel),
        ongoing: !!seg.ongoing,
      });
    }
  }
  return out;
}

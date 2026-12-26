export const MUSIC_WORLD_MAP_FORMULA_VERSION = 'f92-music-world-map-v1';

export type WorldMapMetric =
  | 'plays'
  | 'artists'
  | 'tracks'
  | 'duration'
  | 'fiveStar'
  | 'affinity';

export interface WorldCountryMeta {
  code: string; // ISO 3166-1 alpha-2 uppercase
  nameVi: string;
  nameEn: string;
  flag: string;
}

export const WORLD_COUNTRIES: WorldCountryMeta[] = [
  { code: 'FI', nameVi: 'Phần Lan', nameEn: 'Finland', flag: '🇫🇮' },
  { code: 'SE', nameVi: 'Thụy Điển', nameEn: 'Sweden', flag: '🇸🇪' },
  { code: 'NO', nameVi: 'Na Uy', nameEn: 'Norway', flag: '🇳🇴' },
  { code: 'DK', nameVi: 'Đan Mạch', nameEn: 'Denmark', flag: '🇩🇰' },
  { code: 'IS', nameVi: 'Iceland', nameEn: 'Iceland', flag: '🇮🇸' },
  { code: 'DE', nameVi: 'Đức', nameEn: 'Germany', flag: '🇩🇪' },
  { code: 'NL', nameVi: 'Hà Lan', nameEn: 'Netherlands', flag: '🇳🇱' },
  { code: 'BE', nameVi: 'Bỉ', nameEn: 'Belgium', flag: '🇧🇪' },
  { code: 'GB', nameVi: 'Anh', nameEn: 'United Kingdom', flag: '🇬🇧' },
  { code: 'IE', nameVi: 'Ireland', nameEn: 'Ireland', flag: '🇮🇪' },
  { code: 'FR', nameVi: 'Pháp', nameEn: 'France', flag: '🇫🇷' },
  { code: 'IT', nameVi: 'Ý', nameEn: 'Italy', flag: '🇮🇹' },
  { code: 'ES', nameVi: 'Tây Ban Nha', nameEn: 'Spain', flag: '🇪🇸' },
  { code: 'PT', nameVi: 'Bồ Đào Nha', nameEn: 'Portugal', flag: '🇵🇹' },
  { code: 'CH', nameVi: 'Thụy Sĩ', nameEn: 'Switzerland', flag: '🇨🇭' },
  { code: 'AT', nameVi: 'Áo', nameEn: 'Austria', flag: '🇦🇹' },
  { code: 'PL', nameVi: 'Ba Lan', nameEn: 'Poland', flag: '🇵🇱' },
  { code: 'CZ', nameVi: 'Séc', nameEn: 'Czechia', flag: '🇨🇿' },
  { code: 'HU', nameVi: 'Hungary', nameEn: 'Hungary', flag: '🇭🇺' },
  { code: 'RO', nameVi: 'Romania', nameEn: 'Romania', flag: '🇷🇴' },
  { code: 'GR', nameVi: 'Hy Lạp', nameEn: 'Greece', flag: '🇬🇷' },
  { code: 'UA', nameVi: 'Ukraine', nameEn: 'Ukraine', flag: '🇺🇦' },
  { code: 'RU', nameVi: 'Nga', nameEn: 'Russia', flag: '🇷🇺' },
  { code: 'TR', nameVi: 'Thổ Nhĩ Kỳ', nameEn: 'Turkey', flag: '🇹🇷' },
  { code: 'IL', nameVi: 'Israel', nameEn: 'Israel', flag: '🇮🇱' },
  { code: 'US', nameVi: 'Hoa Kỳ', nameEn: 'United States', flag: '🇺🇸' },
  { code: 'CA', nameVi: 'Canada', nameEn: 'Canada', flag: '🇨🇦' },
  { code: 'MX', nameVi: 'Mexico', nameEn: 'Mexico', flag: '🇲🇽' },
  { code: 'BR', nameVi: 'Brazil', nameEn: 'Brazil', flag: '🇧🇷' },
  { code: 'AR', nameVi: 'Argentina', nameEn: 'Argentina', flag: '🇦🇷' },
  { code: 'CL', nameVi: 'Chile', nameEn: 'Chile', flag: '🇨🇱' },
  { code: 'CO', nameVi: 'Colombia', nameEn: 'Colombia', flag: '🇨🇴' },
  { code: 'PE', nameVi: 'Peru', nameEn: 'Peru', flag: '🇵🇪' },
  { code: 'VN', nameVi: 'Việt Nam', nameEn: 'Vietnam', flag: '🇻🇳' },
  { code: 'JP', nameVi: 'Nhật Bản', nameEn: 'Japan', flag: '🇯🇵' },
  { code: 'KR', nameVi: 'Hàn Quốc', nameEn: 'South Korea', flag: '🇰🇷' },
  { code: 'CN', nameVi: 'Trung Quốc', nameEn: 'China', flag: '🇨🇳' },
  { code: 'TW', nameVi: 'Đài Loan', nameEn: 'Taiwan', flag: '🇹🇼' },
  { code: 'HK', nameVi: 'Hồng Kông', nameEn: 'Hong Kong', flag: '🇭🇰' },
  { code: 'TH', nameVi: 'Thái Lan', nameEn: 'Thailand', flag: '🇹🇭' },
  { code: 'ID', nameVi: 'Indonesia', nameEn: 'Indonesia', flag: '🇮🇩' },
  { code: 'PH', nameVi: 'Philippines', nameEn: 'Philippines', flag: '🇵🇭' },
  { code: 'SG', nameVi: 'Singapore', nameEn: 'Singapore', flag: '🇸🇬' },
  { code: 'MY', nameVi: 'Malaysia', nameEn: 'Malaysia', flag: '🇲🇾' },
  { code: 'IN', nameVi: 'Ấn Độ', nameEn: 'India', flag: '🇮🇳' },
  { code: 'MN', nameVi: 'Mông Cổ', nameEn: 'Mongolia', flag: '🇲🇳' },
  { code: 'AU', nameVi: 'Úc', nameEn: 'Australia', flag: '🇦🇺' },
  { code: 'NZ', nameVi: 'New Zealand', nameEn: 'New Zealand', flag: '🇳🇿' },
  { code: 'ZA', nameVi: 'Nam Phi', nameEn: 'South Africa', flag: '🇿🇦' },
  { code: 'EG', nameVi: 'Ai Cập', nameEn: 'Egypt', flag: '🇪🇬' },
  { code: 'MA', nameVi: 'Ma-rốc', nameEn: 'Morocco', flag: '🇲🇦' },
  { code: 'NG', nameVi: 'Nigeria', nameEn: 'Nigeria', flag: '🇳🇬' },
  { code: 'EE', nameVi: 'Estonia', nameEn: 'Estonia', flag: '🇪🇪' },
  { code: 'LV', nameVi: 'Latvia', nameEn: 'Latvia', flag: '🇱🇻' },
  { code: 'LT', nameVi: 'Litva', nameEn: 'Lithuania', flag: '🇱🇹' },
  { code: 'SK', nameVi: 'Slovakia', nameEn: 'Slovakia', flag: '🇸🇰' },
  { code: 'SI', nameVi: 'Slovenia', nameEn: 'Slovenia', flag: '🇸🇮' },
  { code: 'HR', nameVi: 'Croatia', nameEn: 'Croatia', flag: '🇭🇷' },
  { code: 'RS', nameVi: 'Serbia', nameEn: 'Serbia', flag: '🇷🇸' },
  { code: 'BG', nameVi: 'Bulgaria', nameEn: 'Bulgaria', flag: '🇧🇬' },
  { code: 'FO', nameVi: 'Quần đảo Faroe', nameEn: 'Faroe Islands', flag: '🇫🇴' },
  { code: 'AD', nameVi: 'Andorra', nameEn: 'Andorra', flag: '🇦🇩' },
  { code: 'LU', nameVi: 'Luxembourg', nameEn: 'Luxembourg', flag: '🇱🇺' },
  { code: 'BY', nameVi: 'Belarus', nameEn: 'Belarus', flag: '🇧🇾' },
];

export const WORLD_COUNTRY_BY_CODE: Record<string, WorldCountryMeta> = Object.fromEntries(
  WORLD_COUNTRIES.map(c => [c.code, c]),
);

export function normalizeCountryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return null;
  return code;
}

export function normalizeArtistKey(artist: string): string {
  return String(artist || '').trim().toLocaleLowerCase();
}

export interface ArtistCountryRecord {
  artist: string;
  countryCode: string | null; // ISO alpha-2 or null (Chưa xác định)
  source: 'manual' | 'metadata';
  updatedAt: string;
  isManual: boolean;
}

export interface ArtistCountriesState {
  version: number;
  byArtist: Record<string, ArtistCountryRecord>; // keyed by normalizeArtistKey(artist)
}

/**
 * Merges local & remote ArtistCountriesState.
 * Manual edits (`isManual: true`) always win over non-manual metadata;
 * when both have the same manual priority, latest `updatedAt` wins.
 */
export function mergeArtistCountriesState(
  local: ArtistCountriesState,
  remote: ArtistCountriesState,
): ArtistCountriesState {
  const merged: Record<string, ArtistCountryRecord> = {};
  const keys = new Set([
    ...Object.keys(local?.byArtist || {}),
    ...Object.keys(remote?.byArtist || {}),
  ]);
  for (const key of keys) {
    const l = local?.byArtist?.[key];
    const r = remote?.byArtist?.[key];
    if (l && !r) {
      merged[key] = l;
      continue;
    }
    if (!l && r) {
      merged[key] = r;
      continue;
    }
    if (!l || !r) continue;
    if (l.isManual !== r.isManual) {
      merged[key] = l.isManual ? l : r;
    } else {
      merged[key] = l.updatedAt >= r.updatedAt ? l : r;
    }
  }
  return { version: 1, byArtist: merged };
}

export interface WorldMapArtistInput {
  artist: string;
  plays: number;
  durationSeconds: number;
  trackCount: number;
  fiveStarCount: number;
  affinitySum?: number; // sum of eligible track affinity scores for this artist
  affinitySampleCount?: number; // count of eligible tracks for this artist
}

export interface WorldMapCountryBucket {
  code: string;
  nameVi: string;
  nameEn: string;
  flag: string;
  plays: number;
  durationSeconds: number;
  artistCount: number;
  trackCount: number;
  fiveStarCount: number;
  avgAffinity: number | null;
  affinitySampleCount: number;
  artists: WorldMapArtistInput[];
}

export interface WorldMapUnknownBucket {
  plays: number;
  durationSeconds: number;
  artistCount: number;
  trackCount: number;
  fiveStarCount: number;
  avgAffinity: number | null;
  affinitySampleCount: number;
  artists: WorldMapArtistInput[];
}

export interface MusicWorldMapResult {
  formulaVersion: string;
  metric: WorldMapMetric;
  totalPlays: number;
  knownPlays: number;
  unknownPlays: number;
  coveragePct: number;
  totalArtists: number;
  knownArtists: number;
  unknownArtists: number;
  countries: WorldMapCountryBucket[];
  unknown: WorldMapUnknownBucket;
  maxMetricValue: number;
}

export function countryMetricValue(bucket: WorldMapCountryBucket, metric: WorldMapMetric): number {
  switch (metric) {
    case 'plays':
      return bucket.plays;
    case 'artists':
      return bucket.artistCount;
    case 'tracks':
      return bucket.trackCount;
    case 'duration':
      return bucket.durationSeconds;
    case 'fiveStar':
      return bucket.fiveStarCount;
    case 'affinity':
      return bucket.avgAffinity ?? 0;
  }
}

export function buildMusicWorldMap(
  artists: WorldMapArtistInput[],
  countryState: ArtistCountriesState,
  metric: WorldMapMetric = 'plays',
): MusicWorldMapResult {
  const byCode = new Map<
    string,
    {
      plays: number;
      durationSeconds: number;
      trackCount: number;
      fiveStarCount: number;
      affinitySum: number;
      affinitySampleCount: number;
      artists: WorldMapArtistInput[];
    }
  >();

  const unknownAcc = {
    plays: 0,
    durationSeconds: 0,
    trackCount: 0,
    fiveStarCount: 0,
    affinitySum: 0,
    affinitySampleCount: 0,
    artists: [] as WorldMapArtistInput[],
  };

  let totalPlays = 0;
  let knownPlays = 0;
  let knownArtists = 0;

  for (const row of artists) {
    if (!row || !row.artist) continue;
    const plays = Math.max(0, Number(row.plays || 0));
    const dur = Math.max(0, Number(row.durationSeconds || 0));
    const tracks = Math.max(0, Number(row.trackCount || 0));
    const fiveStar = Math.max(0, Number(row.fiveStarCount || 0));
    const affSum = Math.max(0, Number(row.affinitySum || 0));
    const affCnt = Math.max(0, Number(row.affinitySampleCount || 0));

    totalPlays += plays;

    const key = normalizeArtistKey(row.artist);
    const rec = countryState?.byArtist?.[key];
    const code = rec ? normalizeCountryCode(rec.countryCode) : null;

    if (!code) {
      unknownAcc.plays += plays;
      unknownAcc.durationSeconds += dur;
      unknownAcc.trackCount += tracks;
      unknownAcc.fiveStarCount += fiveStar;
      unknownAcc.affinitySum += affSum;
      unknownAcc.affinitySampleCount += affCnt;
      unknownAcc.artists.push(row);
      continue;
    }

    knownPlays += plays;
    knownArtists += 1;

    let acc = byCode.get(code);
    if (!acc) {
      acc = {
        plays: 0,
        durationSeconds: 0,
        trackCount: 0,
        fiveStarCount: 0,
        affinitySum: 0,
        affinitySampleCount: 0,
        artists: [],
      };
      byCode.set(code, acc);
    }
    acc.plays += plays;
    acc.durationSeconds += dur;
    acc.trackCount += tracks;
    acc.fiveStarCount += fiveStar;
    acc.affinitySum += affSum;
    acc.affinitySampleCount += affCnt;
    acc.artists.push(row);
  }

  const countries: WorldMapCountryBucket[] = [];
  for (const [code, acc] of byCode.entries()) {
    const meta = WORLD_COUNTRY_BY_CODE[code] || {
      code,
      nameVi: code,
      nameEn: code,
      flag: '🏳️',
    };
    acc.artists.sort((a, b) => b.plays - a.plays || a.artist.localeCompare(b.artist));
    countries.push({
      code,
      nameVi: meta.nameVi,
      nameEn: meta.nameEn,
      flag: meta.flag,
      plays: acc.plays,
      durationSeconds: acc.durationSeconds,
      artistCount: acc.artists.length,
      trackCount: acc.trackCount,
      fiveStarCount: acc.fiveStarCount,
      avgAffinity:
        acc.affinitySampleCount > 0
          ? Math.round((acc.affinitySum / acc.affinitySampleCount) * 10) / 10
          : null,
      affinitySampleCount: acc.affinitySampleCount,
      artists: acc.artists,
    });
  }

  countries.sort(
    (a, b) =>
      countryMetricValue(b, metric) - countryMetricValue(a, metric) ||
      b.plays - a.plays ||
      a.nameVi.localeCompare(b.nameVi, 'vi'),
  );

  unknownAcc.artists.sort((a, b) => b.plays - a.plays || a.artist.localeCompare(b.artist));

  const maxMetricValue = countries.reduce(
    (mx, c) => Math.max(mx, countryMetricValue(c, metric)),
    0,
  );
  const unknownPlays = Math.max(0, totalPlays - knownPlays);
  const coveragePct =
    totalPlays > 0 ? Math.round((knownPlays / totalPlays) * 1000) / 10 : 0;

  return {
    formulaVersion: MUSIC_WORLD_MAP_FORMULA_VERSION,
    metric,
    totalPlays,
    knownPlays,
    unknownPlays,
    coveragePct,
    totalArtists: knownArtists + unknownAcc.artists.length,
    knownArtists,
    unknownArtists: unknownAcc.artists.length,
    countries,
    unknown: {
      plays: unknownAcc.plays,
      durationSeconds: unknownAcc.durationSeconds,
      artistCount: unknownAcc.artists.length,
      trackCount: unknownAcc.trackCount,
      fiveStarCount: unknownAcc.fiveStarCount,
      avgAffinity:
        unknownAcc.affinitySampleCount > 0
          ? Math.round((unknownAcc.affinitySum / unknownAcc.affinitySampleCount) * 10) / 10
          : null,
      affinitySampleCount: unknownAcc.affinitySampleCount,
      artists: unknownAcc.artists,
    },
    maxMetricValue,
  };
}

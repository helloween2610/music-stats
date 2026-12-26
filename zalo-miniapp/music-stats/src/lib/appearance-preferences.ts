export const APPEARANCE_TONES = [
  'gray', 'white', 'cyan', 'blue',
  'sage', 'green', 'gold', 'amber',
  'purple', 'violet', 'yellow', 'red',
  'muted',
] as const;

export type AppearanceTone = typeof APPEARANCE_TONES[number];
export type AutoStarThresholds = { one: number; two: number; three: number; four: number; five: number };
export type AutoStarGroup = 'new' | 'mid' | 'old' | 'special';
export type AutoStarFormula = {
  shortMinutes: number;
  newDays: number;
  oldDays: number;
  specialArtists: string[];
  short: Record<AutoStarGroup, AutoStarThresholds>;
  long: Record<AutoStarGroup, AutoStarThresholds>;
};
export type PlaylistTitleColor = AppearanceTone | 'default';
export type PlaylistTitleRules = {
  collect: PlaylistTitleColor; best: PlaylistTitleColor; melodic: PlaylistTitleColor;
  high: PlaylistTitleColor; medium: PlaylistTitleColor; low: PlaylistTitleColor;
  middle: PlaylistTitleColor; entry: PlaylistTitleColor; base: PlaylistTitleColor; gray: PlaylistTitleColor;
  highAverage: number; mediumAverage: number; lowAverage: number; middleAverage: number; entryAverage: number; baseAverage: number;
};
export type AppearancePreferences = {
  colors: Record<AppearanceTone, string>;
  sizes: {
    primary: number;
    metadata: number;
    section: number;
    title: number;
    player: number;
    metric: number;
  };
  logic: {
    song: { white: number; cyan: number; sage: number; gold: number };
    autoStars: AutoStarFormula;
    playlistName: PlaylistTitleRules;
    artist: { white: number; cyan: number; sage: number; gold: number; purple: number };
    album: { white: number; cyan: number; sage: number; gold: number };
    year: { green: number; gray: number; cyan: number; sage: number; gold: number };
    added: { green: number; teal: number; gray: number; cyan: number; sage: number; gold: number };
    lastPlayed: { greenHours: number; sageHours: number; amberMonths: number; redMonths: number; purpleMonths: number };
    duration: { cyanMinutes: number; sageMinutes: number; goldMinutes: number; purpleMinutes: number; blueHours: number; limeHours: number; amberHours: number; violetHours: number };
    collectionDuration: { cyanMinutes: number; sageMinutes: number; goldMinutes: number; purpleMinutes: number };
  };
};

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  colors: {
    gray: '#c8c8ce',
    white: '#f6f6f7',
    muted: '#62626b',
    green: '#32c759',
    cyan: '#93e3fd',
    blue: '#00a1d8',
    sage: '#cde8b5',
    gold: '#fee4a8',
    amber: '#ffbe00',
    yellow: '#ffe700',
    red: '#ff3a30',
    purple: '#e292fe',
    violet: '#be38f3',
  },
  sizes: { primary: 14, metadata: 10, section: 16, title: 20, player: 20, metric: 32 },
  logic: {
    playlistName: { collect:'cyan', best:'cyan', melodic:'cyan', high:'purple', medium:'gold', low:'sage', middle:'cyan', entry:'default', base:'gray', gray:'gray', highAverage:100, mediumAverage:80, lowAverage:50, middleAverage:30, entryAverage:10, baseAverage:0 },
    song: { white: 2, cyan: 3, sage: 4, gold: 5 },
    autoStars: {
      shortMinutes: 6, newDays: 30, oldDays: 90,
      specialArtists: ['Wintersun', 'MONO', 'No Clear Mind'],
      short: {
        new: { one: 10, two: 20, three: 30, four: 50, five: 0 },
        mid: { one: 10, two: 20, three: 40, four: 60, five: 80 },
        old: { one: 10, two: 30, three: 50, four: 78, five: 100 },
        special: { one: 20, two: 40, three: 60, four: 90, five: 120 },
      },
      long: {
        new: { one: 1, two: 2, three: 3, four: 5, five: 0 },
        mid: { one: 1, two: 2, three: 4, four: 6, five: 8 },
        old: { one: 1, two: 3, three: 5, four: 7, five: 10 },
        special: { one: 2, two: 4, three: 6, four: 9, five: 12 },
      },
    },
    artist: { white: 24, cyan: 72, sage: 120, gold: 168, purple: 240 },
    album: { white: 24, cyan: 49, sage: 80, gold: 100 },
    year: { green: 2024, gray: 2020, cyan: 2010, sage: 2000, gold: 1980 },
    added: { green: 1, teal: 3, gray: 12, cyan: 24, sage: 36, gold: 60 },
    lastPlayed: { greenHours: 12, sageHours: 24, amberMonths: 3, redMonths: 6, purpleMonths: 12 },
    duration: { cyanMinutes: 6, sageMinutes: 8, goldMinutes: 10, purpleMinutes: 20, blueHours: 2, limeHours: 3, amberHours: 4, violetHours: 5 },
    collectionDuration: { cyanMinutes: 30, sageMinutes: 60, goldMinutes: 90, purpleMinutes: 120 },
  },
};

const KEY = 'music-stats:appearance-preferences:v1';
const listeners = new Set<(value: AppearancePreferences) => void>();

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function clampSize(value: unknown, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(48, Math.max(8, Math.round(number * 2) / 2)) : fallback;
}

function normalize(value: unknown): AppearancePreferences {
  const source = value && typeof value === 'object' ? value as Partial<AppearancePreferences> : {};
  const sourceColors = source.colors && typeof source.colors === 'object' ? source.colors as Partial<Record<AppearanceTone, string>> : {};
  const sourceSizes = source.sizes && typeof source.sizes === 'object' ? source.sizes as Partial<AppearancePreferences['sizes']> : {};
  const sourceLogic = source.logic && typeof source.logic === 'object' ? source.logic as Partial<AppearancePreferences['logic']> : {};
  const sourceSongLogic = sourceLogic.song && typeof sourceLogic.song === 'object' ? sourceLogic.song as Partial<AppearancePreferences['logic']['song']> : {};
  const sourceAutoStars = sourceLogic.autoStars && typeof sourceLogic.autoStars === 'object' ? sourceLogic.autoStars as Partial<AutoStarFormula> : {};
  const sourceArtistLogic = sourceLogic.artist && typeof sourceLogic.artist === 'object' ? sourceLogic.artist as Partial<AppearancePreferences['logic']['artist']> : {};
  const sourceAlbumLogic = sourceLogic.album && typeof sourceLogic.album === 'object' ? sourceLogic.album as Partial<AppearancePreferences['logic']['album']> : {};
  const sourceYearLogic = sourceLogic.year && typeof sourceLogic.year === 'object' ? sourceLogic.year as Partial<AppearancePreferences['logic']['year']> : {};
  const sourceAddedLogic = sourceLogic.added && typeof sourceLogic.added === 'object' ? sourceLogic.added as Partial<AppearancePreferences['logic']['added']> : {};
  const sourceLastPlayedLogic = sourceLogic.lastPlayed && typeof sourceLogic.lastPlayed === 'object' ? sourceLogic.lastPlayed as Partial<AppearancePreferences['logic']['lastPlayed']> : {};
  const sourceDurationLogic = sourceLogic.duration && typeof sourceLogic.duration === 'object' ? sourceLogic.duration as Partial<AppearancePreferences['logic']['duration']> : {};
  const sourceCollectionDurationLogic = sourceLogic.collectionDuration && typeof sourceLogic.collectionDuration === 'object' ? sourceLogic.collectionDuration as Partial<AppearancePreferences['logic']['collectionDuration']> : {};
  const titleSource = sourceLogic.playlistName || {} as Partial<PlaylistTitleRules>;
  const titleDefaults = DEFAULT_APPEARANCE_PREFERENCES.logic.playlistName;
  const titleColor = (key: keyof Pick<PlaylistTitleRules,'collect'|'best'|'melodic'|'high'|'medium'|'low'|'middle'|'entry'|'base'|'gray'>): PlaylistTitleColor => titleSource[key] === 'default' || APPEARANCE_TONES.includes(titleSource[key] as AppearanceTone) ? titleSource[key] as PlaylistTitleColor : titleDefaults[key];
  const colors = { ...DEFAULT_APPEARANCE_PREFERENCES.colors };
  for (const tone of APPEARANCE_TONES) {
    if (isHexColor(sourceColors[tone])) colors[tone] = sourceColors[tone];
  }
  const normalizeStarThresholds = (value: unknown, fallback: AutoStarThresholds, max: number): AutoStarThresholds => {
    const input = value && typeof value === 'object' ? value as Partial<AutoStarThresholds> : {};
    return {
      one: clampThreshold(input.one, fallback.one, max),
      two: clampThreshold(input.two, fallback.two, max),
      three: clampThreshold(input.three, fallback.three, max),
      four: clampThreshold(input.four, fallback.four, max),
      five: clampThreshold(input.five, fallback.five, max),
    };
  };
  const normalizeStarGroups = (value: unknown, fallback: Record<AutoStarGroup, AutoStarThresholds>, max: number) => {
    const input = value && typeof value === 'object' ? value as Partial<Record<AutoStarGroup, AutoStarThresholds>> : {};
    return {
      new: normalizeStarThresholds(input.new, fallback.new, max),
      mid: normalizeStarThresholds(input.mid, fallback.mid, max),
      old: normalizeStarThresholds(input.old, fallback.old, max),
      special: normalizeStarThresholds(input.special, fallback.special, max),
    };
  };
  const normalizeSpecialArtists = (value: unknown) => {
    const input = Array.isArray(value) ? value : DEFAULT_APPEARANCE_PREFERENCES.logic.autoStars.specialArtists;
    const seen = new Set<string>();
    return input.flatMap(item => {
      const name = typeof item === 'string' ? item.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
      const key = name.toLocaleLowerCase('vi');
      if (!name || seen.has(key)) return [];
      seen.add(key);
      return [name];
    }).slice(0, 100);
  };
  return {
    colors,
    sizes: {
      primary: clampSize(sourceSizes.primary, DEFAULT_APPEARANCE_PREFERENCES.sizes.primary),
      metadata: clampSize(sourceSizes.metadata, DEFAULT_APPEARANCE_PREFERENCES.sizes.metadata),
      section: clampSize(sourceSizes.section, DEFAULT_APPEARANCE_PREFERENCES.sizes.section),
      title: clampSize(sourceSizes.title, DEFAULT_APPEARANCE_PREFERENCES.sizes.title),
      player: clampSize(sourceSizes.player, DEFAULT_APPEARANCE_PREFERENCES.sizes.player),
      metric: clampSize(sourceSizes.metric, DEFAULT_APPEARANCE_PREFERENCES.sizes.metric),
    },
    logic: {
      playlistName: { collect:titleColor('collect'), best:titleColor('best'), melodic:titleColor('melodic'), high:titleColor('high'), medium:titleColor('medium'), low:titleColor('low'), middle:titleColor('middle'), middleAverage:clampThreshold(titleSource.middleAverage,titleDefaults.middleAverage,100000), entry:titleColor('entry'), base:titleColor('base'), gray:titleColor('gray'), entryAverage:clampThreshold(titleSource.entryAverage,titleDefaults.entryAverage,100000), baseAverage:clampThreshold(titleSource.baseAverage,titleDefaults.baseAverage,100000), highAverage:clampThreshold(titleSource.highAverage,titleDefaults.highAverage,100000), mediumAverage:clampThreshold(titleSource.mediumAverage,titleDefaults.mediumAverage,100000), lowAverage:clampThreshold(titleSource.lowAverage,titleDefaults.lowAverage,100000) },
      song: {
        white: clampThreshold(sourceSongLogic.white, DEFAULT_APPEARANCE_PREFERENCES.logic.song.white, 5),
        cyan: clampThreshold(sourceSongLogic.cyan, DEFAULT_APPEARANCE_PREFERENCES.logic.song.cyan, 5),
        sage: clampThreshold(sourceSongLogic.sage, DEFAULT_APPEARANCE_PREFERENCES.logic.song.sage, 5),
        gold: clampThreshold(sourceSongLogic.gold, DEFAULT_APPEARANCE_PREFERENCES.logic.song.gold, 5),
      },
      autoStars: {
        shortMinutes: clampThreshold(sourceAutoStars.shortMinutes, DEFAULT_APPEARANCE_PREFERENCES.logic.autoStars.shortMinutes, 60),
        newDays: clampThreshold(sourceAutoStars.newDays, DEFAULT_APPEARANCE_PREFERENCES.logic.autoStars.newDays, 3650),
        oldDays: clampThreshold(sourceAutoStars.oldDays, DEFAULT_APPEARANCE_PREFERENCES.logic.autoStars.oldDays, 3650),
        specialArtists: normalizeSpecialArtists(sourceAutoStars.specialArtists),
        short: normalizeStarGroups(sourceAutoStars.short, DEFAULT_APPEARANCE_PREFERENCES.logic.autoStars.short, 100000),
        long: normalizeStarGroups(sourceAutoStars.long, DEFAULT_APPEARANCE_PREFERENCES.logic.autoStars.long, 100000),
      },
      artist: {
        white: clampThreshold(sourceArtistLogic.white, DEFAULT_APPEARANCE_PREFERENCES.logic.artist.white, 1000),
        cyan: clampThreshold(sourceArtistLogic.cyan, DEFAULT_APPEARANCE_PREFERENCES.logic.artist.cyan, 1000),
        sage: clampThreshold(sourceArtistLogic.sage, DEFAULT_APPEARANCE_PREFERENCES.logic.artist.sage, 1000),
        gold: clampThreshold(sourceArtistLogic.gold, DEFAULT_APPEARANCE_PREFERENCES.logic.artist.gold, 1000),
        purple: clampThreshold(sourceArtistLogic.purple, DEFAULT_APPEARANCE_PREFERENCES.logic.artist.purple, 1000),
      },
      album: {
        white: clampThreshold(sourceAlbumLogic.white, DEFAULT_APPEARANCE_PREFERENCES.logic.album.white, 1000),
        cyan: clampThreshold(sourceAlbumLogic.cyan, DEFAULT_APPEARANCE_PREFERENCES.logic.album.cyan, 1000),
        sage: clampThreshold(sourceAlbumLogic.sage, DEFAULT_APPEARANCE_PREFERENCES.logic.album.sage, 1000),
        gold: clampThreshold(sourceAlbumLogic.gold, DEFAULT_APPEARANCE_PREFERENCES.logic.album.gold, 1000),
      },
      year: {
        green: clampThreshold(sourceYearLogic.green, DEFAULT_APPEARANCE_PREFERENCES.logic.year.green, 3000),
        gray: clampThreshold(sourceYearLogic.gray, DEFAULT_APPEARANCE_PREFERENCES.logic.year.gray, 3000),
        cyan: clampThreshold(sourceYearLogic.cyan, DEFAULT_APPEARANCE_PREFERENCES.logic.year.cyan, 3000),
        sage: clampThreshold(sourceYearLogic.sage, DEFAULT_APPEARANCE_PREFERENCES.logic.year.sage, 3000),
        gold: clampThreshold(sourceYearLogic.gold, DEFAULT_APPEARANCE_PREFERENCES.logic.year.gold, 3000),
      },
      added: {
        green: clampThreshold(sourceAddedLogic.green, DEFAULT_APPEARANCE_PREFERENCES.logic.added.green, 240),
        teal: clampThreshold(sourceAddedLogic.teal, DEFAULT_APPEARANCE_PREFERENCES.logic.added.teal, 240),
        gray: clampThreshold(sourceAddedLogic.gray, DEFAULT_APPEARANCE_PREFERENCES.logic.added.gray, 240),
        cyan: clampThreshold(sourceAddedLogic.cyan, DEFAULT_APPEARANCE_PREFERENCES.logic.added.cyan, 240),
        sage: clampThreshold(sourceAddedLogic.sage, DEFAULT_APPEARANCE_PREFERENCES.logic.added.sage, 240),
        gold: clampThreshold(sourceAddedLogic.gold, DEFAULT_APPEARANCE_PREFERENCES.logic.added.gold, 240),
      },
      lastPlayed: {
        greenHours: clampThreshold(sourceLastPlayedLogic.greenHours, DEFAULT_APPEARANCE_PREFERENCES.logic.lastPlayed.greenHours, 720),
        sageHours: clampThreshold(sourceLastPlayedLogic.sageHours, DEFAULT_APPEARANCE_PREFERENCES.logic.lastPlayed.sageHours, 720),
        amberMonths: clampThreshold(sourceLastPlayedLogic.amberMonths, DEFAULT_APPEARANCE_PREFERENCES.logic.lastPlayed.amberMonths, 120),
        redMonths: clampThreshold(sourceLastPlayedLogic.redMonths, DEFAULT_APPEARANCE_PREFERENCES.logic.lastPlayed.redMonths, 120),
        purpleMonths: clampThreshold(sourceLastPlayedLogic.purpleMonths, DEFAULT_APPEARANCE_PREFERENCES.logic.lastPlayed.purpleMonths, 120),
      },
      duration: {
        cyanMinutes: clampThreshold(sourceDurationLogic.cyanMinutes, DEFAULT_APPEARANCE_PREFERENCES.logic.duration.cyanMinutes, 240),
        sageMinutes: clampThreshold(sourceDurationLogic.sageMinutes, DEFAULT_APPEARANCE_PREFERENCES.logic.duration.sageMinutes, 240),
        goldMinutes: clampThreshold(sourceDurationLogic.goldMinutes, DEFAULT_APPEARANCE_PREFERENCES.logic.duration.goldMinutes, 240),
        purpleMinutes: clampThreshold(sourceDurationLogic.purpleMinutes, DEFAULT_APPEARANCE_PREFERENCES.logic.duration.purpleMinutes, 240),
        blueHours: clampThreshold(sourceDurationLogic.blueHours, DEFAULT_APPEARANCE_PREFERENCES.logic.duration.blueHours, 1000),
        limeHours: clampThreshold(sourceDurationLogic.limeHours, DEFAULT_APPEARANCE_PREFERENCES.logic.duration.limeHours, 1000),
        amberHours: clampThreshold(sourceDurationLogic.amberHours, DEFAULT_APPEARANCE_PREFERENCES.logic.duration.amberHours, 1000),
        violetHours: clampThreshold(sourceDurationLogic.violetHours, DEFAULT_APPEARANCE_PREFERENCES.logic.duration.violetHours, 1000),
      },
      collectionDuration: {
        cyanMinutes: clampThreshold(sourceCollectionDurationLogic.cyanMinutes, DEFAULT_APPEARANCE_PREFERENCES.logic.collectionDuration.cyanMinutes, 1440),
        sageMinutes: clampThreshold(sourceCollectionDurationLogic.sageMinutes, DEFAULT_APPEARANCE_PREFERENCES.logic.collectionDuration.sageMinutes, 1440),
        goldMinutes: clampThreshold(sourceCollectionDurationLogic.goldMinutes, DEFAULT_APPEARANCE_PREFERENCES.logic.collectionDuration.goldMinutes, 1440),
        purpleMinutes: clampThreshold(sourceCollectionDurationLogic.purpleMinutes, DEFAULT_APPEARANCE_PREFERENCES.logic.collectionDuration.purpleMinutes, 1440),
      },
    },
  };
}

function clampThreshold(value: unknown, fallback: number, max: number) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(0, Math.round(number))) : fallback;
}

function load(): AppearancePreferences {
  try {
    const saved = window.localStorage.getItem(KEY);
    return saved ? normalize(JSON.parse(saved)) : normalize(DEFAULT_APPEARANCE_PREFERENCES);
  } catch {
    return normalize(DEFAULT_APPEARANCE_PREFERENCES);
  }
}

let current = load();

function apply(value: AppearancePreferences) {
  if (typeof document === 'undefined') return;
  const target = document.body || document.documentElement;
  for (const tone of APPEARANCE_TONES) target.style.setProperty(`--meta-${tone}`, value.colors[tone]);
  target.style.setProperty('--rule-primary-size', `${value.sizes.primary}px`);
  target.style.setProperty('--rule-metadata-size', `${value.sizes.metadata}px`);
  target.style.setProperty('--type-section', `${value.sizes.section}px`);
  target.style.setProperty('--type-title', `${value.sizes.title}px`);
  target.style.setProperty('--rule-player-size', `${value.sizes.player}px`);
  target.style.setProperty('--rule-metric-size', `${value.sizes.metric}px`);
}

apply(current);

export function readAppearancePreferences() {
  return current;
}

export function subscribeAppearancePreferences(listener: (value: AppearancePreferences) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function replaceAppearancePreferences(value: unknown) {
  current = normalize(value);
  apply(current);
  try { window.localStorage.setItem(KEY, JSON.stringify(current)); } catch {}
  for (const listener of listeners) listener(current);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('appearance-preferences-changed'));
  return current;
}

export function updateAppearancePreferences(next: Partial<AppearancePreferences>) {
  return replaceAppearancePreferences({
    ...current,
    ...next,
    colors: { ...current.colors, ...(next.colors || {}) },
    sizes: { ...current.sizes, ...(next.sizes || {}) },
  });
}

export function resetAppearancePreferences() {
  return updateAppearancePreferences(normalize(DEFAULT_APPEARANCE_PREFERENCES));
}

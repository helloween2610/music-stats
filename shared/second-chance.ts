export const SECOND_CHANCE_FORMULA_VERSION = 'f78-second-chance-v1';

export type SecondChanceContext = 'normal' | 'work' | 'read' | 'sleep' | 'unknown';

export type SecondChanceReasonKey =
  | 'album_five_star'
  | 'artist_top20_90d'
  | 'background_first_play'
  | 'over_90_days'
  | 'verified_vocalist';

export interface SecondChanceTrackInput {
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  persistentId?: string;
  inLibrary?: boolean;
  disliked?: boolean;
  archived?: boolean;
  durationSeconds?: number;
  canonicalPlayCount: number;
  baselinePlays?: number | null;
  onlyPlayDate: string; // YYYY-MM-DD
  firstPlayContext?: SecondChanceContext;
  albumFiveStarOthersCount?: number;
  artistInTop20_90d?: boolean;
  hasVerifiedVocalistMatch?: boolean;
  hasIncompleteOlderHistory?: boolean;
}

export interface SecondChanceUserState {
  hiddenTrackIds: string[];
  snoozedUntilByTrackId: Record<string, string>; // trackId -> YYYY-MM-DD
}

export interface SecondChanceReason {
  key: SecondChanceReasonKey;
  label: string;
  points: number;
}

export interface SecondChanceItem {
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  persistentId: string;
  durationSeconds: number;
  onlyPlayDate: string;
  daysSincePlay: number;
  firstPlayContext: SecondChanceContext;
  priority: number;
  reasons: SecondChanceReason[]; // max 2 shown reasons
  allReasons: SecondChanceReason[];
  historyNote: string | null;
}

export interface SecondChanceResult {
  formulaVersion: string;
  asOf: string;
  items: SecondChanceItem[];
  totalEligible: number;
  hiddenItems: SecondChanceItem[];
  snoozedCount: number;
}

export interface BuildSecondChanceOptions {
  limit?: number;
  maxPerArtist?: number;
}

function diffDaysYmd(laterYmd: string, earlierYmd: string): number {
  const a = Date.parse(`${laterYmd}T00:00:00Z`);
  const b = Date.parse(`${earlierYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((a - b) / 86_400_000);
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86_400_000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function contextLabel(ctx: SecondChanceContext): string {
  if (ctx === 'work') return 'Lượt đầu lúc Work';
  if (ctx === 'read') return 'Lượt đầu lúc Read';
  if (ctx === 'sleep') return 'Lượt đầu lúc Sleep';
  return 'Lượt đầu nền';
}

function scoreCandidate(input: SecondChanceTrackInput, asOf: string): SecondChanceItem | null {
  if (!input.trackId || !input.onlyPlayDate) return null;
  if (input.inLibrary === false || !input.persistentId) return null;
  if (input.disliked === true || input.archived === true) return null;
  if (input.canonicalPlayCount !== 1) return null;
  if (Number(input.baselinePlays || 0) > 0) return null;

  const daysSincePlay = diffDaysYmd(asOf, input.onlyPlayDate);
  if (daysSincePlay < 30) return null;

  const ctx: SecondChanceContext = input.firstPlayContext || 'normal';
  const allReasons: SecondChanceReason[] = [];

  if (Number(input.albumFiveStarOthersCount || 0) >= 2) {
    allReasons.push({
      key: 'album_five_star',
      label: 'Cùng album có ≥2 bài 5★',
      points: 30,
    });
  }
  if (input.artistInTop20_90d === true) {
    allReasons.push({
      key: 'artist_top20_90d',
      label: 'Nghệ sĩ Top 20 (90 ngày)',
      points: 25,
    });
  }
  if (ctx === 'work' || ctx === 'read' || ctx === 'sleep') {
    allReasons.push({
      key: 'background_first_play',
      label: contextLabel(ctx),
      points: 20,
    });
  }
  if (daysSincePlay >= 90) {
    allReasons.push({
      key: 'over_90_days',
      label: `Đã ${daysSincePlay} ngày chưa nghe lại`,
      points: 15,
    });
  }
  if (input.hasVerifiedVocalistMatch === true) {
    allReasons.push({
      key: 'verified_vocalist',
      label: 'Trùng vocalist yêu thích',
      points: 10,
    });
  }

  allReasons.sort((a, b) => b.points - a.points);
  const priority = allReasons.reduce((sum, r) => sum + r.points, 0);

  return {
    trackId: input.trackId,
    title: input.title,
    artist: input.artist,
    album: input.album,
    persistentId: input.persistentId,
    durationSeconds: Number(input.durationSeconds || 0),
    onlyPlayDate: input.onlyPlayDate,
    daysSincePlay,
    firstPlayContext: ctx,
    priority,
    reasons: allReasons.slice(0, 2),
    allReasons,
    historyNote: input.hasIncompleteOlderHistory ? '1 lần trong lịch sử chi tiết' : null,
  };
}

export function buildSecondChance(
  asOf: string,
  candidates: SecondChanceTrackInput[],
  userState: Partial<SecondChanceUserState> = {},
  options: BuildSecondChanceOptions = {},
): SecondChanceResult {
  const limit = Math.max(1, options.limit ?? 10);
  const maxPerArtist = Math.max(1, options.maxPerArtist ?? 2);
  const hiddenSet = new Set((userState.hiddenTrackIds || []).map(String));
  const snoozedMap = userState.snoozedUntilByTrackId || {};

  // Dedupe by trackId (retries must not create duplicate suggestions)
  const seenIds = new Set<string>();
  const activePool: SecondChanceItem[] = [];
  const hiddenItems: SecondChanceItem[] = [];
  let snoozedCount = 0;

  for (const raw of candidates) {
    if (!raw?.trackId || seenIds.has(raw.trackId)) continue;
    seenIds.add(raw.trackId);

    const item = scoreCandidate(raw, asOf);
    if (!item) continue;

    if (hiddenSet.has(item.trackId)) {
      hiddenItems.push(item);
      continue;
    }

    const snoozedUntil = snoozedMap[item.trackId];
    if (typeof snoozedUntil === 'string' && snoozedUntil > asOf) {
      snoozedCount += 1;
      continue;
    }

    activePool.push(item);
  }

  const compare = (a: SecondChanceItem, b: SecondChanceItem) =>
    b.priority - a.priority ||
    a.onlyPlayDate.localeCompare(b.onlyPlayDate) ||
    a.trackId.localeCompare(b.trackId);

  activePool.sort(compare);
  hiddenItems.sort(compare);

  const picked: SecondChanceItem[] = [];
  const perArtist = new Map<string, number>();

  for (const item of activePool) {
    if (picked.length >= limit) break;
    const artistKey = item.artist.trim().toLocaleLowerCase();
    const count = perArtist.get(artistKey) || 0;
    if (count >= maxPerArtist) continue;
    perArtist.set(artistKey, count + 1);
    picked.push(item);
  }

  return {
    formulaVersion: SECOND_CHANCE_FORMULA_VERSION,
    asOf,
    items: picked,
    totalEligible: activePool.length,
    hiddenItems,
    snoozedCount,
  };
}

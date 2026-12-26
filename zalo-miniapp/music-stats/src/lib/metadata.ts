import { toMs, fmtWhen } from './fmt';
import { lastPlayedSeconds, latestLastPlayed } from './last-played';
import { groupedAlbumKey } from './album-groups';
import { readAppearancePreferences, type AutoStarGroup, type AutoStarThresholds } from './appearance-preferences';
// Color-only rules from Marvis Preferences.mPref (October 2026).
// Use the Year / Duration / Artist Alltime groups; no rating or selection changes.
export type Tone = 'gray' | 'white' | 'green' | 'cyan' | 'blue' | 'sage' | 'gold' | 'amber' | 'yellow' | 'red' | 'purple' | 'violet' | 'outside-library';
export type MetaItem = { formationArtist?: import("./artist-formation").FormationArtist; text: string; title: string; detail?: string; rule?: string[]; color?: string; tone?: Tone };
export const releaseTone = (year: number): Tone => { const rule=readAppearancePreferences().logic.year; return year >= rule.green ? 'green' : year >= rule.gray ? 'gray' : year >= rule.cyan ? 'cyan' : year >= rule.sage ? 'sage' : year >= rule.gold ? 'gold' : 'purple'; };
export const artistTone = (hours: number): Tone => { const rule = readAppearancePreferences().logic.artist; return hours >= rule.purple ? 'purple' : hours >= rule.gold ? 'gold' : hours >= rule.sage ? 'sage' : hours >= rule.cyan ? 'cyan' : hours >= rule.white ? 'white' : 'gray'; };
export const albumTone = (hours: number): Tone => { const rule = readAppearancePreferences().logic.album; return hours >= rule.gold ? 'gold' : hours >= rule.sage ? 'sage' : hours >= rule.cyan ? 'cyan' : hours >= rule.white ? 'white' : 'gray'; };
export const ratingTone = (rating: number): Tone => { const rule = readAppearancePreferences().logic.song; const stars = rating / 20; return stars >= rule.gold ? 'gold' : stars >= rule.sage ? 'sage' : stars >= rule.cyan ? 'cyan' : stars >= rule.white ? 'white' : 'gray'; };
// A song title follows its effective automatic rating. `auto_stars` already
// includes the configured rank-weight divisor; the optional fallback is only
// for views that have not received the ratings projection yet.
export const effectiveSongRatingTone = (autoStars: unknown, fallbackStars = 0): Tone => {
  const value = autoStars == null || autoStars === '' ? Number.NaN : Number(autoStars);
  const fallback = Number(fallbackStars);
  const stars = Number.isFinite(value) ? value : Number.isFinite(fallback) ? fallback : 0;
  return ratingTone(Math.max(0, Math.min(5, stars)) * 20);
};
export function durationTone(seconds: number, spentHours: number): Tone {
  const rule=readAppearancePreferences().logic.duration,minutes=seconds/60;
  return minutes < rule.cyanMinutes ? 'gray'
    : minutes < rule.sageMinutes ? (spentHours >= rule.blueHours ? 'blue' : 'cyan')
    : minutes < rule.goldMinutes ? (spentHours >= rule.limeHours ? 'green' : 'sage')
    : minutes < rule.purpleMinutes ? (spentHours >= rule.amberHours ? 'amber' : 'gold')
    : (spentHours >= rule.violetHours ? 'violet' : 'purple');
}
export function collectionDurationTone(seconds: number): Tone {
  const rule=readAppearancePreferences().logic.collectionDuration,minutes=seconds/60;
  return minutes < rule.cyanMinutes ? 'gray'
    : minutes < rule.sageMinutes ? 'cyan'
    : minutes < rule.goldMinutes ? 'sage'
    : minutes < rule.purpleMinutes ? 'gold'
    : 'purple';
}
export function ageMonths(date: string, asOf: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date) || !/^\d{4}-\d{2}-\d{2}/.test(asOf) || date.slice(0,10) > asOf.slice(0,10)) return null;
  const a = date.slice(0,10).split('-').map(Number), b = asOf.slice(0,10).split('-').map(Number);
  return (b[0] - a[0]) * 12 + b[1] - a[1] - (b[2] < a[2] ? 1 : 0);
}
export function addedTone(date: string, asOf: string): Tone {
  const m = ageMonths(date, asOf);
  const rule=readAppearancePreferences().logic.added;
  return m == null ? 'gray' : m < rule.green ? 'green' : m < rule.gray ? 'gray' : m < rule.cyan ? 'cyan' : m < rule.sage ? 'sage' : m < rule.gold ? 'gold' : 'purple';
}
export const durationLabel = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2,'0')}`;
export const dateLabel = (date: string) => date.slice(0,10).split('-').reverse().join('/');
// Timestamp inputs retain hours; date-only inputs never invent an exact time.
export function elapsedAgeLabel(date: string | number | null | undefined, asOf: string | number = Date.now() / 1000): string {
  const valid = (value: unknown) => {
    if (typeof value === 'number') return Number.isFinite(toMs(value));
    if (typeof value !== 'string') return false;
    if (/^\d+$/.test(value)) return Number.isFinite(toMs(value));
    const day = value.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(toMs(value)) && new Date(day).toISOString().slice(0, 10) === day;
  };
  if (!valid(date) || !valid(asOf)) return '—';
  const start = lastPlayedSeconds(date) * 1000, end = lastPlayedSeconds(asOf) * 1000;
  if (start > end) return '—';
  const localDay = (ms: number) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
  const months = ageMonths(localDay(start), localDay(end))!;
  if (months >= 12) return `${Math.floor(months / 12)}y`;
  if (months >= 1) return `${months}mo`;
  const days = Math.floor((end - start) / 86400000);
  if (days >= 7) return `${Math.floor(days / 7)}w`;
  if (days >= 1 || typeof date === 'string' && date.length === 10) return `${days}d`;
  return `${Math.floor((end - start) / 3600000)}h`;
}
export const addedAgeLabel = (date: string, asOf?: string | number) => {
  const age = elapsedAgeLabel(date, asOf);
  return age === '—' ? age : '+' + age;
};
// Last Played palette from Songs.mMetadata (LP Song); default has no color override.
export function lastPlayedColor(date: string | number, now: string | number = Date.now() / 1000): string | undefined {
  const age = elapsedAgeLabel(date, now);
  if (age === '—') return undefined;
  const hours = (lastPlayedSeconds(now) - lastPlayedSeconds(date)) / 3600;
  const preferences=readAppearancePreferences(),rule=preferences.logic.lastPlayed,color=preferences.colors;
  if (hours < rule.greenHours) return color.green;
  if (hours < rule.sageHours) return color.sage;
  const day = (value: string | number) => new Date(lastPlayedSeconds(value) * 1000 + 7 * 3600e3).toISOString().slice(0,10);
  const months = ageMonths(day(date), day(now))!;
  return months >= rule.purpleMonths ? color.violet : months >= rule.redMonths ? color.red : months >= rule.amberMonths ? color.yellow : undefined;
}
export const exportKey = (t: any) => [t.artist, t.album, t.title].map(x => String(x || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')).join('\u001f');

type Any = any;
const AUTO_STAR_KEYS: Array<[keyof AutoStarThresholds, number]> = [['five',5],['four',4],['three',3],['two',2],['one',1]];
export function automaticSongStars(track: Any, stats: Any): number {
  const comments = String(track?.comments || '');
  const age = Number(stats?.days_in_library);
  if (/Archive/i.test(comments) || !Number.isFinite(age) || age <= 0) return 0;
  const formula = readAppearancePreferences().logic.autoStars;
  const duration = Number(track?.duration_s) || 0;
  const short = duration < formula.shortMinutes * 60;
  const artist = String(track?.album_artist || track?.artist || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
  const special = formula.specialArtists.some(name => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi') === artist);
  const group: AutoStarGroup = special ? 'special' : age > formula.oldDays ? 'old' : age > formula.newDays ? 'mid' : 'new';
  const thresholds = (short ? formula.short : formula.long)[group];
  const configuredWeight=Number(track?.rank_weight_override ?? track?.rank_weight_custom ?? track?.rank_weight ?? 1);
  const weight=Number.isFinite(configuredWeight) && configuredWeight>0 ? configuredWeight : 1;
  const value = (Number(short ? stats?.plays : stats?.hours) || 0) * weight;
  for (const [key, stars] of AUTO_STAR_KEYS) {
    const threshold = Number(thresholds[key]);
    if (threshold > 0 && value >= threshold) return stars;
  }
  return 0;
}
export function metadataIndex(rows: Any[], all: Any, supplemental: Record<string, Any>) {
  const songs = new Map<string, Any>((all?.rows || []).map((r: Any) => [r.track_id, r]));
  const tracks: Record<string, Any> = {}, artists: Record<string, Any> = {}, albums: Record<string, Any> = {};
  const merge = (g: Any, t: Any) => {
    if (t.date_added && (!g.added || t.date_added < g.added)) g.added = t.date_added;
    if (t.last_played && (!g.lastPlayed || toMs(t.last_played) > toMs(g.lastPlayed))) g.lastPlayed = t.last_played;
    // Date Modified from the export, never sync time or last played.
    if (t.updated && (!g.updated || t.updated > g.updated)) g.updated = t.updated;
    if (t.in_library !== 0) {
      g.libraryTracks++;
      if ((songs.get(t.id)?.plays || 0) > 0) g.listened++;
    }
    if (t.year > 0) g.years.add(t.year);
    if (t.trackCount > 0) g.discs.set(t.disc || 1, Math.max(g.discs.get(t.disc || 1) || 0, t.trackCount));
  };
  const group = () => ({ libraryTracks: 0, listened: 0, years: new Set<number>(), discs: new Map<number, number>() });
  for (const t of rows) {
    const exported = supplemental[exportKey(t)] || {};
    let extra = { ...exported };
    if (t.library_metadata) {
      try {
        const imported = JSON.parse(t.library_metadata);
        if (imported && typeof imported === 'object' && !Array.isArray(imported)) {
          extra = { ...extra, ...imported };
          // Native MPMediaItem snapshots cannot expose these flags. Never let
          // an unavailable/old false value erase a confirmed export flag.
          for (const flag of ['loved', 'disliked', 'suggestLess', 'suggest_less', 'suggestedLess', 'suggested_less']) {
            if (exported[flag] === true || imported[flag] === true) extra[flag] = true;
          }
        }
      } catch {}
    }
    const s = songs.get(t.id);
    const rawAllPlays = Number(s?.rawPlays ?? s?.plays) || 0;
    const effectiveAllPlays = Number.isFinite(Number(s?.effectivePlays))
      ? Number(s.effectivePlays)
      : Number.isFinite(Number(s?.effectiveMilliPlays))
        ? Number(s.effectiveMilliPlays) / 1000
        : rawAllPlays;
    const rawAllHours = Number.isFinite(Number(s?.rawDurationMs))
      ? Number(s.rawDurationMs) / 3_600_000
      : (t.duration_s || 0) * rawAllPlays / 3600;
    const effectiveAllHours = Number.isFinite(Number(s?.effectiveDurationMs))
      ? Number(s.effectiveDurationMs) / 3_600_000
      : (t.duration_s || 0) * effectiveAllPlays / 3600;
    const serverStars=Number(s?.auto_stars);
    const item = { ...t, ...extra, last_played: latestLastPlayed(t.last_played, t.lastPlayed, extra.last_played, s?.lastPlayedAt), auto_stars: Number.isFinite(serverStars) ? serverStars : automaticSongStars({...t,...extra},s),
      rawAllHours: s ? rawAllHours : undefined, rawAllPlays: s ? rawAllPlays : undefined,
      bonusPlays: Number(s?.bonusPlays) || 0, bonusDurationMs: Number(s?.bonusDurationMs) || 0,
      allHours: s ? effectiveAllHours : undefined, allPlays: s ? effectiveAllPlays : undefined,
      effectivePlays: s ? effectiveAllPlays : undefined,
      effectiveDurationMs: s ? effectiveAllHours * 3_600_000 : undefined };
    tracks[t.id] = item;
    const an = t.album_artist || t.artist, ak = groupedAlbumKey(an || '',t.album || '');
    const a = artists[an] ||= group(), b = albums[ak] ||= group();
    a.formationArtist ||= {name:an,albums:[]};
    if(t.album&&!a.formationArtist.albums.includes(t.album))a.formationArtist.albums.push(t.album);
    merge(a, item); merge(b, item);
    if (s) {
      a.allHours = (a.allHours || 0) + item.allHours;
      a.allPlays = (a.allPlays || 0) + (item.allPlays || 0);
      b.allHours = (b.allHours || 0) + item.allHours;
      b.allPlays = (b.allPlays || 0) + (item.allPlays || 0);
    }
  }
  for (const a of Object.values(albums) as Any[]) {
    a.totalTracks = Math.max(a.libraryTracks, [...a.discs.values()].reduce((x: number, n: number) => x + n, 0));
    // A few Apple Music album groups contain one track with a mismatched year.
    // Keep the album year visible by using the earliest known release year.
    a.year = a.years.size ? Math.min(...a.years) : null;
  }
  return { tracks, artists, albums };
}
export function trackMetadata(t: Any, asOf: string, now: string | number = Date.now() / 1000): MetaItem[] {
  if (!t) return [];
  const out: MetaItem[] = [];
  if (t.year > 0) out.push({ text: String(t.year), title: 'Năm phát hành', tone: releaseTone(t.year) });
  if (t.date_added && t.in_library!==0 && t.inLibrary!==false && !t.outsideLibrary && !t.unmatched) out.push({ text: addedAgeLabel(t.date_added,now), title: 'Thêm vào thư viện', detail: fmtWhen(t.date_added), tone: addedTone(t.date_added, asOf) });
  const lastPlay = elapsedAgeLabel(t.last_played ?? '', now);
  if (lastPlay !== '—') out.push({ text: '▷' + lastPlay, title: 'Lần nghe cuối', detail: fmtWhen(t.last_played), tone: 'gray', color: lastPlayedColor(t.last_played, now) });
  if (t.duration_s > 0) out.push({ text: durationLabel(t.duration_s), title: 'Độ dài bài hát', tone: durationTone(t.duration_s, t.allHours || 0), rule: [
    `Tổng thời gian nghe All time dùng cho màu: ${(t.allHours || 0).toLocaleString('vi-VN',{maximumFractionDigits:2})} giờ.`,
    'Dưới 6 phút: xám. Từ 6 đến dưới 8 phút: xanh nhạt, chuyển xanh đậm khi nghe đủ 2 giờ. Từ 8 đến dưới 10 phút: xanh sage, chuyển xanh chanh khi đủ 3 giờ. Từ 10 đến dưới 20 phút: vàng nhạt, chuyển vàng đậm khi đủ 4 giờ. Từ 20 phút: tím nhạt, chuyển tím đậm khi đủ 5 giờ.'
  ] });
  if (Number(t.auto_stars) > 0) out.push({ text: '★ ' + Math.round(Number(t.auto_stars)), title: /Stop rating/i.test(String(t.comments || ''))?'Sao cố định':'Sao tự tính', tone: ratingTone(Number(t.auto_stars) * 20), rule: [
    /Stop rating/i.test(String(t.comments || ''))?'Đã dừng đếm tại lần nghe cuối; sao dùng tổng lượt nghe đã chốt và tỷ lệ nghe kèm.':'Tự tính từ lượt nghe nền và Last.fm, theo thời lượng bài, tuổi trong thư viện và tỷ lệ nghe kèm.',
    /Stop rating/i.test(String(t.comments || ''))?'Các lượt nghe sau mốc dừng không làm thay đổi hạng hoặc màu sao.':'Không sử dụng số sao trong Apple Music.'
  ] });
  return out;
}
export function collectionMetadata(t: Any, asOf: string, album = false, listened?: number, now: string | number = Date.now() / 1000): MetaItem[] {
  if (!t) return [];
  const out: MetaItem[] = [];
  if (album && t.year) out.push({ text: String(t.year), title: 'Năm phát hành', tone: releaseTone(t.year) });
  if (album && Number(t.totalTracks) > 0) out.push({ text: `${listened ?? t.listened ?? 0}/${t.totalTracks}♪`, title: 'Số bài đã nghe trong kỳ / tổng số track của album theo thư viện Apple Music', tone: 'gray' });
  if (t.added) out.push({ text: addedAgeLabel(t.added,now), title: 'Thêm vào thư viện', detail: fmtWhen(t.added), tone: addedTone(t.added, asOf) });
  const lastPlay = elapsedAgeLabel(t.lastPlayed ?? '', now);
  if (album && lastPlay !== '—') out.push({ text: '▷' + lastPlay, title: 'Lần nghe cuối', detail: fmtWhen(t.lastPlayed), tone: 'gray', color: lastPlayedColor(t.lastPlayed, now) });
  if (!album) out.push({ text: `${t.libraryTracks} bài trong thư viện`, title: 'Số bài hiện có trong thư viện', tone: 'gray', formationArtist:t.formationArtist });
  return out;
}

// Keep entry thresholds independent from effective listening bonuses.
export function libraryPlayMetrics(track: Any, fallback: Any = {}) {
 return {
  rawPlays: track.rawAllPlays ?? fallback.rawPlays,
  rawDurationMs: track.rawAllHours == null ? fallback.rawDurationMs : track.rawAllHours * 3_600_000,
  effectivePlays: track.allPlays ?? fallback.effectivePlays,
  effectiveDurationMs: track.effectiveDurationMs ?? fallback.effectiveDurationMs,
 };
}

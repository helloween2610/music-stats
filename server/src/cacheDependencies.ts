import type { Env } from './index';
import type { BudgetMode } from './usage';
import { overviewRange } from './overview';

export type DateRange = { from: string; to: string };
export type CacheDependencies = {
  plays?: DateRange | 'all';
  board?: DateRange | 'all';
  snapshots?: boolean;
  /** core = every statistics identity/ranking field; history = only tracks represented in history; full = every native-library field */
  library?: 'core' | 'history' | 'full';
  libraryActivity?: boolean;
  libraryRatings?: boolean;
  rules?: boolean;
  playlists?: boolean;
  albumGroups?: boolean;
  artistRanking?: boolean;
  playlistProjection?: boolean;
  bonusSettings?: boolean;
  artistCountries?: boolean;
  excessPlays?: boolean;
  notifications?: boolean;
  randomPlayback?: boolean;
  albumFavorites?: boolean;
  /** Reuse cached body for up to N minutes when ONLY plays/activity changed (structural changes always invalidate immediately). */
  softTtlMinutes?: number;
};
const FIRST = '0000-01-01';
const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s));
const add = (s: string, days: number) => new Date(Date.parse(s + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const monthEnd = (s: string) => new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)), 0)).toISOString().slice(0, 10);
const weekStart = (s: string) => add(s, -((new Date(s + 'T00:00:00Z').getUTCDay() + 6) % 7));
const through = (to: string): DateRange => ({ from: FIRST, to });
const base = (): CacheDependencies => ({ library: 'core', rules: true });

/** Explicit dependency audit for every cached statistics endpoint. Other routes retain their policy. */
export function requestDependencies(url: URL, today: string, lastfmFrom = '2024-12-02'): { key: string; dependencies: CacheDependencies } | null {
  const p = url.pathname, q = new URLSearchParams(url.searchParams);
  let asOf = q.get('asOf') ?? today;
  if (!validDate(asOf)) return null;
  const d = base();
  let dated = true;
  if (['/overview', '/new-additions', '/history/period'].includes(p)) {
    const scope = q.get('scope') ?? 'all';
    if (!/^(all|ft0424|week|15d|1m|\d{4}(-\d{2})?)$/.test(scope)) return null;
    const range = overviewRange(scope, asOf);
    const end = range.to < asOf ? range.to : asOf;
    if (!validDate(end)) return null;
    // These payloads expose the effective end, not the caller's later asOf date.
    asOf = end;
    d.plays = { from: range.from, to: end };
    if (scope === 'all' || scope === 'ft0424') d.plays = through(end);
    if (p === '/overview' && scope === 'all' && validDate(lastfmFrom)) d.plays = through([end, add(lastfmFrom, -1)].sort().at(-1)!);
    if (p === '/overview') d.albumGroups = true;
    if ((scope === 'all' || scope === 'ft0424') && asOf >= today) d.softTtlMinutes = 360;
    else if (p === '/overview' && /^\d{4}(-\d{2})?$/.test(scope) && asOf >= today) d.softTtlMinutes = 60;
  } else if (['/charts/songs', '/charts/artists'].includes(p)) {
    const w = q.get('window') ?? '1m';
    if (w === 'week' || w === 'month') {
      const start = w === 'week' ? weekStart(asOf) : asOf.slice(0, 8) + '01';
      const prev = add(start, -1);
      d.plays = { from: w === 'week' ? add(start, -7) : prev.slice(0, 8) + '01', to: w === 'week' ? add(start, 6) : monthEnd(asOf) };
    } else if (w === 'at' || w === 'ft0424' || (p === '/charts/songs' && w === '7d')) {
      // Song 7d ties use all recorded plays through asOf, not just the rolling window.
      d.plays = through(asOf);
      if ((w === 'at' || w === 'ft0424') && asOf >= today) d.softTtlMinutes = 360;
    } else {
      const days = ({ '7d': 7, '15d': 14, '1m': 30, '100d': 100 } as Record<string, number>)[w];
      if (days === undefined) return null;
      d.plays = { from: add(asOf, -days), to: asOf };
    }
  } else if (p === '/artists/week') {
    const start = weekStart(asOf);
    d.plays = { from: start, to: add(start, 6) };
    if (asOf >= today) d.softTtlMinutes = 60;
  } else if (p.startsWith('/artist/')) {
    // Detail includes competitive ranks, total listening series and full calendar week/month ranks.
    d.plays = through([asOf, monthEnd(asOf), add(weekStart(asOf), 6)].sort().at(-1)!);
    d.board = through(asOf);
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (p.startsWith('/song/')) {
    d.plays = through(asOf); d.snapshots = true; d.libraryActivity = true;
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (['/history/current-streaks', '/history/artist-streaks', '/history/album-streaks', '/history/songs', '/history/song-streaks', '/history/song-ranks', '/history/artists'].includes(p)) {
    d.plays = through(asOf); d.snapshots = true;
    // A newly added, unplayed library track cannot change historical output.
    // Played/baselined/snapshotted tracks bump the separate history domain.
    d.library = 'history';
    // Full song history derives lastPlayedAt from plays; only scoped history reads native last_played.
    if (p === '/history/song-ranks') d.libraryActivity = true;
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (['/history/eras-input', '/history/longevity-index', '/history/track-hours'].includes(p)) {
    d.plays = through(asOf);
    if (p === '/history/eras-input') d.albumGroups = true;
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (p === '/milestones') {
    d.plays = through(asOf); d.snapshots = true; d.albumGroups = true; d.artistRanking = true;
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (['/artists/alltime', '/points/artists'].includes(p)) {
    d.plays = through(asOf); d.board = through(asOf);
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (['/summary', '/daily', '/charts/albums', '/history/albums', '/history/albums-summary', '/ratings'].includes(p)) {
    // Summary includes lifetime totals; daily includes the historical weekday average.
    d.plays = through(asOf);
    if (['/charts/albums', '/history/albums', '/history/albums-summary'].includes(p)) d.albumGroups = true;
    if (p === '/ratings') d.libraryRatings = true;
    if (asOf >= today) d.softTtlMinutes = ['/summary', '/daily'].includes(p) ? 60 : 360;
  } else if (p === '/star-up') {
    d.plays = { from: lastfmFrom, to: asOf }; d.libraryRatings = true; d.playlists = true;
    q.set('_cacheSchema', 'marvis-bounded-v2');
  } else if (p === '/library/tracks') {
    d.plays = 'all'; d.library = 'full'; dated = false;
  } else if (p === '/library') {
    d.plays = 'all'; dated = false; d.softTtlMinutes = 60;
  } else if (p === '/library/title-rules') {
    delete d.library; dated = false;
  } else if (p === '/notifications') {
    d.plays = 'all'; d.libraryRatings = true; d.notifications = true; delete d.rules; dated = false; d.softTtlMinutes = 60;
  } else if (p === '/settings/excess-plays') {
    d.plays = 'all'; d.libraryActivity = true; d.excessPlays = true; delete d.rules; dated = false; d.softTtlMinutes = 120;
  } else if (p === '/settings/random-playback') {
    delete d.library; delete d.rules; d.randomPlayback = true; dated = false;
  } else if (p === '/settings/album-favorites') {
    delete d.library; delete d.rules; d.albumFavorites = true; dated = false;
  } else if (p === '/settings/song-merges') {
    dated = false;
  } else if (p === '/integrity/report') {
    d.plays = 'all'; dated = false; d.softTtlMinutes = 360;
  } else if (p === '/history/day') {
    const rawDate = (q.get('date') || today).trim();
    const day = validDate(rawDate) ? rawDate : today;
    q.set('date', day);
    asOf = day;
    d.plays = { from: day, to: day };
  } else if (p === '/release-years') {
    delete d.rules; dated = false;
  } else if (p === '/settings/playlist-ranking/projection') {
    d.plays = 'all'; d.playlistProjection = true; delete d.rules; dated = false; d.softTtlMinutes = 60;
  } else if (p === '/bonus/dashboard') {
    const rawFrom = q.get('from') || add(today, -29);
    const rawTo = q.get('to') || today;
    const from = validDate(rawFrom) ? rawFrom : add(today, -29);
    const to = validDate(rawTo) ? rawTo : today;
    const effAsOf = to < today ? to : today;
    q.set('from', from);
    q.set('to', to);
    asOf = effAsOf;
    d.plays = through(effAsOf);
    d.bonusSettings = true;
    if (effAsOf >= today) d.softTtlMinutes = 360;
  } else if (p === '/bonus/track') {
    if (!q.get('trackId')) return null;
    const rawTo = q.get('to') || '';
    const effAsOf = validDate(rawTo) && rawTo < today ? rawTo : today;
    asOf = effAsOf;
    d.plays = through(effAsOf);
    d.bonusSettings = true;
    if (effAsOf >= today) d.softTtlMinutes = 360;
  } else if (p === '/insights/affinity') {
    d.plays = through(asOf);
  } else if (p === '/insights/affinity-alltime' || p === '/insights/affinity-history') {
    d.plays = through(asOf);
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (p === '/insights/lifecycle') {
    d.plays = through(asOf);
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (p === '/insights/calendar') {
    const rawFrom = (q.get('from') || `${today.slice(0, 4)}-01-01`).trim();
    const rawTo = (q.get('to') || today).trim();
    const from = validDate(rawFrom) ? rawFrom : `${today.slice(0, 4)}-01-01`;
    const to = validDate(rawTo) ? rawTo : today;
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    const effTo = hi < today ? hi : today;
    q.set('from', lo); q.set('to', hi);
    asOf = effTo;
    d.plays = { from: lo, to: effTo };
  } else if (p === '/insights/sessions') {
    const to = (q.get('to') || today).trim();
    const from = (q.get('from') || add(to, -6)).trim();
    if (!validDate(from) || !validDate(to) || from > to) return null;
    const effTo = to < today ? to : today;
    q.set('from', from); q.set('to', to);
    asOf = effTo;
    d.plays = { from, to: effTo };
  } else if (p === '/insights/personal-records') {
    d.plays = through(asOf); d.snapshots = true; d.board = through(asOf); d.albumGroups = true; d.artistRanking = true;
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (p === '/insights/world-map') {
    const rawFrom = (q.get('from') || '').trim();
    const rawTo = (q.get('to') || '').trim();
    const hasRange = validDate(rawFrom) && validDate(rawTo);
    const effTo = hasRange && rawTo < today ? rawTo : today;
    d.plays = hasRange ? { from: rawFrom, to: effTo } : 'all';
    d.artistCountries = true;
    dated = hasRange;
    if (hasRange) asOf = effTo;
    if (!hasRange || effTo >= today) d.softTtlMinutes = 360;
  } else if (p === '/insights/simulator-input') {
    d.plays = through(asOf); d.bonusSettings = true;
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (p === '/insights/affinity-alltime') {
    d.plays = through(asOf); d.bonusSettings = true;
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (p === '/insights/affinity-history') {
    d.plays = through(asOf); d.bonusSettings = true;
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (['/memories/on-this-day', '/memories/on-this-month', '/memories/story'].includes(p)) {
    d.plays = through(asOf);
    if (asOf >= today) d.softTtlMinutes = 360;
  } else if (p === '/board') {
    d.board = 'all'; dated = false;
  } else return null;
  if (p.startsWith('/artist/') || ['/overview','/artists/week','/artists/alltime','/points/artists','/charts/artists','/history/artists'].includes(p)) d.artistRanking=true;
  if (p === '/history/current-streaks') { d.albumGroups=true; q.set('_cacheSchema','current-min2-3-v2'); }
  if (p === '/history/album-streaks') { d.albumGroups=true; q.set('_cacheSchema','archive-min7-v3'); }
  if (dated) q.set('asOf', asOf);
  if (p === '/history/artist-streaks') q.set('_cacheSchema','min7-v2');
  if (p === '/history/song-streaks') q.set('_cacheSchema', 'listening-time-min5-no-accompaniment-v6');
  if (p === '/summary') q.set('_cacheSchema', 'progress-peak-effective-v2');
  if (p === '/daily') q.set('_cacheSchema', 'weekday-average-effective-v2');
  if (p.startsWith('/song/')) q.set('_cacheSchema', 'rank-replay-effective-v4');
  if (p.startsWith('/artist/') || p === '/artists/alltime') q.set('_cacheSchema', 'artist-effective-v1');
  if (p === '/history/period') q.set('_cacheSchema', 'effective-checkpoints-v1');
  if (p === '/charts/songs' && (q.get('window') ?? '1m') === 'at') q.set('_cacheSchema', 'alltime-rule-v2');
  if (p === '/insights/lifecycle' || p === '/insights/personal-records' || p === '/history/eras-input' || p === '/insights/simulator-input') {
    q.delete('v'); q.delete('t');
  }
  const query = [...q.entries()].sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  return { key: p + '?' + new URLSearchParams(query).toString(), dependencies: d };
}

export function memoDependencies(key: string): CacheDependencies | null {
  const vnToday = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  // The formula is already part of the key. Use revision caching for this
  // newer key as well, so rank-setting writes cannot evict every closed month.
  const formulaChart = key.match(/^songs-at-v2\|(\d{4}-\d{2}-\d{2})\|[^|]+$/);
  if (formulaChart && validDate(formulaChart[1])) return { ...base(), plays: through(formulaChart[1]), ...(formulaChart[1] >= vnToday ? { softTtlMinutes: 360 } : {}) };
  const match = key.match(/^(artist-ranks|songs-at|ratings|month-totals|points)\|(\d{4}-\d{2}-\d{2})$/);
  if (match && validDate(match[2])) return {
    ...base(), plays: through(match[2]),
    ...(['artist-ranks','points'].includes(match[1]) ? { artistRanking: true } : {}),
    ...(match[1] === 'ratings' ? { libraryRatings: true } : {}),
    ...(match[1] === 'points' ? { board: through(match[2]) } : {}),
    ...(match[2] >= vnToday ? { softTtlMinutes: 360 } : {}),
  };
  const discovery = key.match(/^discovery-tracks:v2:(\d{4}-\d{2}-\d{2})$/);
  if (discovery) return { library: 'core', libraryActivity: true, libraryRatings: true, plays: through(discovery[1]), ...(discovery[1] >= vnToday ? { softTtlMinutes: 360 } : {}) };
  if (key === 'search-index') return { library: 'core', plays: 'all', softTtlMinutes: 360 };
  if (key === 'album-activity') return { library: 'core', plays: 'all', softTtlMinutes: 120 };
  return null;
}

/** Index lookups on small mutation counters, never scans the play log. */
export function revisionQuery(d: CacheDependencies) {
  const args: string[] = [];
  const bind = (s: string) => { args.push(s); return '?' + args.length; };
  const counter = (domain: string, period = '*') => `COALESCE((SELECT revision FROM cache_revisions WHERE domain=${bind(domain)} AND period=${bind(period)}),0)`;
  const sum = (domain: string, from: string, to: string) => `COALESCE((SELECT SUM(revision) FROM cache_revisions WHERE domain=${bind(domain)} AND period BETWEEN ${bind(from)} AND ${bind(to)}),0)`;
  const range = (domain: string, r: DateRange | 'all') => {
    if (r === 'all') return counter(domain);
    if (r.from > r.to) return '0';
    const a = r.from.slice(0, 7), b = r.to.slice(0, 7);
    const terms: string[] = [];
    // Complete middle months use one counter each; boundary months use exact day counters.
    if (a === b) terms.push(sum(domain + '-day', r.from, r.to));
    else {
      terms.push(sum(domain + '-month', a + '~', add(r.to.slice(0, 8) + '01', -1).slice(0, 7)));
      terms.push(sum(domain + '-day', r.from, a + '-31'));
      terms.push(sum(domain + '-day', b + '-01', r.to));
    }
    // Orphan/unknown board dates must invalidate all point views until repaired.
    if (domain === 'board') terms.push(counter('board-day', 'unknown'));
    return '(' + terms.join('+') + ')';
  };
  const structural = ['1'];
  if (d.artistRanking) structural.push("COALESCE((SELECT value FROM settings WHERE key='artist_rank_excludes_v1'),'[]')");
  if (d.playlistProjection) structural.push(counter('playlist-projection'));
  if (d.bonusSettings) structural.push("COALESCE((SELECT value FROM settings WHERE key='all_time_ranking_formula_v1'),'')");
  if (d.artistCountries) structural.push("COALESCE((SELECT value FROM settings WHERE key='artist-countries:v1'),'')");
  if (d.excessPlays) structural.push(counter('excess-plays'));
  if (d.notifications) structural.push(counter('notifications'));
  if (d.randomPlayback) structural.push(counter('random-playback'));
  if (d.albumFavorites) structural.push(counter('album-favorites'));
  // Native playlist imports always bump this counter, even without a track change.
  if (d.playlists) structural.push("COALESCE((SELECT value FROM settings WHERE key='data_version'),'0')");
  if (d.albumGroups) structural.push("COALESCE((SELECT value FROM settings WHERE key='album_groups_v1'),'')");
  if (d.library === 'full') structural.push('COALESCE((SELECT generation FROM library_generation WHERE id=1),0)');
  if (d.library === 'core') structural.push(counter('library-core'));
  if (d.library === 'history') structural.push(counter('library-history'));
  if (d.libraryRatings) structural.push(counter('library-ratings'));
  if (d.rules) structural.push(counter('rules'));
  if (d.plays) {
    // Toggling a rule changes effective rankings immediately (structural, not play-only).
    structural.push(counter('bonus-rules'));
  }
  if (d.snapshots) structural.push(counter('snapshots'));
  if (d.board) structural.push(range('board', d.board));
  const playParts: string[] = [];
  if (d.plays) {
    playParts.push(range('plays', d.plays));
    playParts.push(range('bonus', d.plays));
  }
  // Passive native play/skip/last_played counters are listening activity, not structural edits.
  if (d.libraryActivity) playParts.push(counter('library-activity'));
  const structSql = structural.map(p => `CAST(${p} AS TEXT)`).join(" || ':' || ");
  const playSql = playParts.length ? playParts.map(p => `CAST(${p} AS TEXT)`).join(" || ':' || ") : "'0'";
  return { sql: `(${structSql}) || '|' || (${playSql})`, args };
}

const flights = new WeakMap<object, Map<string, Promise<{body: string; status: number; headers: Record<string, string>}>>>();
export const STATISTICS_CACHE_SCHEMA = 'dependencies-v2:inactivity-ranking-v1:';
const SCHEMA = STATISTICS_CACHE_SCHEMA;
/** No TTL for exact revision match; optional softTtlMinutes reuses cached body when only plays/activity changed. */
export async function cachedByDependencies(
  env: Env,
  key: string,
  dependencies: CacheDependencies,
  compute: () => Promise<Response>,
  budget: BudgetMode = 'normal',
): Promise<Response> {
  key = SCHEMA + env.LASTFM_FROM + ':' + key;
  const query = revisionQuery(dependencies);
  const getRevision = () => env.DB.prepare(`SELECT ${query.sql} AS revision`).bind(...query.args).first<{revision: string}>();
  let revision: string;
  try { revision = (await getRevision())!.revision; }
  catch { return compute(); } // Missing optional cache schema must not prevent serving data.
  const baseSoftTtl = Number(dependencies.softTtlMinutes ?? 0);
  const effectiveSoftTtl = budget === 'normal'
    ? baseSoftTtl
    : baseSoftTtl > 0 ? 1440 : 60;
  const structPrefix = revision.slice(0, revision.lastIndexOf('|') + 1);
  const hit = effectiveSoftTtl > 0 && structPrefix
    ? await env.DB.prepare(
        `SELECT body, created_at, revision FROM dependency_cache
         WHERE key=?1 AND (revision=?2 OR (substr(revision, 1, length(?3))=?3 AND created_at >= datetime('now', ?4)))`,
      ).bind(key, revision, structPrefix, `-${effectiveSoftTtl} minutes`).first<{body: string; created_at: string; revision: string}>().catch(() => null)
    : await env.DB.prepare('SELECT body, created_at, revision FROM dependency_cache WHERE key=?1 AND revision=?2').bind(key, revision).first<{body: string; created_at: string; revision: string}>().catch(() => null);
  if (hit) {
    const policy = hit.revision === revision ? 'dependencies' : budget !== 'normal' ? 'dependencies-conserve' : 'dependencies-soft';
    return new Response(hit.body, { headers: { 'content-type': 'application/json', 'x-cache': 'hit', 'x-cache-policy': policy, 'x-cache-created-at': hit.created_at } });
  }
  const isHeavyColdMiss = baseSoftTtl > 0
    || (key.includes('asOf=') && !key.includes('/insights/sessions') && !key.includes('/insights/calendar'));
  if (budget === 'shed' && isHeavyColdMiss) {
    // Before returning 503, serve the newest cached snapshot of the same route (e.g. yesterday's asOf or prior revision)
    // so the app stays 100% readable with zero heavy cold compute (~2 rows read).
    const qIdx = key.indexOf('?');
    const prefix = qIdx >= 0 ? key.slice(0, qIdx + 1) : key;
    const suffix = qIdx >= 0 ? key.slice(qIdx + 1).replace(/(?:^|&)asOf=\d{4}-\d{2}-\d{2}/, '').replace(/^&/, '') : '';
    const stale = await env.DB.prepare(
      `SELECT body, created_at FROM dependency_cache
       WHERE key = (
         SELECT key FROM dependency_cache
         WHERE key >= ?1 AND key < ?2 AND (?3 = '' OR instr(key, ?3) > 0)
         ORDER BY created_at DESC LIMIT 1
       )`,
    ).bind(prefix, prefix + '\uffff', suffix).first<{body: string; created_at: string}>().catch(() => null);
    if (stale) {
      return new Response(stale.body, {
        headers: { 'content-type': 'application/json', 'x-cache': 'hit', 'x-cache-policy': 'budget-stale', 'x-cache-created-at': stale.created_at },
      });
    }
    return new Response(
      JSON.stringify({
        error: 'd1_budget_guard',
        message: 'Hệ thống đang bảo vệ hạn mức D1 miễn phí trong ngày; thống kê nặng sẽ tự làm mới sau 07:00 sáng.',
      }),
      { status: 503, headers: { 'content-type': 'application/json', 'x-cache': 'bypass', 'x-cache-policy': 'budget-shed' } },
    );
  }
  // Same request DB wrapper is shared by nested memos. Cross-request coalescing uses the raw D1 binding.
  const dbKey = (env.DB as any).__cacheIdentity ?? env.DB;
  let map = flights.get(dbKey);
  if (!map) { map = new Map(); flights.set(dbKey, map); }
  const flightKey = key + ':' + revision;
  const shared = map.has(flightKey);
  if (!shared) {
    const task = (async () => {
      const res = await compute();
      const body = await res.text();
      if (res.status === 200 && body.length <= 1_500_000) {
        try {
          // One atomic compare-and-write: a sync during compute cannot publish stale output as current.
          const n = query.args.length;
          await env.DB.prepare(`INSERT OR REPLACE INTO dependency_cache(key,revision,body,created_at)
            SELECT ?${n+1},?${n+2},?${n+3},datetime('now') WHERE (${query.sql})=?${n+2}`)
            .bind(...query.args, key, revision, body).run();
        } catch { /* Optional persistence, preserve the computed response. */ }
      }
      return { body, status: res.status, headers: Object.fromEntries(res.headers) };
    })();
    map.set(flightKey, task);
  }
  try {
    const value = await map.get(flightKey)!;
    return new Response(value.body, { status: value.status, headers: { ...value.headers, 'x-cache': shared ? 'coalesced' : 'miss', 'x-cache-policy': 'dependencies' } });
  } finally { if (!shared) map.delete(flightKey); }
}

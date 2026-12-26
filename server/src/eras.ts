import type { Env } from "./index";

const WHO = "COALESCE(NULLIF(t.album_artist,''),NULLIF(t.artist,''),NULLIF(p.artist,''))";
const WEEK_START_SQL = "date(p.play_date, '-' || ((CAST(strftime('%w', p.play_date) AS INTEGER) + 6) % 7) || ' days')";

function isoWeekStart(ymd: string): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return ymd;
  const d = new Date(ms);
  const diff = (d.getUTCDay() + 6) % 7;
  return new Date(ms - diff * 86400000).toISOString().slice(0, 10);
}

/**
 * Read-only monthly & weekly canonical aggregates for F10 Musical Eras.
 * Excludes bonus events and undated baseline counts.
 */
export async function musicalErasInput(env: Env, asOf: string) {
  const [artistRows, dayRows, albumRows, songRows, wArtistRows, wDayRows, wAlbumRows, wSongRows, wHourRows, wDateRows] = await env.DB.batch<any>([
    env.DB.prepare(`
      SELECT substr(p.play_date, 1, 7) AS month,
             ${WHO} AS artist,
             SUM(p.play_milli) / 1000.0 AS plays,
             SUM(COALESCE(t.duration_s, 0) * p.play_milli) / 1000.0 AS durationSeconds
      FROM effective_plays p
      LEFT JOIN tracks t ON t.id = p.track_id
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
      GROUP BY 1, 2
      HAVING plays > 0
      ORDER BY 1 ASC, plays DESC
    `).bind(asOf),
    env.DB.prepare(`
      SELECT substr(p.play_date, 1, 7) AS month,
             COUNT(DISTINCT p.play_date) AS activeDays,
             SUM(p.play_milli) / 1000.0 AS totalPlays
      FROM effective_plays p
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
      GROUP BY 1
      ORDER BY 1 ASC
    `).bind(asOf),
    env.DB.prepare(`
      SELECT substr(p.play_date, 1, 7) AS month,
             ${WHO} AS artist,
             t.album AS album,
             SUM(p.play_milli) / 1000.0 AS plays,
             SUM(COALESCE(t.duration_s, 0) * p.play_milli) / 1000.0 AS durationSeconds
      FROM effective_plays p
      JOIN tracks t ON t.id = p.track_id
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
        AND t.album IS NOT NULL AND t.album <> ''
      GROUP BY 1, 2, 3
      HAVING plays >= 2
      ORDER BY 1 ASC, plays DESC
    `).bind(asOf),
    env.DB.prepare(`
      SELECT substr(p.play_date, 1, 7) AS month,
             t.id AS trackId,
             t.title AS title,
             ${WHO} AS artist,
             SUM(p.play_milli) / 1000.0 AS plays,
             SUM(COALESCE(t.duration_s, 0) * p.play_milli) / 1000.0 AS durationSeconds
      FROM effective_plays p
      JOIN tracks t ON t.id = p.track_id
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
      GROUP BY 1, 2
      HAVING plays >= 2
      ORDER BY 1 ASC, plays DESC
    `).bind(asOf),
    env.DB.prepare(`
      SELECT ${WEEK_START_SQL} AS week,
             ${WHO} AS artist,
             SUM(p.play_milli) / 1000.0 AS plays,
             SUM(COALESCE(t.duration_s, 0) * p.play_milli) / 1000.0 AS durationSeconds
      FROM effective_plays p
      LEFT JOIN tracks t ON t.id = p.track_id
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
      GROUP BY 1, 2
      HAVING plays > 0
      ORDER BY 1 ASC, durationSeconds DESC, plays DESC
    `).bind(asOf),
    env.DB.prepare(`
      SELECT ${WEEK_START_SQL} AS week,
             MIN(p.play_date) AS startDate,
             MAX(p.play_date) AS endDate,
             COUNT(DISTINCT p.play_date) AS activeDays,
             SUM(p.play_milli) / 1000.0 AS totalPlays
      FROM effective_plays p
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
      GROUP BY 1
      ORDER BY 1 ASC
    `).bind(asOf),
    env.DB.prepare(`
      SELECT ${WEEK_START_SQL} AS week,
             ${WHO} AS artist,
             t.album AS album,
             SUM(p.play_milli) / 1000.0 AS plays,
             SUM(COALESCE(t.duration_s, 0) * p.play_milli) / 1000.0 AS durationSeconds
      FROM effective_plays p
      JOIN tracks t ON t.id = p.track_id
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
        AND t.album IS NOT NULL AND t.album <> ''
      GROUP BY 1, 2, 3
      HAVING plays >= 1
      ORDER BY 1 ASC, durationSeconds DESC, plays DESC
    `).bind(asOf),
    env.DB.prepare(`
      SELECT ${WEEK_START_SQL} AS week,
             t.id AS trackId,
             t.title AS title,
             ${WHO} AS artist,
             SUM(p.play_milli) / 1000.0 AS plays,
             SUM(COALESCE(t.duration_s, 0) * p.play_milli) / 1000.0 AS durationSeconds
      FROM effective_plays p
      JOIN tracks t ON t.id = p.track_id
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
      GROUP BY 1, 2
      HAVING plays >= 1
      ORDER BY 1 ASC, durationSeconds DESC, plays DESC
    `).bind(asOf),
    env.DB.prepare(`
      SELECT ${WEEK_START_SQL} AS week,
             p.hour AS hour,
             SUM(p.play_milli) / 1000.0 AS plays
      FROM effective_plays p
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
        AND p.hour IS NOT NULL AND p.hour BETWEEN 0 AND 23
      GROUP BY 1, 2
      HAVING plays > 0
      ORDER BY 1 ASC, 2 ASC
    `).bind(asOf),
    env.DB.prepare(`
      SELECT DISTINCT ${WEEK_START_SQL} AS week,
             p.play_date AS playDate
      FROM effective_plays p
      WHERE p.source <> 'bonus'
        AND p.play_date IS NOT NULL AND p.play_date <> ''
        AND p.play_date <= ?1
      ORDER BY 1 ASC, 2 ASC
    `).bind(asOf),
  ]);

  const monthMap = new Map<string, any>();
  const ensure = (ym: string) => {
    let m = monthMap.get(ym);
    if (!m) {
      m = { month: ym, totalPlays: 0, activeDays: 0, durationSeconds: 0, unknownArtistPlays: 0, artists: [], albums: [], songs: [] };
      monthMap.set(ym, m);
    }
    return m;
  };

  for (const r of dayRows.results) {
    if (!r.month) continue;
    const m = ensure(String(r.month));
    m.activeDays = Number(r.activeDays) || 0;
    m.totalPlays = Number(r.totalPlays) || 0;
  }

  for (const r of artistRows.results) {
    if (!r.month) continue;
    const m = ensure(String(r.month));
    const plays = Number(r.plays) || 0;
    const dur = Number(r.durationSeconds) || 0;
    m.durationSeconds += dur;
    if (r.artist) m.artists.push({ artist: String(r.artist), plays, durationSeconds: dur });
    else m.unknownArtistPlays += plays;
  }

  for (const r of albumRows.results) {
    if (!r.month || !r.album) continue;
    const m = ensure(String(r.month));
    if (m.albums.length < 15) {
      m.albums.push({ artist: String(r.artist || ''), album: String(r.album), plays: Number(r.plays) || 0, durationSeconds: Number(r.durationSeconds) || 0 });
    }
  }

  for (const r of songRows.results) {
    if (!r.month || !r.title) continue;
    const m = ensure(String(r.month));
    if (m.songs.length < 15) {
      m.songs.push({ trackId: String(r.trackId || ''), title: String(r.title), artist: String(r.artist || ''), plays: Number(r.plays) || 0, durationSeconds: Number(r.durationSeconds) || 0 });
    }
  }

  const currentMonth = asOf.slice(0, 7);
  const months = [...monthMap.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(m => ({ ...m, provisional: m.month === currentMonth }));

  const weekMap = new Map<string, any>();
  const ensureWeek = (wk: string) => {
    let w = weekMap.get(wk);
    if (!w) {
      w = { week: wk, startDate: wk, endDate: wk, totalPlays: 0, activeDays: 0, durationSeconds: 0, unknownArtistPlays: 0, artists: [], albums: [], songs: [], hours: {} as Record<string, number>, activeDates: [] as string[] };
      weekMap.set(wk, w);
    }
    return w;
  };

  for (const r of wDayRows.results) {
    if (!r.week) continue;
    const w = ensureWeek(String(r.week));
    w.startDate = String(r.startDate || r.week);
    w.endDate = String(r.endDate || r.week);
    w.activeDays = Number(r.activeDays) || 0;
    w.totalPlays = Number(r.totalPlays) || 0;
  }

  for (const r of wArtistRows.results) {
    if (!r.week) continue;
    const w = ensureWeek(String(r.week));
    const plays = Number(r.plays) || 0;
    const dur = Number(r.durationSeconds) || 0;
    w.durationSeconds += dur;
    if (r.artist) w.artists.push({ artist: String(r.artist), plays, durationSeconds: dur });
    else w.unknownArtistPlays += plays;
  }

  for (const r of wAlbumRows.results) {
    if (!r.week || !r.album) continue;
    const w = ensureWeek(String(r.week));
    if (w.albums.length < 10) {
      w.albums.push({ artist: String(r.artist || ''), album: String(r.album), plays: Number(r.plays) || 0, durationSeconds: Number(r.durationSeconds) || 0 });
    }
  }

  for (const r of wSongRows.results) {
    if (!r.week || !r.title) continue;
    const w = ensureWeek(String(r.week));
    if (w.songs.length < 10) {
      w.songs.push({ trackId: String(r.trackId || ''), title: String(r.title), artist: String(r.artist || ''), plays: Number(r.plays) || 0, durationSeconds: Number(r.durationSeconds) || 0 });
    }
  }

  for (const r of wHourRows.results) {
    if (!r.week || r.hour == null) continue;
    const w = ensureWeek(String(r.week));
    const h = String(Number(r.hour));
    w.hours[h] = (w.hours[h] || 0) + (Number(r.plays) || 0);
  }

  for (const r of wDateRows.results) {
    if (!r.week || !r.playDate) continue;
    const w = ensureWeek(String(r.week));
    w.activeDates.push(String(r.playDate));
  }

  const currentWeek = isoWeekStart(asOf);
  const weeks = [...weekMap.values()]
    .sort((a, b) => a.week.localeCompare(b.week))
    .map(w => ({ ...w, provisional: w.week === currentWeek }));

  return { asOf, months, weeks };
}

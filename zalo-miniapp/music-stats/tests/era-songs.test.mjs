import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadSongs() {
  const res = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/era-songs.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    alias: { '@': path.join(root, 'src') },
  });
  return import(`data:text/javascript;base64,${Buffer.from(res.outputFiles[0].text).toString('base64')}`);
}

function makeWeek(week, songs) {
  const totalPlays = songs.reduce((s, x) => s + x.plays, 0);
  return {
    week,
    startDate: week,
    endDate: new Date(Date.parse(`${week}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10),
    totalPlays: Math.max(totalPlays, 10),
    activeDays: 5,
    durationSeconds: totalPlays * 240,
    artists: [],
    albums: [],
    songs,
  };
}

// ---------------------------------------------------------------------------
// F35 · Era Signature Songs tests
// ---------------------------------------------------------------------------

test('F35: n=40, m=80, T=50, w=6, W=8 => 67 pts; adding 30 plays outside Era drops score to 55', async () => {
  const { computeEraSignatureSongs } = await loadSongs();
  // 8 weeks in Era: TopSong has 10/wk (m=80), TargetSong has 40 plays across 6 weeks
  const eraWeeks = [];
  for (let i = 0; i < 8; i++) {
    const day = String(1 + i * 7).padStart(2, '0');
    const wk = `2025-01-${day > '28' ? '28' : day}`; // unique week keys
    const weekStr = new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10);
    const songs = [{ trackId: 'top', title: 'Top Song', artist: 'Band', plays: 10 }];
    if (i < 6) {
      // 6 weeks summing to 40 plays: 7,7,7,7,6,6
      songs.push({ trackId: 'target', title: 'Target Song', artist: 'Band', plays: i < 4 ? 7 : 6 });
    }
    if (i === 0) {
      songs.push({ trackId: 'one', title: 'One Play', artist: 'Band', plays: 1 }); // must be excluded (< 5)
    }
    eraWeeks.push(makeWeek(weekStr, songs));
  }

  const outsideWeek1 = makeWeek('2025-06-02', [{ trackId: 'target', title: 'Target Song', artist: 'Band', plays: 10 }]);
  const segment = {
    kind: 'era',
    id: 'era:1',
    boundaryKey: 'v6:1',
    startMonth: '2025-01',
    endMonth: '2025-02',
    months: ['2025-01', '2025-02'],
    monthCount: 2,
    defaultLabel: 'Band · 6/1–2/3/25',
    totalPlays: 121,
    totalDurationSeconds: 29040,
    activeDays: 40,
    knownArtistCoveragePct: 100,
    topArtists: [],
    topAlbums: [],
    topSongs: [],
    newArtists: [],
    returningArtists: [],
    rawWeeks: eraWeeks,
  };

  const r1 = computeEraSignatureSongs(segment, [...eraWeeks, outsideWeek1], []);
  assert.equal(r1.available, true);
  assert.ok(!r1.songs.some(s => s.trackId === 'one'), '1-play song must not pass threshold n >= 5');
  const target1 = r1.songs.find(s => s.trackId === 'target');
  assert.equal(target1?.score, 67); // 100 * (0.4*(40/80) + 0.4*(40/50) + 0.2*(6/8)) = 20 + 32 + 15 = 67

  // Adding 30 more plays outside Era => T=80 => 20 + 20 + 15 = 55
  const outsideWeek2 = makeWeek('2025-07-07', [{ trackId: 'target', title: 'Target Song', artist: 'Band', plays: 30 }]);
  const r2 = computeEraSignatureSongs(segment, [...eraWeeks, outsideWeek1, outsideWeek2], []);
  const target2 = r2.songs.find(s => s.trackId === 'target');
  assert.equal(target2?.score, 55);
});

// ---------------------------------------------------------------------------
// F42 · Forgotten Gems tests
// ---------------------------------------------------------------------------

test('F42: 179 days excluded, 180 days included; rank 11 with 12/200 (6%) qualifies; played yesterday excluded', async () => {
  const { computeEraForgottenGems, buildForgottenGemsQueue } = await loadSongs();
  const songs = [];
  for (let i = 1; i <= 10; i++) {
    songs.push({ trackId: `t${i}`, title: `Track ${i}`, artist: 'Band', plays: 15 });
  }
  // Rank 11: 12/200 = 6% >= 5% and >= 10 plays
  songs.push({ trackId: 't11', title: 'Rank 11 Gem', artist: 'Band', plays: 12 });

  const oldWeek = makeWeek('2025-01-06', songs);
  const recentWeek = makeWeek('2026-12-14', [{ trackId: 'other', title: 'Other', artist: 'Other', plays: 20 }]);

  const segment = {
    kind: 'era',
    id: 'era:old',
    boundaryKey: 'v6:old',
    startMonth: '2025-01',
    endMonth: '2025-01',
    months: ['2025-01'],
    monthCount: 1,
    defaultLabel: 'Band · 6/1–12/1/25',
    totalPlays: 200,
    totalDurationSeconds: 48000,
    activeDays: 5,
    knownArtistCoveragePct: 100,
    topArtists: [],
    topAlbums: [],
    topSongs: [],
    newArtists: [],
    returningArtists: [],
    rawWeeks: [oldWeek],
  };

  const asOf = '2026-12-23';
  const library = [
    // t1: 179 days before 2026-12-23 => 2026-06-27 (excluded!)
    { id: 't1', persistentId: 'p1', artist: 'Band', title: 'Track 1', duration_s: 300, last_played: '2026-06-27' },
    // t2: 180 days before 2026-12-23 => 2026-06-26 (included!)
    { id: 't2', persistentId: 'p2', artist: 'Band', title: 'Track 2', duration_s: 300, last_played: '2026-06-26' },
    // t3: played yesterday in another playlist => excluded!
    { id: 't3', persistentId: 'p3', artist: 'Band', title: 'Track 3', duration_s: 300, last_played: '2026-12-22' },
    // t11: rank 11 with 6% share, last played 2025-01-12 => included!
    { id: 't11', persistentId: 'p11', artist: 'Band', title: 'Rank 11 Gem', duration_s: 300, last_played: '2025-01-12' },
  ];

  const res = computeEraForgottenGems(segment, [oldWeek, recentWeek], library, asOf);
  assert.equal(res.available, true);
  assert.ok(!res.gems.some(g => g.trackId === 't1'), '179 days must be excluded');
  assert.ok(res.gems.some(g => g.trackId === 't2'), '180 days must be included');
  assert.ok(!res.gems.some(g => g.trackId === 't3'), 'Played yesterday must be excluded');
  assert.ok(res.gems.some(g => g.trackId === 't11'), 'Rank 11 with 12/200 (6%) must qualify');

  const q = buildForgottenGemsQueue(res.gems, 45);
  assert.equal(q.length, 2); // t2 and t11 (only ones in library)
  assert.equal(q[0].persistentId, 'p2');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModules() {
  const buildOne = async (rel) => {
    const res = await esbuild.build({
      entryPoints: [path.join(root, rel)],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      alias: { '@': path.join(root, 'src') },
    });
    return import(`data:text/javascript;base64,${Buffer.from(res.outputFiles[0].text).toString('base64')}`);
  };
  const eras = await buildOne('src/lib/musical-eras.ts');
  const analytics = await buildOne('src/lib/era-analytics.ts');
  return { ...eras, ...analytics };
}

function makeWeek(week, artists, opts = {}) {
  const totalPlays = artists.reduce((s, a) => s + a.plays, 0);
  const totalDur = artists.reduce((s, a) => s + (a.durationSeconds ?? a.plays * 240), 0);
  return {
    week,
    startDate: opts.startDate || week,
    endDate: opts.endDate || new Date(Date.parse(`${week}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10),
    totalPlays,
    activeDays: opts.activeDays ?? 5,
    durationSeconds: totalDur,
    artists: artists.map(a => ({
      artist: a.artist,
      plays: a.plays,
      durationSeconds: a.durationSeconds ?? a.plays * 240,
    })),
    albums: opts.albums || [],
    songs: opts.songs || [],
    provisional: !!opts.provisional,
  };
}

// ---------------------------------------------------------------------------
// F33 · Era Lifecycle tests
// ---------------------------------------------------------------------------

test('F33: 10% -> 25% -> 50% -> 42% -> 30% detects Peak at week 3, Rise +40pp, Decline -20pp', async () => {
  const { detectLifecyclePhases } = await loadModules();
  const shares = [10, 25, 50, 42, 30];
  const points = shares.map((s, i) => ({
    week: `2025-01-0${i + 1}`,
    startDate: `2025-01-0${i + 1}`,
    endDate: `2025-01-0${i + 1}`,
    shortLabel: `${i + 1}/1`,
    dateRangeLabel: `${i + 1}/1`,
    missing: false,
    provisional: false,
    sharePct: s,
    artistPlays: s,
    artistDurationSeconds: s * 240,
    totalPlays: 100,
    totalDurationSeconds: 24000,
    activeDays: 5,
  }));

  const phases = detectLifecyclePhases(points, { ongoing: false, hadZeroBeforeEra: true, leadAtStart: false });
  assert.equal(phases.peakWeek, '2025-01-03');
  assert.equal(phases.peakSharePct, 50);
  assert.equal(phases.rise?.gainPct, 40);
  assert.equal(phases.decline?.dropPct, 20);
  assert.equal(phases.emergenceWeek, '2025-01-01');
});

test('F33: missing week breaks Decline streak (50%, missing, 20% => no Decline)', async () => {
  const { detectLifecyclePhases } = await loadModules();
  const points = [
    { week: '2025-02-03', startDate: '2025-02-03', endDate: '2025-02-09', shortLabel: '3/2', dateRangeLabel: '3/2', missing: false, provisional: false, sharePct: 50, artistPlays: 50, artistDurationSeconds: 12000, totalPlays: 100, totalDurationSeconds: 24000, activeDays: 5 },
    { week: '2025-02-10', startDate: '2025-02-10', endDate: '2025-02-16', shortLabel: '10/2', dateRangeLabel: '10/2', missing: true, provisional: false, sharePct: null, artistPlays: 0, artistDurationSeconds: 0, totalPlays: 0, totalDurationSeconds: 0, activeDays: 0 },
    { week: '2025-02-17', startDate: '2025-02-17', endDate: '2025-02-23', shortLabel: '17/2', dateRangeLabel: '17/2', missing: false, provisional: false, sharePct: 30, artistPlays: 30, artistDurationSeconds: 7200, totalPlays: 100, totalDurationSeconds: 24000, activeDays: 5 },
    { week: '2025-02-24', startDate: '2025-02-24', endDate: '2025-03-02', shortLabel: '24/2', dateRangeLabel: '24/2', missing: false, provisional: false, sharePct: 20, artistPlays: 20, artistDurationSeconds: 4800, totalPlays: 100, totalDurationSeconds: 24000, activeDays: 5 },
  ];

  const phases = detectLifecyclePhases(points, { ongoing: false, hadZeroBeforeEra: false, leadAtStart: true });
  assert.equal(phases.peakWeek, '2025-02-03');
  assert.equal(phases.decline, undefined);
});

test('F33: co-headliners can peak in different weeks', async () => {
  const { segmentWeeklyMusicalEras, computeEraLifecycle } = await loadModules();
  const weeks = [
    makeWeek('2025-03-03', [{ artist: 'Band A', plays: 60 }, { artist: 'Band B', plays: 20 }, { artist: 'Other', plays: 20 }]),
    makeWeek('2025-03-10', [{ artist: 'Band A', plays: 45 }, { artist: 'Band B', plays: 45 }, { artist: 'Other', plays: 10 }]),
    makeWeek('2025-03-17', [{ artist: 'Band A', plays: 35 }, { artist: 'Band B', plays: 55 }, { artist: 'Other', plays: 10 }]),
  ];
  const res = segmentWeeklyMusicalEras(weeks);
  const era = res.segments.find(s => s.kind === 'era');
  assert.ok(era);
  const lc = computeEraLifecycle(era, weeks, 'Band B');
  assert.equal(lc.series.length, 2);
  assert.equal(lc.series[0].phases.peakWeek, '2025-03-03');
  assert.equal(lc.series[1].phases.peakWeek, '2025-03-17');
});

// ---------------------------------------------------------------------------
// F37 · Era Transition Analysis tests
// ---------------------------------------------------------------------------

test('F37: A/B/C 60/30/10 -> 10/50/40 computes -50/+20/+30 pp and TVD 0.50', async () => {
  const { segmentWeeklyMusicalEras, computeEraTransitionAnalysis } = await loadModules();
  const weeks = [
    makeWeek('2025-04-07', [{ artist: 'A', plays: 60 }, { artist: 'B', plays: 30 }, { artist: 'C', plays: 10 }]),
    makeWeek('2025-04-14', [{ artist: 'A', plays: 60 }, { artist: 'B', plays: 30 }, { artist: 'C', plays: 10 }]),
    makeWeek('2025-04-21', [{ artist: 'A', plays: 60 }, { artist: 'B', plays: 30 }, { artist: 'C', plays: 10 }]),
    makeWeek('2025-04-28', [{ artist: 'A', plays: 10 }, { artist: 'B', plays: 50 }, { artist: 'C', plays: 40 }]),
    makeWeek('2025-05-05', [{ artist: 'A', plays: 10 }, { artist: 'B', plays: 50 }, { artist: 'C', plays: 40 }]),
    makeWeek('2025-05-12', [{ artist: 'A', plays: 10 }, { artist: 'B', plays: 50 }, { artist: 'C', plays: 40 }]),
  ];
  const res = segmentWeeklyMusicalEras(weeks);
  const eras = res.segments.filter(s => s.kind === 'era');
  assert.equal(eras.length, 2);
  const tr = computeEraTransitionAnalysis(eras[0], eras[1], res.segments);
  assert.equal(tr.available, true);
  assert.equal(tr.tvd, 0.5);
  assert.equal(tr.topFallers[0].artist, 'A');
  assert.equal(tr.topFallers[0].deltaPct, -50);
  const riserC = tr.topRisers.find(r => r.artist === 'C');
  const riserB = tr.topRisers.find(r => r.artist === 'B');
  assert.equal(riserC?.deltaPct, 30);
  assert.equal(riserB?.deltaPct, 20);
  assert.ok(tr.v6Decision, 'Must carry v6 boundary decision trace');
});

test('F37: blocks comparison across >14-day v6 gap', async () => {
  const { segmentWeeklyMusicalEras, computeEraTransitionAnalysis } = await loadModules();
  const weeks = [
    makeWeek('2025-04-07', [{ artist: 'A', plays: 50 }]),
    makeWeek('2025-04-14', [{ artist: 'A', plays: 50 }]),
    makeWeek('2025-04-21', [{ artist: 'A', plays: 50 }]),
    // 28-day gap
    makeWeek('2025-05-19', [{ artist: 'B', plays: 50 }]),
    makeWeek('2025-05-26', [{ artist: 'B', plays: 50 }]),
    makeWeek('2025-06-02', [{ artist: 'B', plays: 50 }]),
  ];
  const res = segmentWeeklyMusicalEras(weeks);
  const eras = res.segments.filter(s => s.kind === 'era');
  assert.equal(eras.length, 2);
  const tr = computeEraTransitionAnalysis(eras[0], eras[1], res.segments);
  assert.equal(tr.available, false);
});

// ---------------------------------------------------------------------------
// F48 · Next Era Radar tests
// ---------------------------------------------------------------------------

test('F48: challenger 6% -> 18% with >= 5 plays and far from leader => Emerging', async () => {
  const { segmentWeeklyMusicalEras, computeNextEraRadar } = await loadModules();
  const weeks = [
    makeWeek('2026-11-02', [{ artist: 'Anchor', plays: 70 }, { artist: 'Rising', plays: 6 }, { artist: 'Other', plays: 24 }]),
    makeWeek('2026-11-09', [{ artist: 'Anchor', plays: 70 }, { artist: 'Rising', plays: 6 }, { artist: 'Other', plays: 24 }]),
    makeWeek('2026-11-16', [{ artist: 'Anchor', plays: 70 }, { artist: 'Rising', plays: 6 }, { artist: 'Other', plays: 24 }]),
    makeWeek('2026-11-23', [{ artist: 'Anchor', plays: 62 }, { artist: 'Rising', plays: 18 }, { artist: 'Other', plays: 20 }], { provisional: true, activeDays: 3 }),
  ];
  const res = segmentWeeklyMusicalEras(weeks);
  const radar = computeNextEraRadar(res, weeks);
  assert.equal(radar.available, true);
  assert.equal(radar.status, 'Emerging');
  const rising = radar.challengers.find(c => c.artist === 'Rising');
  assert.ok(rising);
  assert.equal(rising.deltaPct, 12);
});

test('F48: challenger 18% -> 31% when anchor is 34% => Challenging', async () => {
  const { segmentWeeklyMusicalEras, computeNextEraRadar } = await loadModules();
  const weeks = [
    makeWeek('2026-11-02', [{ artist: 'Anchor', plays: 50 }, { artist: 'Challenger', plays: 18 }, { artist: 'Other', plays: 32 }]),
    makeWeek('2026-11-09', [{ artist: 'Anchor', plays: 50 }, { artist: 'Challenger', plays: 18 }, { artist: 'Other', plays: 32 }]),
    makeWeek('2026-11-16', [{ artist: 'Anchor', plays: 50 }, { artist: 'Challenger', plays: 18 }, { artist: 'Other', plays: 32 }]),
    makeWeek('2026-11-23', [{ artist: 'Anchor', plays: 34 }, { artist: 'Challenger', plays: 31 }, { artist: 'Other', plays: 35 }], { provisional: true, activeDays: 4 }),
  ];
  const res = segmentWeeklyMusicalEras(weeks);
  const radar = computeNextEraRadar(res, weeks);
  assert.equal(radar.available, true);
  assert.equal(radar.status, 'Challenging');
});

test('F48: 1-week blip that returns to anchor clears Awaiting Confirmation', async () => {
  const { segmentWeeklyMusicalEras, computeNextEraRadar } = await loadModules();
  const weeks = [
    makeWeek('2026-11-02', [{ artist: 'Anchor', plays: 70 }, { artist: 'Other', plays: 30 }]),
    makeWeek('2026-11-09', [{ artist: 'Anchor', plays: 70 }, { artist: 'Other', plays: 30 }]),
    makeWeek('2026-11-16', [{ artist: 'Blip', plays: 75 }, { artist: 'Anchor', plays: 25 }]),
    makeWeek('2026-11-23', [{ artist: 'Anchor', plays: 72 }, { artist: 'Other', plays: 28 }], { provisional: true, activeDays: 3 }),
  ];
  const res = segmentWeeklyMusicalEras(weeks);
  const radar = computeNextEraRadar(res, weeks);
  assert.equal(radar.available, true);
  assert.equal(radar.status, 'Stable');
});

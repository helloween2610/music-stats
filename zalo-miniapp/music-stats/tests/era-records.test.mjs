import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadRecords() {
  const res = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/era-records.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    alias: { '@': path.join(root, 'src') },
  });
  return import(`data:text/javascript;base64,${Buffer.from(res.outputFiles[0].text).toString('base64')}`);
}

function makeEra(eraNumber, startDate, endDate, topArtists, opts = {}) {
  return {
    kind: 'era',
    id: `era:${startDate}:${endDate}`,
    boundaryKey: `v6:era:${startDate}..${endDate}`,
    eraNumber,
    startMonth: startDate.slice(0, 7),
    endMonth: endDate.slice(0, 7),
    startDate,
    endDate,
    ongoing: !!opts.ongoing,
    months: [startDate.slice(0, 7)],
    monthCount: 1,
    weekCount: 3,
    defaultLabel: `${topArtists[0]?.artist || 'Era'} · ${startDate}–${endDate}`,
    totalPlays: opts.totalPlays ?? 100,
    totalDurationSeconds: opts.totalDurationSeconds ?? 36000,
    activeDays: opts.activeDays ?? 10,
    knownArtistCoveragePct: 100,
    topArtists: topArtists.map(a => ({
      artist: a.artist,
      plays: a.plays ?? 30,
      durationSeconds: a.durationSeconds ?? (a.sharePct ?? 30) * 1000,
      sharePct: a.sharePct ?? 30,
    })),
    topAlbums: [],
    topSongs: [],
    newArtists: [],
    returningArtists: [],
    dna: {
      focusLabel: 'Tập trung',
      top1SharePct: topArtists[0]?.sharePct ?? 40,
      dailyAvgSeconds: (opts.totalDurationSeconds ?? 36000) / (opts.activeDays ?? 10),
      longestStreakDays: opts.longestStreakDays ?? 5,
    },
    chainIndex: opts.chainIndex ?? 0,
  };
}

test('F36: Top 10 in Eras 7, 8, 10, 11 of 5 finalized Eras => 4/5, streak 2, Ever-present', async () => {
  const { computeEraLoyalty } = await loadRecords();
  const result = {
    algorithmVersion: 'tvd-weekly-v6',
    eraCount: 5,
    totalMonths: 5,
    eligibleMonths: 5,
    metricLabel: 'Thời lượng',
    segments: [
      makeEra(1, '2025-01-01', '2025-01-20', [{ artist: 'A', sharePct: 60 }, { artist: 'Target', sharePct: 20 }]),
      makeEra(2, '2025-01-21', '2025-02-10', [{ artist: 'Target', sharePct: 50 }, { artist: 'B', sharePct: 30 }]),
      makeEra(3, '2025-02-11', '2025-03-02', [{ artist: 'C', sharePct: 70 }, { artist: 'D', sharePct: 30 }]),
      makeEra(4, '2025-03-03', '2025-03-22', [{ artist: 'Target', sharePct: 55 }, { artist: 'A', sharePct: 25 }]),
      makeEra(5, '2025-03-23', '2025-04-11', [{ artist: 'E', sharePct: 50 }, { artist: 'Target', sharePct: 25 }]),
    ],
  };

  const loyalty = computeEraLoyalty(result);
  const target = loyalty.byArtistKey.get('target');
  assert.ok(target);
  assert.equal(target.top10Count, 4);
  assert.equal(target.totalFinalizedEras, 5);
  assert.equal(target.longestStreak, 2);
  assert.equal(target.ledCount, 2);
  assert.ok(target.badges.includes('Ever-present'));
  assert.ok(target.badges.includes('Recurring Headliner'));
});

test('F36: chain gap breaks streak and <5 Eras hides 5-Era badges', async () => {
  const { computeEraLoyalty } = await loadRecords();
  const result = {
    algorithmVersion: 'tvd-weekly-v6',
    eraCount: 4,
    totalMonths: 4,
    eligibleMonths: 4,
    metricLabel: 'Thời lượng',
    segments: [
      makeEra(1, '2025-01-01', '2025-01-20', [{ artist: 'Target', sharePct: 60 }], { chainIndex: 0 }),
      makeEra(2, '2025-01-21', '2025-02-10', [{ artist: 'Target', sharePct: 60 }], { chainIndex: 0 }),
      makeEra(3, '2025-03-10', '2025-03-30', [{ artist: 'Target', sharePct: 60 }], { chainIndex: 1 }),
      makeEra(4, '2025-04-01', '2025-04-20', [{ artist: 'Target', sharePct: 60 }], { chainIndex: 1 }),
    ],
  };

  const loyalty = computeEraLoyalty(result);
  const target = loyalty.byArtistKey.get('target');
  assert.equal(target.top10Count, 4);
  assert.equal(target.totalFinalizedEras, 4);
  assert.equal(target.longestStreak, 2);
  assert.ok(!target.badges.includes('Ever-present'));
});

test('F36: One-Era Wonder requires absent >= 3 consecutive finalized Eras after leading', async () => {
  const { computeEraLoyalty } = await loadRecords();
  const result = {
    algorithmVersion: 'tvd-weekly-v6',
    eraCount: 4,
    totalMonths: 4,
    eligibleMonths: 4,
    metricLabel: 'Thời lượng',
    segments: [
      makeEra(1, '2025-01-01', '2025-01-20', [{ artist: 'Flash', sharePct: 60 }]),
      makeEra(2, '2025-01-21', '2025-02-10', [{ artist: 'A', sharePct: 60 }]),
      makeEra(3, '2025-02-11', '2025-03-02', [{ artist: 'B', sharePct: 60 }]),
      makeEra(4, '2025-03-03', '2025-03-22', [{ artist: 'C', sharePct: 60 }]),
    ],
  };

  const loyalty = computeEraLoyalty(result);
  assert.ok(loyalty.byArtistKey.get('flash')?.badges.includes('One-Era Wonder'));
});

test('F41: preserves exact ties (20 days), computes 3600s/2d = 30 phút/ngày, excludes ongoing', async () => {
  const { computeEraRecords } = await loadRecords();
  const result = {
    algorithmVersion: 'tvd-weekly-v6',
    eraCount: 3,
    totalMonths: 3,
    eligibleMonths: 3,
    metricLabel: 'Thời lượng',
    segments: [
      makeEra(1, '2025-01-01', '2025-01-20', [{ artist: 'A', sharePct: 52 }, { artist: 'B', sharePct: 48 }], {
        totalDurationSeconds: 3600,
        activeDays: 2,
        longestStreakDays: 2,
      }),
      makeEra(2, '2025-02-01', '2025-02-20', [{ artist: 'C', sharePct: 80 }, { artist: 'D', sharePct: 10 }], {
        totalDurationSeconds: 1800,
        activeDays: 2,
        longestStreakDays: 2,
      }),
      // Ongoing 90-day Era must NOT win Longest Era
      makeEra(3, '2025-03-01', '2025-05-30', [{ artist: 'Ongoing', sharePct: 95 }], {
        ongoing: true,
        totalDurationSeconds: 999999,
        activeDays: 10,
      }),
    ],
  };

  const rec = computeEraRecords(result);
  const longest = rec.records.find(r => r.key === 'longest_era');
  assert.equal(longest?.valueLabel, '20 ngày');
  assert.equal(longest?.winners.length, 2);

  const intensive = rec.records.find(r => r.key === 'most_intensive');
  assert.equal(intensive?.valueLabel, '30 phút/ngày');

  const rivalry = rec.records.find(r => r.key === 'closest_rivalry');
  assert.equal(rivalry?.valueLabel, 'Chênh 4.0đ%');
});
